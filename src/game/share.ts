import { linkNumbers } from "@/lib/repo";
import type { Emblem } from "./empires";
import { SLOTS } from "./slots";

// A link holds the outfit only, never a character's name. Format 2: "2", then base64url (no padding) of a message in
// Protocol Buffers' wire format, whose fields a reader skips when it does not know them and reads as empty when absent:
//   1, packed varints: the worn collectibles' ids (the game's), read as unsigned 32-bit numbers and sorted, the first
//      as it is and each next as its difference from the one before;
//   2, packed varints: an emblem of one's own: colour 1, colour 2, shape and icon ids;
//   3, varint: an empire, whose emblem as it is when the link is opened the capes show.
// Format 1 (until 2026-12-08) is still read: "1", then two base-36 characters per slot in SLOTS order, each the
// collectible's number in its type's list (scripts/numbering.ts), "00" for an empty slot, trailing empties left out; a
// slot of two types (Mount, Boat, Cart, Cache, Stand) had its own type's numbers as they are and the other type's after
// SHARED_HALF.

export const SHARED_HALF = Math.floor((36 * 36 - 1) / 2);

export interface Outfit {
  ids: number[];
  emblem: Emblem | null;
  empireId: number | null;
}

/** What the capes show in a link: an empire's emblem by the empire, or an emblem of one's own. */
export type EmblemMark = { empireId: number } | { emblem: Emblem } | null;

const OUTFIT = 1;
const EMBLEM = 2;
const EMPIRE = 3;

function writeVarint(out: number[], n: number) {
  while (n >= 0x80) {
    out.push((n % 0x80) | 0x80);
    n = Math.floor(n / 0x80);
  }
  out.push(n);
}

function writePacked(out: number[], field: number, values: number[]) {
  const body: number[] = [];
  for (const v of values) writeVarint(body, v);
  writeVarint(out, (field << 3) | 2);
  writeVarint(out, body.length);
  out.push(...body);
}

class Reader {
  i = 0;
  constructor(readonly bytes: Uint8Array) {}

  /** A varint of up to ten bytes, as the wire format allows; past 2^53 it is not exact, which skipping does not mind. */
  varint(): number {
    let n = 0;
    let scale = 1;
    for (let k = 0; k < 10; k++) {
      if (this.i >= this.bytes.length) throw new Error("cut short");
      const b = this.bytes[this.i++];
      n += (b & 0x7f) * scale;
      if (b < 0x80) return n;
      scale *= 0x80;
    }
    throw new Error("varint too long");
  }

  take(length: number): Uint8Array {
    if (this.i + length > this.bytes.length) throw new Error("cut short");
    const out = this.bytes.subarray(this.i, this.i + length);
    this.i += length;
    return out;
  }
}

function packedValues(bytes: Uint8Array): number[] {
  const r = new Reader(bytes);
  const out: number[] = [];
  while (r.i < bytes.length) out.push(r.varint());
  return out;
}

function toBase64Url(bytes: number[]): string {
  return btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, "-")
    .replace(/\//g, "_")
    .replace(/=+$/, "");
}

function fromBase64Url(text: string): Uint8Array | null {
  if (!/^[A-Za-z0-9_-]*$/.test(text) || text.length % 4 === 1) return null;
  const binary = atob(text.replace(/-/g, "+").replace(/_/g, "/") + "===".slice((text.length + 3) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** The link text of the collectibles worn and what the capes show. */
export function encodeOutfit(ids: Iterable<number>, mark: EmblemMark = null): string {
  const sorted = [...new Set([...ids].map((id) => id >>> 0))].sort((a, b) => a - b);
  const out: number[] = [];
  writePacked(
    out,
    OUTFIT,
    sorted.map((id, i) => (i === 0 ? id : id - sorted[i - 1])),
  );
  if (mark && "empireId" in mark) {
    writeVarint(out, EMPIRE << 3);
    writeVarint(out, mark.empireId);
  } else if (mark) {
    const e = mark.emblem;
    writePacked(out, EMBLEM, [e.color1, e.color2, e.shape, e.icon].map((id) => id >>> 0));
  }
  return "2" + toBase64Url(out);
}

function decodeV2(text: string): Outfit | null {
  const bytes = fromBase64Url(text);
  if (!bytes) return null;
  const outfit: Outfit = { ids: [], emblem: null, empireId: null };
  const r = new Reader(bytes);
  try {
    while (r.i < bytes.length) {
      const key = r.varint();
      const field = Math.floor(key / 8);
      const wire = key % 8;
      if (wire === 0) {
        const v = r.varint();
        if (field === EMPIRE) outfit.empireId = v;
      } else if (wire === 2) {
        const body = r.take(r.varint());
        if (field === OUTFIT) {
          let id = 0;
          outfit.ids = packedValues(body).map((d) => (id += d) | 0);
        } else if (field === EMBLEM) {
          const v = packedValues(body).map((id) => id | 0);
          if (v.length === 4) outfit.emblem = { color1: v[0], color2: v[1], shape: v[2], icon: v[3] };
        }
      } else if (wire === 1) {
        r.take(8);
      } else if (wire === 5) {
        r.take(4);
      } else {
        return null;
      }
    }
  } catch {
    return null;
  }
  return outfit;
}

function decodeV1(text: string, numbersOf: (type: number) => number[]): Outfit | null {
  if (!/^[0-9a-z]*$/.test(text) || text.length % 2 !== 0) return null;
  const ids: number[] = [];
  SLOTS.forEach((slot, i) => {
    const pair = text.slice(i * 2, 2 + i * 2);
    const n = pair ? parseInt(pair, 36) : 0;
    const other = slot.alsoTypes?.[0];
    const id =
      n <= 0 ? undefined : other !== undefined && n > SHARED_HALF ? numbersOf(other)[n - SHARED_HALF - 1] : numbersOf(slot.type)[n - 1];
    if (id !== undefined) ids.push(id);
  });
  return { ids, emblem: null, empireId: null };
}

/** The outfit a link text names, or null if it is not a link of a format this page reads. */
export function decodeOutfit(text: string, numbersOf: (type: number) => number[] = linkNumbers): Outfit | null {
  if (text.startsWith("2")) return decodeV2(text.slice(1));
  if (text.startsWith("1")) return decodeV1(text.slice(1), numbersOf);
  return null;
}
