import { linkNumbers } from "@/lib/repo";
import { SLOTS } from "./slots";

// A link holds the outfit only: "1" (the format's version), then two base-36 characters per slot in SLOTS order,
// each the collectible's number in its type's list (scripts/numbering.ts), "00" for an empty slot, trailing empties
// left out. A slot of two types (the Mount, Boat, Cart and Cache slots) splits the range: its own type's numbers as
// they are, the other type's after SHARED_HALF. Slots added later go at the end, so older links read as they did.

const VERSION = "1";
export const SHARED_HALF = Math.floor((36 * 36 - 1) / 2);

/** The link text of an outfit (slot key → collectible id). A collectible with no number leaves its slot empty. */
export function encodeOutfit(wearing: Map<string, number>, numbersOf: (type: number) => number[] = linkNumbers): string {
  const parts = SLOTS.map((slot) => {
    const id = wearing.get(slot.key);
    let n = id === undefined ? 0 : numbersOf(slot.type).indexOf(id) + 1;
    const other = slot.alsoTypes?.[0];
    if (id !== undefined && n === 0 && other !== undefined) {
      const k = numbersOf(other).indexOf(id) + 1;
      n = k > 0 ? SHARED_HALF + k : 0;
    }
    return n.toString(36).padStart(2, "0");
  });
  while (parts.length && parts[parts.length - 1] === "00") parts.pop();
  return VERSION + parts.join("");
}

/** The collectible ids a link text names, or null if it is not a link of a format this page reads. */
export function decodeOutfit(text: string, numbersOf: (type: number) => number[] = linkNumbers): number[] | null {
  if (!text.startsWith(VERSION) || !/^[0-9a-z]*$/.test(text.slice(1)) || (text.length - 1) % 2 !== 0) return null;
  const ids: number[] = [];
  SLOTS.forEach((slot, i) => {
    const pair = text.slice(1 + i * 2, 3 + i * 2);
    const n = pair ? parseInt(pair, 36) : 0;
    const other = slot.alsoTypes?.[0];
    const id =
      n <= 0 ? undefined : other !== undefined && n > SHARED_HALF ? numbersOf(other)[n - SHARED_HALF - 1] : numbersOf(slot.type)[n - 1];
    if (id !== undefined) ids.push(id);
  });
  return ids;
}
