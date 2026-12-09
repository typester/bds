import * as THREE from "three";
import type { Emblem, EmpireData } from "@/game/empires";
import { EMBLEM_FONT_PATH, fetchText } from "@/lib/repo";
import { asList, asMap, parseUnityYaml } from "@/lib/unityYaml";

// An empire's emblem as the game paints it on a cape (EmpireEmblemMaterialCache, EmpireEmblem.hlsl): the icon and the
// shape are glyphs cut from the SDF atlas of the "EmpireIcons SDF" font asset, each with the atlas padding round it.

/** The font asset's atlas: one byte a texel, rows from the bottom as Unity keeps them, and each character's rect. */
export interface EmblemAtlas {
  width: number;
  height: number;
  padding: number;
  alpha: Uint8Array;
  /** By code point: x and y of the glyph's lower left corner, its width and its height, in texels. */
  rects: Map<number, [number, number, number, number]>;
}

/** A glyph as GetTextureFromFont cuts it: its rect grown by the padding, rows from the bottom. */
export interface Glyph {
  width: number;
  height: number;
  alpha: Uint8Array;
}

const num = (v: unknown) => Number(typeof v === "string" ? v : NaN);

export function parseEmblemAtlas(text: string): EmblemAtlas {
  const font = parseUnityYaml(text, "MonoBehaviour");
  const glyphRects = new Map<number, [number, number, number, number]>();
  for (const g of asList(font.m_GlyphTable)) {
    const m = asMap(g);
    const r = asMap(m.m_GlyphRect);
    glyphRects.set(num(m.m_Index), [num(r.m_X), num(r.m_Y), num(r.m_Width), num(r.m_Height)]);
  }
  const rects = new Map<number, [number, number, number, number]>();
  for (const c of asList(font.m_CharacterTable)) {
    const m = asMap(c);
    const rect = glyphRects.get(num(m.m_GlyphIndex));
    if (rect) rects.set(num(m.m_Unicode), rect);
  }
  // The atlas is the file's Texture2D document; its texels are one long hex line, read without the YAML reader.
  const texture = text.slice(text.search(/^--- !u!28 /m));
  const field = (name: string) => Number(new RegExp(`\\n\\s+${name}: (\\d+)`).exec(texture)?.[1]);
  const width = field("m_Width");
  const height = field("m_Height");
  if (field("m_TextureFormat") !== 1) throw new Error("The emblem font's atlas is not Alpha8");
  const hex = /\n\s+_typelessdata: ([0-9a-f]+)/.exec(texture)?.[1] ?? "";
  if (hex.length !== width * height * 2) throw new Error("The emblem font's atlas is not complete");
  const alpha = new Uint8Array(width * height);
  const nibble = (c: number) => (c <= 57 ? c - 48 : c - 87);
  for (let i = 0, j = 0; i < alpha.length; i++, j += 2) alpha[i] = (nibble(hex.charCodeAt(j)) << 4) | nibble(hex.charCodeAt(j + 1));
  return { width, height, padding: num(font.m_AtlasPadding), alpha, rects };
}

export function cutGlyph(atlas: EmblemAtlas, code: number): Glyph | null {
  const rect = atlas.rects.get(code);
  if (!rect) return null;
  const p = atlas.padding;
  const [x0, y0] = [rect[0] - p, rect[1] - p];
  const width = rect[2] + 2 * p;
  const height = rect[3] + 2 * p;
  const alpha = new Uint8Array(width * height);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const ax = x0 + x;
      const ay = y0 + y;
      if (ax >= 0 && ay >= 0 && ax < atlas.width && ay < atlas.height) alpha[y * width + x] = atlas.alpha[ay * atlas.width + ax];
    }
  }
  return { width, height, alpha };
}

let atlasPromise: Promise<EmblemAtlas> | null = null;

/** The emblem font's atlas, fetched (8 MB of YAML, about 1 MB over the wire) and read once. */
export function loadEmblemAtlas(): Promise<EmblemAtlas> {
  if (!atlasPromise) {
    atlasPromise = fetchText(EMBLEM_FONT_PATH).then(parseEmblemAtlas);
    atlasPromise.catch(() => (atlasPromise = null));
  }
  return atlasPromise;
}

/** Bilinear, as the shader's sampler (Linear, Clamp); u and v in [0, 1], v up. */
export function sampleGlyph(g: Glyph, u: number, v: number): number {
  const x = Math.min(Math.max(u * g.width - 0.5, 0), g.width - 1);
  const y = Math.min(Math.max(v * g.height - 0.5, 0), g.height - 1);
  const x0 = Math.floor(x);
  const y0 = Math.floor(y);
  const x1 = Math.min(x0 + 1, g.width - 1);
  const y1 = Math.min(y0 + 1, g.height - 1);
  const fx = x - x0;
  const fy = y - y0;
  const at = (xx: number, yy: number) => g.alpha[yy * g.width + xx];
  const a = at(x0, y0) * (1 - fx) + at(x1, y0) * fx;
  const b = at(x0, y1) * (1 - fx) + at(x1, y1) * fx;
  return (a * (1 - fy) + b * fy) / 255;
}

/** The shader's thresholds: the shape is drawn past 0.5; the icon's outline from OutlineStart to OutlineEnd, its body past that. */
export interface EmblemThresholds {
  outlineStart: number;
  outlineEnd: number;
}

/** The cape material's (Cape_Basic_A): the game's material values, used where a material is not at hand. */
export const CAPE_THRESHOLDS: EmblemThresholds = { outlineStart: 0.2, outlineEnd: 0.5 };

