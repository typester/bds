import { describe, expect, it } from "vitest";
import {
  empireOf,
  firstEmblem,
  hueOf,
  parseIconCode,
  readEmpireTables,
  sameEmblem,
  toEmpireData,
  validEmblem,
  type Emblem,
} from "@/game/empires";
import { cutGlyph, emblemLayer, paintEmblem, parseEmblemAtlas, sampleGlyph, type Glyph } from "@/render/emblem";

// A hand-written font asset in the shape of TextMeshPro's: two glyphs in an 8×8 Alpha8 atlas with a padding of 1.
// Texel (x, y) of the atlas holds 10 × y + x, rows from the bottom.
const ATLAS_HEX = Array.from({ length: 64 }, (_, i) => (10 * Math.floor(i / 8) + (i % 8)).toString(16).padStart(2, "0")).join("");
const FONT_ASSET = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!114 &11400000
MonoBehaviour:
  m_Name: Test SDF
  m_GlyphTable:
  - m_Index: 3
    m_Metrics:
      m_Width: 2
      m_Height: 3
    m_GlyphRect:
      m_X: 1
      m_Y: 2
      m_Width: 2
      m_Height: 3
    m_Scale: 1
    m_AtlasIndex: 0
  - m_Index: 5
    m_Metrics:
      m_Width: 1
      m_Height: 1
    m_GlyphRect:
      m_X: 6
      m_Y: 6
      m_Width: 1
      m_Height: 1
    m_Scale: 1
    m_AtlasIndex: 0
  m_CharacterTable:
  - m_ElementType: 1
    m_Unicode: 250
    m_GlyphIndex: 3
    m_Scale: 1
  - m_ElementType: 1
    m_Unicode: 65424
    m_GlyphIndex: 5
    m_Scale: 1
  m_AtlasWidth: 8
  m_AtlasHeight: 8
  m_AtlasPadding: 1
--- !u!28 &2800000
Texture2D:
  m_Name: Test SDF Atlas
  m_Width: 8
  m_Height: 8
  m_CompleteImageSize: 64
  m_TextureFormat: 1
  image data: 64
  _typelessdata: ${ATLAS_HEX}
