import { query, tagOf, type Row } from "./relay";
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
  Crown: 16,
  ClothesCape: 18,
  FaceAccessory: 24,
  FacialHair: 25,
} as const;

export const RARITY = ["Default", "Common", "Uncommon", "Rare", "Epic", "Legendary", "Mythic"] as const;
const HAIR_MASKS: HairMask[] = ["None", "HairFront", "HairBottom", "HairFull", "Bald"];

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
}

export interface Catalog {
  collectibles: Map<number, Collectible>;
  hairMasks: Map<number, HairMask>;
  premium: Map<number, { inStore: boolean }>;
}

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
  };
}

export async function loadCatalog(): Promise<Catalog> {
  const t = await query("idc-global", [
    "SELECT * FROM collectible_desc",
    "SELECT * FROM clothing_desc",
    "SELECT * FROM premium_item_desc",
  ]);
  const collectibles = new Map<number, Collectible>();
  for (const r of t.collectible_desc ?? []) {
    const c = toCollectible(r);
    collectibles.set(c.id, c);
  }
  const hairMasks = new Map<number, HairMask>();
  for (const r of t.clothing_desc ?? []) hairMasks.set(Number(r.item_id), HAIR_MASKS[tagOf(r.mask)] ?? "None");
  const premium = new Map<number, { inStore: boolean }>();
  for (const r of t.premium_item_desc ?? []) {
    const ids = Array.isArray(r.collectible_ids) ? r.collectible_ids : [];
    for (const id of ids) {
      const prev = premium.get(Number(id));
      premium.set(Number(id), { inStore: Boolean(prev?.inStore) || r.is_enabled === true });
    }
  }
  return { collectibles, hairMasks, premium };
}

export interface PlayerVault {
  entityId: string;
  region: number;
  activated: number[];
  owned: Set<number>;
}

export async function loadPlayer(name: string): Promise<PlayerVault | null> {
  if (!/^[A-Za-z0-9_]{1,32}$/.test(name)) return null;
  const lower = name.toLowerCase();
  const byName = await query("idc-global", [`SELECT * FROM player_lowercase_username_state WHERE username_lowercase = '${lower}'`]);
  const player = byName.player_lowercase_username_state?.[0];
  if (!player) return null;
  const entityId = String(player.entity_id);
  const where = await query("idc-global", [
    `SELECT user_region_state.* FROM user_region_state JOIN user_state ON user_region_state.identity = user_state.identity WHERE user_state.entity_id = ${entityId}`,
  ]);
  const region = Number(where.user_region_state?.[0]?.region_id);
  if (!region) return null;
  const vault = await query(`idc-${region}`, [`SELECT * FROM vault_state WHERE entity_id = ${entityId}`]);
  const entries = (vault.vault_state?.[0]?.collectibles as unknown[]) ?? [];
  const activated: number[] = [];
  const owned = new Set<number>();
  for (const e of entries) {
    const [id, active] = Array.isArray(e)
      ? [Number(e[0]), e[1] === true]
      : [Number((e as Row).id), (e as Row).activated === true];
    owned.add(id);
    if (active) activated.push(id);
  }
  return { entityId, region, activated, owned };
}
