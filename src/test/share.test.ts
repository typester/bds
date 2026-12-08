import { describe, expect, it } from "vitest";
import { TYPE } from "@/game/catalog";
import { decodeOutfit, encodeOutfit, SHARED_HALF } from "@/game/share";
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

describe("outfit links", () => {
  it("round-trips an outfit and leaves trailing empty slots out", () => {
    const wearing = new Map([
      ["head", 13],
      ["torso", 1049],
      ["hair", 7],
      ["skin", 6],
    ]);
    const text = encodeOutfit(wearing, numbersOf);
    // head 3, torso 50 ("1e"), then hands to cape empty, hair 1, then hair colour to eyes empty, skin 2.
    expect(text).toBe("1031e0000000000010000000002");
    expect(new Set(decodeOutfit(text, numbersOf))).toEqual(new Set([13, 1049, 7, 6]));
  });

  it("writes a collectible with no number as an empty slot", () => {
    expect(encodeOutfit(new Map([["head", 999]]), numbersOf)).toBe("1");
  });

  it("writes the Mount slot's appearance as its number and a plain mount after the shared half", () => {
    const skin = encodeOutfit(new Map([["mount", 302]]), numbersOf);
    const plain = encodeOutfit(new Map([["mount", 403]]), numbersOf);
    expect(skin.slice(-2)).toBe("02");
    expect(parseInt(plain.slice(-2), 36)).toBe(SHARED_HALF + 3);
    expect(skin.length).toBe(1 + 2 * 16);
    expect(decodeOutfit(skin, numbersOf)).toEqual([302]);
    expect(decodeOutfit(plain, numbersOf)).toEqual([403]);
  });

  it("writes the Boat, Cart and Cache slots after the Mount slot, numbered as it is", () => {
    const boat = encodeOutfit(new Map([["boat", 301]]), numbersOf);
    const cart = encodeOutfit(new Map([["cart", 402]]), numbersOf);
    const both = encodeOutfit(new Map([["mount", 302], ["cache", 401]]), numbersOf);
    expect(boat.length).toBe(1 + 2 * 17);
    expect(boat.slice(-2)).toBe("01");
    expect(cart.length).toBe(1 + 2 * 18);
    expect(parseInt(cart.slice(-2), 36)).toBe(SHARED_HALF + 2);
    expect(both.length).toBe(1 + 2 * 19);
    expect(both.slice(31, 33)).toBe("02");
    expect(parseInt(both.slice(-2), 36)).toBe(SHARED_HALF + 1);
    expect(decodeOutfit(boat, numbersOf)).toEqual([301]);
    expect(decodeOutfit(both, numbersOf)).toEqual([302, 401]);
  });

  it("writes the Stand slot last, after the Cache slot", () => {
    const stand = encodeOutfit(new Map([["cache", 401], ["stand", 402]]), numbersOf);
    expect(stand.length).toBe(1 + 2 * 20);
    expect(parseInt(stand.slice(-2), 36)).toBe(SHARED_HALF + 2);
    expect(decodeOutfit(stand, numbersOf)).toEqual([401, 402]);
  });

  it("reads a link from before the Mount slot, and one from before the Boat slot, as they were", () => {
    expect(new Set(decodeOutfit("1031e0000000000010000000002", numbersOf))).toEqual(new Set([13, 1049, 7, 6]));
    expect(decodeOutfit(`1${"00".repeat(15)}02`, numbersOf)).toEqual([302]);
  });

  it("refuses text of another version or shape", () => {
    expect(decodeOutfit("2abcd", numbersOf)).toBeNull();
    expect(decodeOutfit("1abc", numbersOf)).toBeNull();
    expect(decodeOutfit("c=typester&w=1,2", numbersOf)).toBeNull();
    expect(decodeOutfit("1", numbersOf)).toEqual([]);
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
