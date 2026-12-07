import { mountOf, pathOfAddress } from "@/lib/repo";
import { TYPE, type Catalog, type Collectible } from "./catalog";
import { addressOf } from "./dress";

export interface SlotDef {
  key: string;
  label: string;
  type: number;
  /** Whether the slot can be left empty: body slots then show the bare body, others nothing. */
  removable: boolean;
  /** Further types the slot holds one of, listed before its own: the Mount slot's deployables, under their appearances. */
  alsoTypes?: number[];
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
  { key: "mount", label: "Mount", type: TYPE.DeployableAppearanceOverride, removable: true, alsoTypes: [TYPE.Deployable] },
];

const MOUNT_TYPES = new Set<number>([TYPE.Deployable, TYPE.DeployableAppearanceOverride]);

export function isMountType(type: number): boolean {
  return MOUNT_TYPES.has(type);
}

/** The slot a collectible type goes in. */
export function slotOfType(type: number): SlotDef | undefined {
  return SLOTS.find((s) => typesOf(s).includes(type));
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
  if (MOUNT_TYPES.has(c.type)) return mountOf(c.id) !== null;
  if (!MODEL_TYPES.has(c.type)) return true;
  return c.model !== "" && pathOfAddress(addressOf(c)) !== null;
}

/** A slot's collectibles: its further types' first (the plain mounts), then by rarity and name. */
export function itemsOfSlot(catalog: Catalog, slot: SlotDef): Collectible[] {
  const types = typesOf(slot);
  const items: Collectible[] = [];
  for (const c of catalog.collectibles.values()) if (types.includes(c.type) && wearable(c)) items.push(c);
  return items.sort((a, b) => types.indexOf(a.type) - types.indexOf(b.type) || b.rarity - a.rarity || a.name.localeCompare(b.name));
}

export type StoreStatus = "inStore" | "gone" | null;

/** "inStore" while the store sells it, "gone" for a store cosmetic it no longer sells, null for the rest. */
export function storeStatus(catalog: Catalog, c: Collectible): StoreStatus {
  const sold = catalog.premium.get(c.id);
  if (sold === true) return "inStore";
  if (sold === false || c.tag === "Premium") return "gone";
  return null;
}
