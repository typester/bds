import { describe, expect, it } from "vitest";
import { TYPE } from "@/game/catalog";
import type { Emblem } from "@/game/empires";
import { decodeOutfit, encodeOutfit, SHARED_HALF } from "@/game/share";
import { SLOTS } from "@/game/slots";
import { mergeNumbers, MAX_PER_TYPE } from "../../scripts/numbering";

const NUMBERS: Record<number, number[]> = {
  [TYPE.ClothesHead]: [11, 12, 13],
  [TYPE.ClothesTorso]: Array.from({ length: 50 }, (_, i) => 1000 + i),
  [TYPE.Hair]: [7],
  [TYPE.BodyColor]: [5, 6],
  [TYPE.DeployableAppearanceOverride]: [301, 302],
  [TYPE.Deployable]: [401, 402, 403],
};
const numbersOf = (type: number) => NUMBERS[type] ?? [];

// Format 1 is only read now; its writer, as it was until 2026-12-08, makes the links these tests read.
function encodeV1(wearing: Map<string, number>, numbersOf: (type: number) => number[]): string {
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
  return "1" + parts.join("");
}

// typester's outfit on 2026-12-08 and Moonlight's emblem (empire 122684), as the game's tables give them.
const TYPESTER = [2066324780, 10080001, 10070004, 12060005, 10020003, 10070006, 857585237, 110, 205, 300, 400, 504];
const MOONLIGHT: Emblem = { color1: 1920998353, color2: 2077586943, shape: 1548459520, icon: 2092148595 };
const sorted = (ids: number[]) => [...ids].sort((a, b) => a - b);

/** A format 2 link with bytes appended to its message, for readers to skip. */
function withExtra(link: string, extra: number[]): string {
  const b64 = link.slice(1).replace(/-/g, "+").replace(/_/g, "/");
  const bytes = [...atob(b64 + "===".slice((b64.length + 3) % 4))].map((c) => c.charCodeAt(0));
  const all = String.fromCharCode(...bytes, ...extra);
  return "2" + btoa(all).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}

describe("format 1 links, still read", () => {
  it("round-trips an outfit and leaves trailing empty slots out", () => {
    const wearing = new Map([
      ["head", 13],
      ["torso", 1049],
      ["hair", 7],
      ["skin", 6],
    ]);
    const text = encodeV1(wearing, numbersOf);
    // head 3, torso 50 ("1e"), then hands to cape empty, hair 1, then hair colour to eyes empty, skin 2.
    expect(text).toBe("1031e0000000000010000000002");
    expect(new Set(decodeOutfit(text, numbersOf)?.ids)).toEqual(new Set([13, 1049, 7, 6]));
  });

  it("writes a collectible with no number as an empty slot", () => {
    expect(encodeV1(new Map([["head", 999]]), numbersOf)).toBe("1");
  });

  it("writes the Mount slot's appearance as its number and a plain mount after the shared half", () => {
    const skin = encodeV1(new Map([["mount", 302]]), numbersOf);
    const plain = encodeV1(new Map([["mount", 403]]), numbersOf);
    expect(skin.slice(-2)).toBe("02");
    expect(parseInt(plain.slice(-2), 36)).toBe(SHARED_HALF + 3);
    expect(skin.length).toBe(1 + 2 * 16);
    expect(decodeOutfit(skin, numbersOf)?.ids).toEqual([302]);
    expect(decodeOutfit(plain, numbersOf)?.ids).toEqual([403]);
  });

  it("writes the Boat, Cart and Cache slots after the Mount slot, numbered as it is", () => {
    const boat = encodeV1(new Map([["boat", 301]]), numbersOf);
    const cart = encodeV1(new Map([["cart", 402]]), numbersOf);
    const both = encodeV1(new Map([["mount", 302], ["cache", 401]]), numbersOf);
    expect(boat.length).toBe(1 + 2 * 17);
    expect(boat.slice(-2)).toBe("01");
    expect(cart.length).toBe(1 + 2 * 18);
    expect(parseInt(cart.slice(-2), 36)).toBe(SHARED_HALF + 2);
    expect(both.length).toBe(1 + 2 * 19);
    expect(both.slice(31, 33)).toBe("02");
    expect(parseInt(both.slice(-2), 36)).toBe(SHARED_HALF + 1);
    expect(decodeOutfit(boat, numbersOf)?.ids).toEqual([301]);
    expect(decodeOutfit(both, numbersOf)?.ids).toEqual([302, 401]);
  });

  it("writes the Stand slot last, after the Cache slot", () => {
    const stand = encodeV1(new Map([["cache", 401], ["stand", 402]]), numbersOf);
    expect(stand.length).toBe(1 + 2 * 20);
    expect(parseInt(stand.slice(-2), 36)).toBe(SHARED_HALF + 2);
    expect(decodeOutfit(stand, numbersOf)?.ids).toEqual([401, 402]);
  });

  it("reads a link from before the Mount slot, and one from before the Boat slot, as they were", () => {
    expect(new Set(decodeOutfit("1031e0000000000010000000002", numbersOf)?.ids)).toEqual(new Set([13, 1049, 7, 6]));
    expect(decodeOutfit(`1${"00".repeat(15)}02`, numbersOf)?.ids).toEqual([302]);
  });

  it("refuses text of another version or shape", () => {
    expect(decodeOutfit("3abcd", numbersOf)).toBeNull();
    expect(decodeOutfit("1abc", numbersOf)).toBeNull();
    expect(decodeOutfit("c=typester&w=1,2", numbersOf)).toBeNull();
    expect(decodeOutfit("1", numbersOf)).toEqual({ ids: [], emblem: null, empireId: null });
  });
});

