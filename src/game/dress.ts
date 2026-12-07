import * as THREE from "three";
import { loadPartDef, loadVariantList, type Character, type PartRequest, type Slot } from "@/render/character";
import { TYPE, type Catalog, type Collectible } from "./catalog";

/** One collectible per collectible type: what a character wears. */
export type Look = Map<number, Collectible>;

const PREFIX: Record<number, string> = {
  [TYPE.ClothesArms]: "Customization/Arms/",
  [TYPE.ClothesFeet]: "Customization/Feet/",
  [TYPE.ClothesHead]: "Customization/Head/",
  [TYPE.ClothesLegs]: "Customization/Legs/",
  [TYPE.ClothesTorso]: "Customization/Torso/",
  [TYPE.Hair]: "Customization/Hair/",
  [TYPE.FacialHair]: "Customization/FacialHair/",
  [TYPE.Mask]: "Customization/Mask/",
  [TYPE.FaceAccessory]: "Customization/FaceAccessory/",
  [TYPE.ClothesBelt]: "Customization/Belt/",
  [TYPE.ClothesCape]: "Customization/Cape/",
  [TYPE.BodyColor]: "Customization/BodyColor/",
  [TYPE.Crown]: "Customization/Crown/",
};

export const SLOT_OF_TYPE: Partial<Record<number, Slot>> = {
  [TYPE.ClothesHead]: "head",
  [TYPE.ClothesTorso]: "torso",
  [TYPE.ClothesArms]: "arms",
  [TYPE.ClothesLegs]: "legs",
  [TYPE.ClothesFeet]: "feet",
  [TYPE.ClothesBelt]: "belt",
  [TYPE.ClothesCape]: "cape",
  [TYPE.Hair]: "hair",
  [TYPE.FacialHair]: "facialHair",
  [TYPE.Mask]: "mask",
  [TYPE.FaceAccessory]: "faceAccessory",
  [TYPE.Crown]: "crown",
};

export function addressOf(c: Collectible): string {
  return `${PREFIX[c.type] ?? ""}${c.model}`;
}

/** A collectible's colour: "#RRGGBB", sRGB, as the game parses it with ColorUtility. */
export function parseColor(value: string): THREE.Color | undefined {
  return /^#[0-9a-fA-F]{6}$/.test(value) ? new THREE.Color(value) : undefined;
}

/** A collectible's emission: "Color(r,g,b,a)", linear HDR, set on the material without conversion. */
export function parseEmission(value: string): THREE.Color | undefined {
  const m = /^\s*(?:RGBA|Color)?\s*\(([^)]*)\)\s*$/i.exec(value);
  if (!m) return undefined;
  const [r, g, b] = m[1].split(",").map((s) => Number(s.trim()));
  if (![r, g, b].every(Number.isFinite)) return undefined;
  return new THREE.Color().setRGB(r, g, b, THREE.LinearSRGBColorSpace);
}

function request(c: Collectible | undefined): PartRequest | null {
  if (!c || !c.model) return null;
  return { address: addressOf(c), variant: c.variant, color: parseColor(c.color), emission: parseEmission(c.emission) };
}

/** Dresses the character as the game's CustomizationManager.InstantiateAvatar does. */
export async function dress(character: Character, catalog: Catalog, look: Look) {
  const body = look.get(TYPE.BodyColor);
  await character.setSkin(addressOf(body ?? ({ type: TYPE.BodyColor, model: "DefaultBodyColor" } as Collectible)), body?.variant ?? 0, body ? (parseColor(body.color) ?? null) : null);

  const hat = look.get(TYPE.ClothesHead);
  const hairMask = hat ? (catalog.hairMasks.get(hat.id) ?? "None") : "None";
  const hairColor = look.get(TYPE.HairColor);
  const hair = request(look.get(TYPE.Hair));
  if (hair) {
    hair.hairMask = hairMask;
    if (hairColor) {
      hair.variant = hairColor.variant;
      hair.color = parseColor(hairColor.color);
      hair.emission = parseEmission(hairColor.emission);
    }
  }

  const facial = request(look.get(TYPE.FacialHair));
  if (facial && hairColor) {
    const def = await loadPartDef(facial.address);
    if (def && def.variants.length === 1) {
      facial.color = parseColor(hairColor.color) ?? facial.color;
      facial.emission = parseEmission(hairColor.emission) ?? facial.emission;
    }
  }

  const mask = request(look.get(TYPE.Mask));
  const pattern = look.get(TYPE.MaskPattern);
  let maskRequest: PartRequest | null = mask;
  if (pattern) {
    const patterns = await loadVariantList("Customization/MaskPatterns");
    maskRequest = {
      address: mask?.address ?? "Customization/Mask/Default",
      variant: 0,
      materialOverride: patterns[pattern.variant] ?? patterns[0],
      emission: parseEmission(pattern.emission),
    };
  }

  await Promise.all([
    character.setPart("head", request(hat)),
    character.setPart("torso", request(look.get(TYPE.ClothesTorso))),
    character.setPart("arms", request(look.get(TYPE.ClothesArms))),
    character.setPart("legs", request(look.get(TYPE.ClothesLegs))),
    character.setPart("feet", request(look.get(TYPE.ClothesFeet))),
    character.setPart("belt", request(look.get(TYPE.ClothesBelt))),
    character.setPart("cape", request(look.get(TYPE.ClothesCape))),
    character.setPart("faceAccessory", request(look.get(TYPE.FaceAccessory))),
    character.setPart("crown", request(look.get(TYPE.Crown))),
    character.setPart("hair", hair),
    character.setPart("facialHair", facial),
    character.setPart("mask", maskRequest),
  ]);
}

export function lookFromIds(catalog: Catalog, ids: Iterable<number>): Look {
  const look: Look = new Map();
  for (const id of ids) {
    const c = catalog.collectibles.get(id);
    if (c && !look.has(c.type)) look.set(c.type, c);
  }
  return look;
}
