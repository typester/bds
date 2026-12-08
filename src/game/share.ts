import { emblemLinkNumbers, linkNumbers } from "@/lib/repo";
import { emblemFromNumbers, emblemNumbers, type Emblem } from "./empires";
import { SLOTS } from "./slots";

// A link holds the outfit only: "1" (the format's version), then two base-36 characters per slot in SLOTS order,
// each the collectible's number in its type's list (scripts/numbering.ts), "00" for an empty slot, trailing empties
// left out. A slot of two types (the Mount, Boat, Cart and Cache slots) splits the range: its own type's numbers as
// they are, the other type's after SHARED_HALF. Slots added later go at the end, so older links read as they did.
// After the slots, four pairs name the empire emblem on the capes: colour 1, colour 2, shape and icon, each its
// number in the repository's empire colours or icons; an older link has none, and so no emblem.

const VERSION = "1";
export const SHARED_HALF = Math.floor((36 * 36 - 1) / 2);

export interface LinkNumbers {
  /** A collectible type's ids in their link order. */
  of: (type: number) => number[];
  /** The empire colours' or the icons' (shapes included) ids in their link order. */
  emblem: (list: "colors" | "icons") => number[];
}

const INDEX_NUMBERS: LinkNumbers = { of: linkNumbers, emblem: emblemLinkNumbers };

export interface Outfit {
  ids: number[];
  emblem: Emblem | null;
}

const pair = (n: number) => n.toString(36).padStart(2, "0");

/** The link text of an outfit (slot key → collectible id) and the emblem on its capes. What has no number is left out. */
export function encodeOutfit(wearing: Map<string, number>, emblem: Emblem | null = null, numbers = INDEX_NUMBERS): string {
  const parts = SLOTS.map((slot) => {
    const id = wearing.get(slot.key);
    let n = id === undefined ? 0 : numbers.of(slot.type).indexOf(id) + 1;
    const other = slot.alsoTypes?.[0];
    if (id !== undefined && n === 0 && other !== undefined) {
      const k = numbers.of(other).indexOf(id) + 1;
      n = k > 0 ? SHARED_HALF + k : 0;
    }
    return pair(n);
  });
  const e = emblem ? emblemNumbers(emblem, numbers.emblem) : null;
  if (e) parts.push(...e.map(pair));
  while (parts.length && parts[parts.length - 1] === "00") parts.pop();
  return VERSION + parts.join("");
}

/** The collectible ids and the emblem a link text names, or null if it is not a link of a format this page reads. */
export function decodeOutfit(text: string, numbers = INDEX_NUMBERS): Outfit | null {
  if (!text.startsWith(VERSION) || !/^[0-9a-z]*$/.test(text.slice(1)) || (text.length - 1) % 2 !== 0) return null;
  const at = (i: number) => {
    const p = text.slice(1 + i * 2, 3 + i * 2);
    return p ? parseInt(p, 36) : 0;
  };
  const ids: number[] = [];
  SLOTS.forEach((slot, i) => {
    const n = at(i);
    const other = slot.alsoTypes?.[0];
    const id =
      n <= 0 ? undefined : other !== undefined && n > SHARED_HALF ? numbers.of(other)[n - SHARED_HALF - 1] : numbers.of(slot.type)[n - 1];
    if (id !== undefined) ids.push(id);
  });
  const emblem = emblemFromNumbers([0, 1, 2, 3].map((k) => at(SLOTS.length + k)), numbers.emblem);
  return { ids, emblem };
}
