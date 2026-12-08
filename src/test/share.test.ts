import { describe, expect, it } from "vitest";
import { TYPE } from "@/game/catalog";
import type { Emblem } from "@/game/empires";
import { decodeOutfit, encodeOutfit, SHARED_HALF, type LinkNumbers } from "@/game/share";
import { mergeEmblemNumbers, mergeNumbers, MAX_PER_TYPE } from "../../scripts/numbering";

const NUMBERS: Record<number, number[]> = {
  [TYPE.ClothesHead]: [11, 12, 13],
  [TYPE.ClothesTorso]: Array.from({ length: 50 }, (_, i) => 1000 + i),
  [TYPE.Hair]: [7],
  [TYPE.BodyColor]: [5, 6],
  [TYPE.DeployableAppearanceOverride]: [301, 302],
  [TYPE.Deployable]: [401, 402, 403],
};
const numbersOf = (type: number) => NUMBERS[type] ?? [];
// Moonlight's emblem (empire_emblem_state of empire 122684): colour 1, colour 2, the shape and the icon.
const MOONLIGHT: Emblem = { color1: 1920998353, color2: 2077586943, shape: 1548459520, icon: 2092148595 };
const EMBLEM_NUMBERS = { colors: [3799337, 2077586943, 1920998353], icons: [11159455, 1548459520, 39560580, 2092148595] };
const numbers: LinkNumbers = { of: numbersOf, emblem: (list) => EMBLEM_NUMBERS[list] };

describe("outfit links", () => {
  it("round-trips an outfit and leaves trailing empty slots out", () => {
    const wearing = new Map([
      ["head", 13],
      ["torso", 1049],
      ["hair", 7],
      ["skin", 6],
    ]);
    const text = encodeOutfit(wearing, null, numbers);
    // head 3, torso 50 ("1e"), then hands to cape empty, hair 1, then hair colour to eyes empty, skin 2.
    expect(text).toBe("1031e0000000000010000000002");
    expect(new Set(decodeOutfit(text, numbers)?.ids)).toEqual(new Set([13, 1049, 7, 6]));
  });

  it("writes a collectible with no number as an empty slot", () => {
    expect(encodeOutfit(new Map([["head", 999]]), null, numbers)).toBe("1");
  });

  it("writes the Mount slot's appearance as its number and a plain mount after the shared half", () => {
    const skin = encodeOutfit(new Map([["mount", 302]]), null, numbers);
    const plain = encodeOutfit(new Map([["mount", 403]]), null, numbers);
    expect(skin.slice(-2)).toBe("02");
    expect(parseInt(plain.slice(-2), 36)).toBe(SHARED_HALF + 3);
    expect(skin.length).toBe(1 + 2 * 16);
    expect(decodeOutfit(skin, numbers)?.ids).toEqual([302]);
    expect(decodeOutfit(plain, numbers)?.ids).toEqual([403]);
  });

  it("writes the Boat, Cart and Cache slots after the Mount slot, numbered as it is", () => {
    const boat = encodeOutfit(new Map([["boat", 301]]), null, numbers);
    const cart = encodeOutfit(new Map([["cart", 402]]), null, numbers);
    const both = encodeOutfit(new Map([["mount", 302], ["cache", 401]]), null, numbers);
    expect(boat.length).toBe(1 + 2 * 17);
    expect(boat.slice(-2)).toBe("01");
    expect(cart.length).toBe(1 + 2 * 18);
    expect(parseInt(cart.slice(-2), 36)).toBe(SHARED_HALF + 2);
    expect(both.length).toBe(1 + 2 * 19);
    expect(both.slice(31, 33)).toBe("02");
    expect(parseInt(both.slice(-2), 36)).toBe(SHARED_HALF + 1);
    expect(decodeOutfit(boat, numbers)?.ids).toEqual([301]);
    expect(decodeOutfit(both, numbers)?.ids).toEqual([302, 401]);
  });

  it("writes the Stand slot last, after the Cache slot", () => {
    const stand = encodeOutfit(new Map([["cache", 401], ["stand", 402]]), null, numbers);
    expect(stand.length).toBe(1 + 2 * 20);
    expect(parseInt(stand.slice(-2), 36)).toBe(SHARED_HALF + 2);
    expect(decodeOutfit(stand, numbers)?.ids).toEqual([401, 402]);
  });

  it("reads a link from before the Mount slot, and one from before the Boat slot, as they were", () => {
    expect(new Set(decodeOutfit("1031e0000000000010000000002", numbers)?.ids)).toEqual(new Set([13, 1049, 7, 6]));
    expect(decodeOutfit(`1${"00".repeat(15)}02`, numbers)?.ids).toEqual([302]);
  });

  it("refuses text of another version or shape", () => {
    expect(decodeOutfit("2abcd", numbers)).toBeNull();
    expect(decodeOutfit("1abc", numbers)).toBeNull();
    expect(decodeOutfit("c=typester&w=1,2", numbers)).toBeNull();
    expect(decodeOutfit("1", numbers)).toEqual({ ids: [], emblem: null });
  });
});

describe("the emblem in links", () => {
  it("writes Moonlight's emblem as four pairs after the Stand slot and reads it back", () => {
    const text = encodeOutfit(new Map([["head", 13]]), MOONLIGHT, numbers);
    expect(text.length).toBe(1 + 2 * 24);
    // Colour 1 is third in the colours, colour 2 second; the shape second in the icons, the icon fourth.
    expect(text.slice(-8)).toBe("03020204");
    expect(decodeOutfit(text, numbers)).toEqual({ ids: [13], emblem: MOONLIGHT });
  });

  it("reads no emblem from a link made before it", () => {
    expect(decodeOutfit("1031e0000000000010000000002", numbers)?.emblem).toBeNull();
    expect(decodeOutfit(`1${"00".repeat(19)}01`, numbers)?.emblem).toBeNull();
  });

  it("leaves out an emblem one of whose ids has no number, and reads none from an empty pair", () => {
    const unknown = { ...MOONLIGHT, icon: 999 };
    expect(encodeOutfit(new Map([["head", 13]]), unknown, numbers)).toBe(encodeOutfit(new Map([["head", 13]]), null, numbers));
    expect(decodeOutfit(`1${"00".repeat(20)}03020004`, numbers)?.emblem).toBeNull();
  });
});

describe("mergeNumbers", () => {
  it("keeps the old order, appends new ids sorted, and never drops one", () => {
    const merged = mergeNumbers({ "8": [30, 10, 20] }, new Map([[8, [10, 20, 40, 35]], [10, [2, 1]]]));
    expect(merged["8"]).toEqual([30, 10, 20, 35, 40]);
    expect(merged["10"]).toEqual([1, 2]);
  });

  it("grows the emblem's lists at their ends only", () => {
    const merged = mergeEmblemNumbers({ colors: [5, 3], icons: [9] }, [3, 4, 5], [1, 9]);
    expect(merged).toEqual({ colors: [5, 3, 4], icons: [9, 1] });
  });

  it("stops when a type would pass what two characters can number", () => {
    const ids = Array.from({ length: MAX_PER_TYPE + 1 }, (_, i) => i + 1);
    expect(() => mergeNumbers(undefined, new Map([[8, ids]]))).toThrow();
  });
});
