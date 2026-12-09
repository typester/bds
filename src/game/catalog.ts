import { toEmblem, type Emblem } from "./empires";
import { query, tagOf, type Row } from "./relay";
import { readCache, writeCache } from "./cache";
import type { HairMask } from "@/render/character";

export const TYPE = {
  Hair: 1,
  Mask: 2,
  MaskPattern: 3,
  HairColor: 4,
  BodyColor: 6,
  ClothesHead: 8,
  ClothesBelt: 9,
  ClothesTorso: 10,
  ClothesArms: 11,
  ClothesLegs: 12,
  ClothesFeet: 13,
  Deployable: 14,
  Crown: 16,
  ClothesCape: 18,
  DeployableAppearanceOverride: 23,
  FaceAccessory: 24,
  FacialHair: 25,
} as const;

export const RARITY = ["Default", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythic"] as const;
const HAIR_MASKS: HairMask[] = ["None", "HairFront", "HairBottom", "HairFull", "Bald"];

// EquipmentSlotType tags of the six clothing slots, HeadClothing to FeetClothing.
const CLOTHING_SLOTS = new Set([6, 7, 8, 9, 10, 11]);

export interface Collectible {
  id: number;
  name: string;
  type: number;
  rarity: number;
  variant: number;
  color: string;
  emission: string;
  model: string;
  icon: string;
  tag: string;
  itemDeedId: number;
  startingLoadout: boolean;
}

export interface Catalog {
  collectibles: Map<number, Collectible>;
  byItemDeed: Map<number, Collectible>;
  hairMasks: Map<number, HairMask>;
  /** Store cosmetics, and whether the store sells them now. */
  premium: Map<number, boolean>;
}

interface CachedCatalog {
  collectibles: Collectible[];
  hairMasks: [number, HairMask][];
  premium: [number, boolean][];
}

const CATALOG_KEY = "catalog-v1";
const CATALOG_MAX_AGE = 7 * 24 * 3600 * 1000;

function toCollectible(r: Row): Collectible {
  return {
    id: Number(r.id),
    name: String(r.name ?? ""),
    type: tagOf(r.collectible_type),
    rarity: tagOf(r.collectible_rarity),
    variant: Number(r.variant ?? 0),
    color: String(r.color ?? ""),
    emission: String(r.emission ?? ""),
    model: String(r.model_asset_name ?? ""),
    icon: String(r.icon_asset_name ?? ""),
    tag: String(r.tag ?? ""),
    itemDeedId: Number(r.item_deed_id ?? 0),
    startingLoadout: r.starting_loadout === true,
  };
}

async function fetchCatalog(): Promise<CachedCatalog> {
  const t = await query("idc-global", [
    "SELECT * FROM collectible_desc",
    "SELECT * FROM clothing_desc",
    "SELECT * FROM premium_item_desc",
  ]);
  const collectibles = (t.collectible_desc ?? []).map(toCollectible);
  const hairMasks: [number, HairMask][] = (t.clothing_desc ?? []).map((r) => [
    Number(r.item_id),
    HAIR_MASKS[tagOf(r.mask)] ?? "None",
  ]);
  const premium = new Map<number, boolean>();
  for (const r of t.premium_item_desc ?? []) {
    const ids = Array.isArray(r.collectible_ids) ? r.collectible_ids : [];
    for (const id of ids) premium.set(Number(id), Boolean(premium.get(Number(id))) || r.is_enabled === true);
  }
  return { collectibles, hairMasks, premium: [...premium] };
}

/** The game's cosmetic tables, kept in IndexedDB for a week so that visits do not load the relays. */
export async function loadCatalog(): Promise<Catalog> {
  let data = await readCache<CachedCatalog>(CATALOG_KEY, CATALOG_MAX_AGE);
  if (!data) {
    data = await fetchCatalog();
    void writeCache(CATALOG_KEY, data);
  }
  const collectibles = new Map(data.collectibles.map((c) => [c.id, c]));
  const byItemDeed = new Map<number, Collectible>();
  for (const c of data.collectibles) if (c.itemDeedId > 0 && !byItemDeed.has(c.itemDeedId)) byItemDeed.set(c.itemDeedId, c);
  return { collectibles, byItemDeed, hairMasks: new Map(data.hairMasks), premium: new Map(data.premium) };
}

export interface Player {
  name: string;
  entityId: string;
  region: number;
  /** What the game shows: the vault's activated cosmetics, then the clothes worn (the active preset's, if any). */
  look: number[];
  owned: Set<number>;
  /** The empire the character is a citizen of, with its emblem as it is now; null outside an empire. */
  empire: { id: number; emblem: Emblem } | null;
}

interface Slot {
  itemId: number | null;
  primary: number;
}

function optionValue(o: unknown): unknown {
  if (Array.isArray(o)) return Number(o[0]) === 0 ? o[1] : null;
  if (o && typeof o === "object" && "some" in o) return (o as { some: unknown }).some;
  return null;
}

export function decodeSlots(slots: unknown): Slot[] {
  if (!Array.isArray(slots)) return [];
  return slots.map((s) => {
    const [item, primary] = Array.isArray(s) ? s : [(s as Row).item, (s as Row).primary];
    const stack = optionValue(item);
    const itemId = Array.isArray(stack) ? Number(stack[0]) : stack ? Number((stack as Row).item_id) : null;
    return { itemId: itemId || null, primary: tagOf(primary) };
  });
}

export async function loadPlayer(name: string, catalog: Catalog): Promise<Player | null> {
  if (!/^[A-Za-z0-9_]{1,32}$/.test(name)) return null;
  const byName = await query("idc-global", [
    `SELECT * FROM player_lowercase_username_state WHERE username_lowercase = '${name.toLowerCase()}'`,
  ]);
  const found = byName.player_lowercase_username_state?.[0];
  if (!found) return null;
  const entityId = String(found.entity_id);
  const where = await query("idc-global", [
    `SELECT user_region_state.* FROM user_region_state JOIN user_state ON user_region_state.identity = user_state.identity WHERE user_state.entity_id = ${entityId}`,
    `SELECT * FROM player_username_state WHERE entity_id = ${entityId}`,
    `SELECT empire_emblem_state.* FROM empire_emblem_state JOIN empire_player_data_state ON empire_emblem_state.entity_id = empire_player_data_state.empire_entity_id WHERE empire_player_data_state.entity_id = ${entityId}`,
  ]);
  const region = Number(where.user_region_state?.[0]?.region_id);
  if (!region) return null;
  const t = await query(`idc-${region}`, [
    `SELECT * FROM vault_state WHERE entity_id = ${entityId}`,
    `SELECT * FROM equipment_state WHERE entity_id = ${entityId}`,
    `SELECT * FROM equipment_preset_state WHERE player_entity_id = ${entityId}`,
  ]);

  const owned = new Set<number>();
  const look: number[] = [];
  for (const e of (t.vault_state?.[0]?.collectibles as unknown[]) ?? []) {
    const [id, active] = Array.isArray(e) ? [Number(e[0]), e[1] === true] : [Number((e as Row).id), (e as Row).activated === true];
    owned.add(id);
    if (active) look.push(id);
  }
  const preset = (t.equipment_preset_state ?? []).find((p) => p.active === true);
  const worn = decodeSlots((preset ?? t.equipment_state?.[0])?.equipment_slots);
  for (const slot of worn) {
    if (slot.itemId === null || !CLOTHING_SLOTS.has(slot.primary)) continue;
    const c = catalog.byItemDeed.get(slot.itemId);
    if (c) look.push(c.id);
  }
  const shown = where.player_username_state?.[0]?.username;
  const emblem = where.empire_emblem_state?.[0];
  const empire = emblem ? { id: Number(emblem.entity_id), emblem: toEmblem(emblem) } : null;
  return { name: typeof shown === "string" && shown ? shown : name, entityId, region, look, owned, empire };
}
