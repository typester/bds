import { deployableOf, mountOf, pathOfAddress } from "@/lib/repo";
import { TYPE, type Catalog, type Collectible } from "./catalog";
import { addressOf } from "./dress";

/** What a deployable is to this page: an animal ridden, a boat sailed, a cart pulled, or a cache or a stand set down. */
export type DeployableKind = "mount" | "boat" | "cart" | "cache" | "stand";

export interface SlotDef {
  key: string;
  label: string;
  type: number;
  /** Whether the slot can be left empty: body slots then show the bare body, others nothing. */
  removable: boolean;
  /** Further types the slot holds one of, listed before its own: the deployables, under their appearances. */
  alsoTypes?: number[];
  /** For the deployables' slots, which kind of deployable each holds (deployables and appearances alike). */
  deployable?: DeployableKind;
}

/** Every collectible type a slot holds, its own last. */
export function typesOf(slot: SlotDef): number[] {
  return [...(slot.alsoTypes ?? []), slot.type];
}

export const SLOTS: SlotDef[] = [
  { key: "head", label: "Head", type: TYPE.ClothesHead, removable: true },
  { key: "torso", label: "Torso", type: TYPE.ClothesTorso, removable: true },
  { key: "hands", label: "Hands", type: TYPE.ClothesArms, removable: true },
  { key: "belt", label: "Belt", type: TYPE.ClothesBelt, removable: true },
  { key: "legs", label: "Legs", type: TYPE.ClothesLegs, removable: true },
  { key: "feet", label: "Feet", type: TYPE.ClothesFeet, removable: true },
  { key: "cape", label: "Cape", type: TYPE.ClothesCape, removable: true },
  { key: "hair", label: "Hair", type: TYPE.Hair, removable: false },
  { key: "hairColor", label: "Hair color", type: TYPE.HairColor, removable: false },
  { key: "beard", label: "Beard", type: TYPE.FacialHair, removable: true },
  { key: "mask", label: "Mask", type: TYPE.Mask, removable: false },
  { key: "eyes", label: "Eyes", type: TYPE.MaskPattern, removable: false },
  { key: "skin", label: "Skin", type: TYPE.BodyColor, removable: false },
  { key: "face", label: "Face", type: TYPE.FaceAccessory, removable: true },
  { key: "crown", label: "Crown", type: TYPE.Crown, removable: true },
  ...(["mount", "boat", "cart", "cache", "stand"] as const).map((kind) => ({
    key: kind,
    label: kind[0].toUpperCase() + kind.slice(1),
    type: TYPE.DeployableAppearanceOverride,
    removable: true,
    alsoTypes: [TYPE.Deployable],
    deployable: kind,
  })),
];

/** The Empire slot: not a collectible's, the empire emblem the capes show. It follows Cape on the page, not in links. */
export const EMPIRE_KEY = "empire";

/** The slots as the page lists them. */
export const PICKER_SLOTS: { key: string; label: string }[] = SLOTS.flatMap((s) =>
  s.key === "cape" ? [s, { key: EMPIRE_KEY, label: "Empire" }] : [s],
);

/** What a character can be in: the slots of which one at most is worn, as the game seats it in one deployable at a time. */
export type RideKind = Exclude<DeployableKind, "cache" | "stand">;
export const RIDE_SLOTS: RideKind[] = ["mount", "boat", "cart"];

const DEPLOYABLE_TYPES = new Set<number>([TYPE.Deployable, TYPE.DeployableAppearanceOverride]);

/** What a deployable or an appearance is, if this page knows it; null for every other collectible. */
export function deployableKind(c: Pick<Collectible, "id" | "type">): DeployableKind | null {
  if (!DEPLOYABLE_TYPES.has(c.type)) return null;
  if (mountOf(c.id)) return "mount";
  return deployableOf(c.id)?.kind ?? null;
}

/** The slot a collectible goes in: a deployable's by its kind, any other's by its type. */
export function slotOf(c: Pick<Collectible, "id" | "type">): SlotDef | undefined {
  if (DEPLOYABLE_TYPES.has(c.type)) {
    const kind = deployableKind(c);
    return kind ? SLOTS.find((s) => s.deployable === kind) : undefined;
  }
  return SLOTS.find((s) => typesOf(s).includes(c.type));
}

const MODEL_TYPES = new Set<number>([
  TYPE.ClothesHead,
  TYPE.ClothesTorso,
  TYPE.ClothesArms,
  TYPE.ClothesBelt,
  TYPE.ClothesLegs,
  TYPE.ClothesFeet,
  TYPE.ClothesCape,
  TYPE.Hair,
  TYPE.FacialHair,
  TYPE.Mask,
  TYPE.FaceAccessory,
  TYPE.Crown,
]);

/** Whether this page can show the collectible: a part needs its customization asset in the indexed repository. */
export function wearable(c: Collectible): boolean {
  if (DEPLOYABLE_TYPES.has(c.type)) return deployableKind(c) !== null;
  if (!MODEL_TYPES.has(c.type)) return true;
  return c.model !== "" && pathOfAddress(addressOf(c)) !== null;
}

/** A slot's collectibles: its further types' first (the plain deployables), then by rarity and name. */
export function itemsOfSlot(catalog: Catalog, slot: SlotDef): Collectible[] {
  const types = typesOf(slot);
  const items: Collectible[] = [];
  for (const c of catalog.collectibles.values()) if (slotOf(c) === slot && wearable(c)) items.push(c);
  return items.sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type) || b.rarity - a.rarity || a.name.localeCompare(b.name));
}

/** What is on: slot key → collectible id. */
export type Wearing = Map<string, number>;

/**
 * One collectible per slot, the first given winning, as the game builds a look, and at most one of a mount, a boat and
 * a cart. A character's own look never seats it on one or sets a cache down (`deployables` false): the game draws
 * deployables apart from the character.
 */
export function lookOf(catalog: Pick<Catalog, "collectibles">, ids: Iterable<number>, deployables = true): Wearing {
  const look: Wearing = new Map();
  for (const id of ids) {
    const c = catalog.collectibles.get(id);
    const slot = c ? slotOf(c) : undefined;
    if (!c || !slot || !wearable(c) || (!deployables && slot.deployable) || look.has(slot.key)) continue;
    if (RIDE_SLOTS.includes(slot.key as RideKind) && RIDE_SLOTS.some((k) => look.has(k))) continue;
    look.set(slot.key, c.id);
  }
  return look;
}

export type StoreStatus = "inStore" | "gone" | null;

/** "inStore" while the store sells it, "gone" for a store cosmetic it no longer sells, null for the rest. */
export function storeStatus(catalog: Catalog, c: Collectible): StoreStatus {
  const sold = catalog.premium.get(c.id);
  if (sold === true) return "inStore";
  if (sold === false || c.tag === "Premium") return "gone";
  return null;
}