`;

// Moonlight's emblem and its four choices, as empire_emblem_state and the desc tables give them.
const MOONLIGHT: Emblem = { color1: 1920998353, color2: 2077586943, shape: 1548459520, icon: 2092148595 };
const TABLES = {
  empire_state: [
    { entity_id: 122684, name: "Moonlight", num_claims: 1, owner_type: ["Player", []] },
    { entity_id: 131, name: "fallen Empire", num_claims: 0 },
    { entity_id: 7, name: "\tAscendancy ", num_claims: 2 },
  ],
  // bitcraftsync's spelling of the numbered columns (color_1_id) in the first rows, bitjita's (color1_id) in the last.
  empire_emblem_state: [
    { entity_id: 122684, icon_id: 2092148595, shape_id: 1548459520, color_1_id: 1920998353, color_2_id: 2077586943 },
    { entity_id: 131, icon_id: 2092148595, shape_id: 1548459520, color_1_id: 1920998353, color_2_id: 300 },
    { entity_id: 7, icon_id: 2092148595, shape_id: 1548459520, color1_id: 1920998353, color2_id: 2077586943 + 1 },
  ],
  empire_color_desc: [
    // An option comes as [0, value] or [1, {}] from bitcraftsync; {some} or {none} is read too.
    { id: 1920998353, color_argb: 0xffe0e0e0, color_2_argb: [1, {}] },
    { id: 2077586943, color_argb: 0xff707070, color_2_argb: [0, 0xff1f1f1f] },
    { id: 2077586944, color_argb: 0xff2040c0, color2_argb: { some: 0xff102060 } },
    { id: 300, color_argb: 0xffc02020, color_2_argb: [0, 0xff601010] },
    { id: 301, color_argb: 0xff20c020, color2_argb: { none: [] } },
  ],
  empire_icon_desc: [
    { id: 2092148595, icon_unicode: "\\u00FA", is_shape: false },
    { id: 1548459520, icon_unicode: "\\uFF90", is_shape: true },
    { id: 9, icon_unicode: "u0035", is_shape: false },
  ],
};

describe("the emblem font's atlas", () => {
  const atlas = parseEmblemAtlas(FONT_ASSET);

  it("reads the characters' rects, the padding and the texels", () => {
    expect(atlas.width).toBe(8);
    expect(atlas.padding).toBe(1);
    expect(atlas.rects.get(250)).toEqual([1, 2, 2, 3]);
    expect(atlas.rects.get(65424)).toEqual([6, 6, 1, 1]);
    expect(atlas.alpha[3 * 8 + 5]).toBe(35);
  });

  it("cuts a glyph with the padding round it, rows from the bottom as GetPixels gives them", () => {
    const g = cutGlyph(atlas, 250)!;
    expect([g.width, g.height]).toEqual([4, 5]);
    // The glyph's lower left texel, padding included, is the atlas's (0, 1); its upper right (3, 5).
    expect(g.alpha[0]).toBe(10);
    expect(g.alpha[4 * 4 + 3]).toBe(53);
    expect(cutGlyph(atlas, 66)).toBeNull();
  });

  it("samples a glyph bilinearly, clamped at its edges", () => {
    const g: Glyph = { width: 2, height: 1, alpha: new Uint8Array([0, 255]) };
    expect(sampleGlyph(g, 0, 0.5)).toBe(0);
    expect(sampleGlyph(g, 0.5, 0.5)).toBeCloseTo(0.5);
    expect(sampleGlyph(g, 1, 0.5)).toBe(1);
  });
});

describe("painting an emblem", () => {
  it("takes the icon past OutlineEnd, its outline past OutlineStart, then the shape past 0.5, then the cloth", () => {
    expect(emblemLayer(0, 0.6)).toBe(2);
    expect(emblemLayer(0.9, 0.6)).toBe(2);
    expect(emblemLayer(0, 0.3)).toBe(1);
    expect(emblemLayer(0, 0.2)).toBe(0);
    expect(emblemLayer(0.6, 0.1)).toBe(1);
    expect(emblemLayer(0.5, 0)).toBe(0);
  });

  it("covers the square with the shape and its middle with the icon", () => {
    const full: Glyph = { width: 4, height: 4, alpha: new Uint8Array(16).fill(255) };
    const out = { width: 8, height: 8, data: new Uint8ClampedArray(8 * 8 * 4) };
    paintEmblem(out, full, full, [
      [10, 10, 10],
      [100, 100, 100],
      [200, 200, 200],
    ]);
    const at = (x: number, y: number) => out.data[(y * 8 + x) * 4];
    expect(at(0, 0)).toBe(100);
    expect(at(4, 4)).toBe(200);
    expect(out.data[3]).toBe(255);
  });

  it("draws a lone glyph on transparent texels", () => {
    const out = { width: 2, height: 2, data: new Uint8ClampedArray(16) };
    paintEmblem(out, { width: 1, height: 1, alpha: new Uint8Array([0]) }, null, null);
    expect([...out.data]).toEqual(new Array(16).fill(0));
  });
});

describe("the empires' tables", () => {
  const data = toEmpireData(readEmpireTables(TABLES));

  it("reads the icon codes as the game does", () => {
    expect(parseIconCode("\\u00FA")).toBe(0xfa);
    expect(parseIconCode("u0035")).toBe(0x35);
    expect(parseIconCode("\\uFF90")).toBe(0xff90);
    expect(parseIconCode("z")).toBeNull();
  });

  it("lists the empires by name, each with its emblem", () => {
    expect(data.empires.map((e) => e.name)).toEqual(["Ascendancy", "fallen Empire", "Moonlight"]);
    expect(data.empires[2]).toEqual({ id: 122684, name: "Moonlight", claims: 1, emblem: MOONLIGHT });
  });

  it("splits the colours as the editor does, a colour 2 having a second shade, each list by hue", () => {
    expect(data.color1s.map((c) => c.id)).toEqual([1920998353, 301]);
    expect(data.color2s.map((c) => c.id)).toEqual([2077586943, 300, 2077586944]);
    expect(data.colors.get(2077586943)?.argb2).toBe(0xff1f1f1f);
    expect(data.iconList.map((i) => i.id)).toEqual([2092148595, 9]);
    expect(data.shapeList.map((i) => i.code)).toEqual([0xff90]);
  });

  it("orders colours by Unity's hue", () => {
    expect(hueOf(0xffff0000)).toBe(0);
    expect(hueOf(0xff00ff00)).toBeCloseTo(1 / 3);
    expect(hueOf(0xff0000ff)).toBeCloseTo(2 / 3);
    expect(hueOf(0xffff00ff)).toBeCloseTo(5 / 6);
    expect(hueOf(0xff808080)).toBe(0);
  });

  it("names an emblem by the empire that has it, and checks its four choices", () => {
    expect(empireOf(data, MOONLIGHT)?.name).toBe("Moonlight");
    expect(empireOf(data, { ...MOONLIGHT, color2: 2077586944 })?.name).toBe("Ascendancy");
    expect(empireOf(data, { ...MOONLIGHT, icon: 9 })).toBeNull();
    expect(sameEmblem(MOONLIGHT, { ...MOONLIGHT })).toBe(true);
    expect(validEmblem(data, MOONLIGHT)).toBe(true);
    expect(validEmblem(data, { ...MOONLIGHT, color1: 2077586943 })).toBe(false);
    expect(validEmblem(data, { ...MOONLIGHT, icon: 1548459520 })).toBe(false);
    expect(firstEmblem(data)).toEqual({ icon: 2092148595, shape: 1548459520, color1: 1920998353, color2: 2077586943 });
  });
});