/** Which colour of the emblem a point takes, as OverlayEmblem decides: 0 the cloth, 1 the shape, 2 the icon. */
export function emblemLayer(shapeAlpha: number, iconAlpha: number, t: EmblemThresholds = CAPE_THRESHOLDS): 0 | 1 | 2 {
  if (iconAlpha > t.outlineEnd) return 2;
  if (iconAlpha > t.outlineStart) return 1;
  return shapeAlpha > 0.5 ? 1 : 0;
}

export type Rgb = [number, number, number];

export function rgbOf(argb: number): Rgb {
  return [(argb >>> 16) & 255, (argb >>> 8) & 255, argb & 255];
}

/** An emblem's colours, sRGB bytes: the cloth (colour 2's dark shade), the shape (colour 2) and the icon (colour 1). */
export function emblemColors(data: EmpireData, e: Emblem): [Rgb, Rgb, Rgb] | null {
  const c1 = data.colors.get(e.color1);
  const c2 = data.colors.get(e.color2);
  if (!c1 || !c2) return null;
  return [rgbOf(c2.argb2 ?? 0), rgbOf(c2.argb), rgbOf(c1.argb)];
}

/** Where a glyph's padded box lands when fitted, aspect kept, in a square of side 1 centred on (0.5, 0.5). */
function fitted(g: Glyph, u: number, v: number, scale: number): [number, number] {
  const side = Math.max(g.width, g.height);
  return [((u - 0.5) / scale) * (side / g.width) + 0.5, ((v - 0.5) / scale) * (side / g.height) + 0.5];
}

function inside(u: number, v: number) {
  return u >= 0 && u <= 1 && v >= 0 && v <= 1;
}

/**
 * Paints an emblem as the game's UI shows it (AbstractEmpireEmblem): the cloth colour behind, the shape filling the
 * square and the icon at half size in its middle, outlined in the shape's colour, each glyph's box kept square.
 * `colors` null draws the shape alone in `glyphColor` on transparent texels, for a list of glyphs.
 */
export function paintEmblem(
  out: { width: number; height: number; data: Uint8ClampedArray },
  shape: Glyph | null,
  icon: Glyph | null,
  colors: [Rgb, Rgb, Rgb] | null,
  glyphColor: Rgb = [230, 232, 235],
) {
  const { width, height, data } = out;
  const samples = [0.25, 0.75];
  for (let py = 0; py < height; py++) {
    for (let px = 0; px < width; px++) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      for (const sy of samples) {
        for (const sx of samples) {
          const u = (px + sx) / width;
          const v = 1 - (py + sy) / height;
          let shapeA = 0;
          if (shape) {
            const [su, sv] = fitted(shape, u, v, 1);
            if (inside(su, sv)) shapeA = sampleGlyph(shape, su, sv);
          }
          let iconA = 0;
          if (icon) {
            const [iu, iv] = fitted(icon, u, v, 0.5);
            if (inside(iu, iv)) iconA = sampleGlyph(icon, iu, iv);
          }
          if (colors) {
            const c = colors[emblemLayer(shapeA, iconA)];
            r += c[0];
            g += c[1];
            b += c[2];
            a += 255;
          } else if (shapeA > 0.5) {
            r += glyphColor[0];
            g += glyphColor[1];
            b += glyphColor[2];
            a += 255;
          }
        }
      }
      const i = (py * width + px) * 4;
      const n = samples.length * samples.length;
      // Colours averaged over the covered samples only, so a glyph's edge fades in alpha rather than to black.
      const covered = a / 255;
      data[i] = covered ? r / covered : 0;
      data[i + 1] = covered ? g / covered : 0;
      data[i + 2] = covered ? b / covered : 0;
      data[i + 3] = a / n;
    }
  }
}

/** What the cape's shader needs to paint an emblem: linear colours and the two glyphs as textures. */
export interface EmblemPaint {
  cloth: THREE.Color;
  shapeColor: THREE.Color;
  iconColor: THREE.Color;
  shape: THREE.Texture;
  icon: THREE.Texture;
}

const glyphTextures = new Map<number, THREE.DataTexture>();

function glyphTexture(atlas: EmblemAtlas, code: number): THREE.DataTexture | null {
  let t = glyphTextures.get(code);
  if (!t) {
    const g = cutGlyph(atlas, code);
    if (!g) return null;
    // Rows from the bottom, as the texture's v runs: the data goes up as it is.
    t = new THREE.DataTexture(g.alpha, g.width, g.height, THREE.RedFormat, THREE.UnsignedByteType);
    t.unpackAlignment = 1;
    t.wrapS = THREE.ClampToEdgeWrapping;
    t.wrapT = THREE.ClampToEdgeWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearFilter;
    t.generateMipmaps = false;
    t.colorSpace = THREE.NoColorSpace;
    t.needsUpdate = true;
    glyphTextures.set(code, t);
  }
  return t;
}

const srgbColor = (c: Rgb) => new THREE.Color().setRGB(c[0] / 255, c[1] / 255, c[2] / 255, THREE.SRGBColorSpace);

/** The paint for an emblem, or null if one of its ids is not among the game's choices. */
export async function emblemPaint(data: EmpireData, e: Emblem): Promise<EmblemPaint | null> {
  const colors = emblemColors(data, e);
  const iconCode = data.icons.get(e.icon)?.code;
  const shapeCode = data.icons.get(e.shape)?.code;
  if (!colors || iconCode === undefined || shapeCode === undefined) return null;
  const atlas = await loadEmblemAtlas();
  const icon = glyphTexture(atlas, iconCode);
  const shape = glyphTexture(atlas, shapeCode);
  if (!icon || !shape) return null;
  return { cloth: srgbColor(colors[0]), shapeColor: srgbColor(colors[1]), iconColor: srgbColor(colors[2]), shape, icon };
}
