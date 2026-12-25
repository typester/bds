import * as THREE from "three";
import { cachedFetch } from "@/lib/assetCache";
import { fetchText, pathOfGuid, rawUrl, wrapOfGuid } from "@/lib/repo";
import { asMap, asRef, namedEntries, parseUnityYaml, type YamlValue } from "@/lib/unityYaml";
import { decodePsd } from "@/lib/psd";
import { createCelMaterial, type CelParams } from "./celMaterial";

const SHADER_CEL = "28b5b31d78faf8a48bcf07d21897eff3";
const SHADER_CEL_DOUBLE = "b6946df7278f41e499ab355a01e9a48f";
const SHADER_FLAG = "2ba03025ed4488e4d98bf094f3bb3edb";
const SHADER_URP_LIT = "933532a4fcc9baf4fa0491de14d08ed7";
// LitNoPointLights.shader: URP Lit without the point lights, the glass lenses' since the game's 1.1.
const SHADER_LIT_NO_POINT_LIGHTS = "82194f4b333a498397deb79ad002aa95";

const textureLoader = new THREE.TextureLoader();
textureLoader.setCrossOrigin("anonymous");
const textures = new Map<string, Promise<THREE.Texture | null>>();

/** How a texture is sampled: a cel ramp is data, read point by point (its import settings in the game). */
export interface TextureOptions {
  ramp?: boolean;
}

const WRAPS: THREE.Wrapping[] = [THREE.RepeatWrapping, THREE.ClampToEdgeWrapping, THREE.MirroredRepeatWrapping];

