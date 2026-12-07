import { AnimationClip } from "three";
import { describe, expect, it } from "vitest";
import { decodeSlots } from "@/game/catalog";
import { parseColor, parseEmission } from "@/game/dress";
import { parseLossless } from "@/game/relay";
import { hairMesh, pickClip } from "@/render/character";

describe("parseLossless", () => {
  it("keeps entity ids past 2^53 exact", () => {
    const row = parseLossless('{"entity_id":1224979099409816230,"region_id":14,"ids":[1369094287665414754, 7]}') as Record<string, unknown>;
    expect(row.entity_id).toBe("1224979099409816230");
    expect(row.region_id).toBe(14);
    expect(row.ids).toEqual(["1369094287665414754", 7]);
  });
});

describe("collectible colours", () => {
  it("reads #RRGGBB as sRGB", () => {
    const c = parseColor("#818181")!;
    expect(c.getHexString()).toBe("818181");
    expect(parseColor("")).toBeUndefined();
  });

  it("reads Color(r,g,b,a) as linear HDR, unconverted", () => {
    const e = parseEmission("Color(0, 2.0078, 5.992, 0)")!;
    expect([e.r, e.g, e.b]).toEqual([0, 2.0078, 5.992]);
    expect(parseEmission("")).toBeUndefined();
  });
});

describe("decodeSlots", () => {
  it("reads the relays' [item option, slot type] pairs", () => {
    const slots = decodeSlots([
      [[1, []], [0, []]],
      [[0, [963545550, 1, [0, []], [1, []]]], [6, []]],
    ]);
    expect(slots).toEqual([
      { itemId: null, primary: 0 },
      { itemId: 963545550, primary: 6 },
    ]);
  });
});

describe("hairMesh", () => {
  const def = {
    mesh: { fileID: "1", guid: "base" },
    frontMesh: { fileID: "2", guid: "front" },
    bottomMesh: { fileID: "3", guid: "bottom" },
    fullMesh: null,
  };

  it("picks the mesh a hat's clothing mask leaves", () => {
    expect(hairMesh(def, "None")?.guid).toBe("base");
    expect(hairMesh(def, "HairFront")?.guid).toBe("front");
    expect(hairMesh(def, "HairBottom")?.guid).toBe("bottom");
    expect(hairMesh(def, "HairFull")?.guid).toBe("base");
    expect(hairMesh(def, "Bald")).toBeNull();
  });
});

describe("pickClip", () => {
  const pose = new AnimationClip("A POSE", 0.04, []);
  const fast = new AnimationClip("RUN_FAST", 0.67, []);

  it("picks a motion's clip by name, never a reference pose", () => {
    expect(pickClip([pose, fast], "RUN_FAST")).toBe(fast);
    expect(pickClip([pose, fast], "RUN")).toBe(fast);
    expect(pickClip([pose], "RUN_FAST")).toBeNull();
  });
});