describe("format 2 links", () => {
  it("writes typester's outfit in Moonlight as the empire, sorted with differences, and reads it back", () => {
    const text = encodeOutfit(TYPESTER, { empireId: 122684 });
    expect(text).toBe("2ChxuX19kaKvF4wTRhgMCi07k7Hjw4ZaTA9fNr8AEGLy-Bw");
    expect(decodeOutfit(text)).toEqual({ ids: sorted(TYPESTER), emblem: null, empireId: 122684 });
  });

  it("writes an emblem of one's own as its four ids, and no emblem as nothing", () => {
    const own = { ...MOONLIGHT, color2: 1337155788 };
    const text = encodeOutfit(TYPESTER, { emblem: own });
    expect(text.length).toBe(71);
    expect(decodeOutfit(text)).toEqual({ ids: sorted(TYPESTER), emblem: own, empireId: null });
    const none = encodeOutfit(TYPESTER);
    expect(none).toBe("2ChxuX19kaKvF4wTRhgMCi07k7Hjw4ZaTA9fNr8AE");
    expect(decodeOutfit(none)).toEqual({ ids: sorted(TYPESTER), emblem: null, empireId: null });
  });

  it("writes the same text whatever order the ids come in, and keeps a negative id", () => {
    expect(encodeOutfit([...TYPESTER].reverse())).toBe(encodeOutfit(TYPESTER));
    const text = encodeOutfit([-5, 7, 2147483647]);
    expect(decodeOutfit(text)?.ids).toEqual([7, 2147483647, -5]);
    expect(decodeOutfit(encodeOutfit([]))).toEqual({ ids: [], emblem: null, empireId: null });
  });

  it("skips fields it does not know, whatever their wire type", () => {
    const text = encodeOutfit(TYPESTER, { empireId: 122684 });
    // Field 9 as a varint, field 10 as three bytes, field 11 as 32 bits, field 12 as 64 bits.
    const extra = [0x48, 0x96, 0x01, 0x52, 0x03, 1, 2, 3, 0x5d, 1, 2, 3, 4, 0x61, 1, 2, 3, 4, 5, 6, 7, 8];
    expect(decodeOutfit(withExtra(text, extra))).toEqual(decodeOutfit(text));
  });

  it("refuses what is not base64url or is cut short", () => {
    expect(decodeOutfit("2ab+c")).toBeNull();
    expect(decodeOutfit("2a")).toBeNull();
    const text = encodeOutfit(TYPESTER, { empireId: 122684 });
    expect(decodeOutfit(withExtra(text, [0x52, 0x05, 1]))).toBeNull();
    expect(decodeOutfit(withExtra(text, [0x48, 0x96]))).toBeNull();
    expect(decodeOutfit("3abc")).toBeNull();
  });
});

describe("mergeNumbers", () => {
  it("keeps the old order, appends new ids sorted, and never drops one", () => {
    const merged = mergeNumbers({ "8": [30, 10, 20] }, new Map([[8, [10, 20, 40, 35]], [10, [2, 1]]]));
    expect(merged["8"]).toEqual([30, 10, 20, 35, 40]);
    expect(merged["10"]).toEqual([1, 2]);
  });

  it("stops when a type would pass what two characters can number", () => {
    const ids = Array.from({ length: MAX_PER_TYPE + 1 }, (_, i) => i + 1);
    expect(() => mergeNumbers(undefined, new Map([[8, ids]]))).toThrow();
  });
});