async function loadImageTexture(url: string, wrap: [number, number], options: TextureOptions): Promise<THREE.Texture> {
  const response = await cachedFetch(url);
  if (!response.ok) throw new Error(`${response.status} for ${url}`);
  let t: THREE.Texture;
  if (/\.psd$/i.test(url)) {
    t = psdTexture(await response.arrayBuffer());
  } else {
    const objectUrl = URL.createObjectURL(await response.blob());
    try {
      t = await textureLoader.loadAsync(objectUrl);
    } finally {
      URL.revokeObjectURL(objectUrl);
    }
  }
  t.colorSpace = options.ramp ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  t.wrapS = options.ramp ? THREE.ClampToEdgeWrapping : (WRAPS[wrap[0]] ?? THREE.RepeatWrapping);
  t.wrapT = options.ramp ? THREE.ClampToEdgeWrapping : (WRAPS[wrap[1]] ?? THREE.RepeatWrapping);
  if (options.ramp) {
    t.magFilter = THREE.NearestFilter;
    t.minFilter = THREE.NearestFilter;
    t.generateMipmaps = false;
  }
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

export function loadTexture(guid: string | undefined, options: TextureOptions = {}): Promise<THREE.Texture | null> {
  if (!guid) return Promise.resolve(null);
  const key = options.ramp ? `${guid}:ramp` : guid;
  let p = textures.get(key);
  if (!p) {
    const path = pathOfGuid(guid);
    p = path ? loadImageTexture(rawUrl(path), wrapOfGuid(guid), options).catch(() => null) : Promise.resolve(null);
    textures.set(key, p);
  }
  return p;
}

/** A Photoshop file's merged image, as one texture (the boats' party materials use one). */
function psdTexture(buffer: ArrayBuffer): THREE.DataTexture {
  const image = decodePsd(buffer);
  const texture = new THREE.DataTexture(image.data, image.width, image.height, THREE.RGBAFormat);
  // The rows run from the top, as an image's do.
  texture.flipY = true;
  texture.generateMipmaps = true;
  texture.minFilter = THREE.LinearMipmapLinearFilter;
  texture.magFilter = THREE.LinearFilter;
  return texture;
}

export function num(v: YamlValue | undefined, fallback: number): number {
  const n = typeof v === "string" ? Number(v) : NaN;
  return Number.isFinite(n) ? n : fallback;
}

export function srgb(v: YamlValue | undefined, fallback: [number, number, number]): THREE.Color {
  const m = asMap(v);
  const c = [num(m.r, fallback[0]), num(m.g, fallback[1]), num(m.b, fallback[2])];
  return new THREE.Color().setRGB(c[0], c[1], c[2], THREE.SRGBColorSpace);
}

export interface MaterialDef {
  kind: "cel" | "flag" | "lit" | "other";
  params: CelParams;
  /** URP Lit only: the base colour's alpha, when the surface is transparent (glass lenses). */
  opacity: number | null;
}

const defs = new Map<string, Promise<MaterialDef | null>>();

/** A material of the game's repository, by GUID, as the parameters of the cel shader port. */
export function loadMaterialDef(guid: string): Promise<MaterialDef | null> {
  let p = defs.get(guid);
  if (!p) {
    p = readMaterialDef(guid);
    defs.set(guid, p);
  }
  return p;
}

async function readMaterialDef(guid: string): Promise<MaterialDef | null> {
  const path = pathOfGuid(guid);
  if (!path || !path.endsWith(".mat")) return null;
  const mat = parseUnityYaml(await fetchText(path), "Material");
  const shader = asRef(mat.m_Shader)?.guid ?? "";
  const props = asMap(mat.m_SavedProperties);
  const tex = namedEntries(props.m_TexEnvs);
  const floats = namedEntries(props.m_Floats);
  const colors = namedEntries(props.m_Colors);
  const texGuid = (name: string) => asRef(asMap(tex.get(name)).m_Texture)?.guid;
  const flag = (name: string, fallback: boolean) => num(floats.get(name), fallback ? 1 : 0) !== 0;

  const kind =
    shader === SHADER_CEL || shader === SHADER_CEL_DOUBLE
      ? "cel"
      : shader === SHADER_FLAG
        ? "flag"
        : shader === SHADER_URP_LIT || shader === SHADER_LIT_NO_POINT_LIGHTS
          ? "lit"
          : "other";
  const [mainTex, emissionMask, specMask] = await Promise.all([
    loadTexture(texGuid("MainTex") ?? texGuid("_BaseMap") ?? texGuid("_MainTex")),
    kind === "cel" ? loadTexture(texGuid("Mask_R_Emission")) : Promise.resolve(null),
    kind === "cel" ? loadTexture(texGuid("Texture2D_4e230a29ff8a4480b312afa2ee6020df")) : Promise.resolve(null),
  ]);

  const params: CelParams = {
    mainTex: kind === "flag" ? null : mainTex,
    emissionMask,
    specMask,
    // The flag shader (every cape's) paints its base colour, the empire's emblem over it when there is one.
    color: kind === "flag" ? srgb(colors.get("_BaseColor"), [0.62, 0.62, 0.62]) : srgb(colors.get("_Color") ?? colors.get("_BaseColor"), [1, 1, 1]),
    emission: srgb(colors.get("Color_82c8396190e14e88be8b2ddb4f9e3b5e"), [0, 0, 0]),
    texStrength: kind === "flag" ? 0 : num(floats.get("Vector1_cefd70aea3cd48f9a1b56314ca3d60f1"), 1),
    splitChannel: flag("Boolean_aae7b2797960401da2121cff98819fe9", false),
    rampOffset: num(floats.get("Toon_Ramp_Offset"), 0.5),
    rampSmoothness: num(floats.get("Toon_Ramp_Smoothness"), 0),
    ambient: kind === "flag" ? 0.25 : num(floats.get("_Ambient"), 0),
    rimPower: num(floats.get("Rim_Power"), 5),
    rimBrightness: num(floats.get("Brightness_Rim"), kind === "cel" ? 2 : 0),
    rimSmooth: flag("Boolean_b207cb5f92a44dd9b992195e93a9ea73", false),
    shiny: flag("Boolean_16d2c37492c14d5e8b0f7c97981261f7", false),
    invertSpecMask: flag("Boolean_b6fe999c31f4489cb4cd1bd5695fb9c6", false),
    specMaskIntensity: num(floats.get("Vector1_77fd2bd47594433f9835708dc72e1c9e"), 1),
    specEdge: num(floats.get("Vector1_8152d95bd665402faebb1ff996553b6f"), 1),
    specStrength: num(floats.get("Vector1_e3e64654573940b893219063aaecb303"), 1),
    smoothness: num(floats.get("Vector1_9136f4e1beb54dad8c243c8d0c213c5a"), 0),
    doubleSided: shader === SHADER_CEL_DOUBLE || num(floats.get("_Cull"), 2) === 0,
    ...(kind === "flag"
      ? {
          emblem: {
            scale: num(floats.get("_Scale"), 1),
            outlineStart: num(floats.get("_OutlineStart"), 0.2),
            outlineEnd: num(floats.get("_OutlineEnd"), 0.5),
          },
        }
      : {}),
  };
  const transparent = kind === "lit" && num(floats.get("_Surface"), 0) === 1;
  const opacity = transparent ? num(asMap(colors.get("_BaseColor")).a, 1) : null;
  return { kind, params, opacity };
}

export interface MaterialOverrides {
  color?: THREE.Color;
  emission?: THREE.Color;
}

export function createMaterial(def: MaterialDef | null, overrides: MaterialOverrides = {}): THREE.Material {
  if (!def) return new THREE.MeshLambertMaterial({ color: 0x888888 });
  if (def.kind === "lit") {
    return new THREE.MeshBasicMaterial({
      map: def.params.mainTex,
      color: def.params.color,
      transparent: def.opacity !== null,
      opacity: def.opacity ?? 1,
      depthWrite: def.opacity === null,
    });
  }
  return createCelMaterial({
    ...def.params,
    color: overrides.color ?? def.params.color,
    emission: overrides.emission ?? def.params.emission,
  });
}
