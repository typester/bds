import * as THREE from "three";
import { fetchText, pathOfGuid } from "@/lib/repo";
import { asList, asMap, asRef, namedEntries, parseUnityYaml, type YamlMap } from "@/lib/unityYaml";
import { light } from "./celMaterial";
import { createMaterial, loadMaterialDef, loadTexture, num, srgb } from "./materials";

// The boats', carts' and caches' materials. The game draws them with Flat Kit's Stylized Surface and Staggart's
// Stylized Grass, paid packages the public repository replaces with stand-ins (Shaders/Fallback); these are ports of
// those stand-ins: a base colour and texture shaded in cel steps, and the grass's ambient sway for the flags. The
// stand-in's height gradient is left out: it measures height in the world, where everything above 0.3 m takes the
// gradient's grey, which the game's own pictures of the boats do not show. Its specular is drawn as a small hard spot
// around the half vector, the size setting its spread, as the inflatable raft's icon shows it: the stand-in's reading
// covers most of the lit side at the sizes these materials use (0.35 and 0.5).

const SHADER_SURFACE = "a98eec4f16d7c45fbbe7584b82968acf";
const SHADER_GRASS = "0445f9e33b91b4ef0861836d54d1a9da";
const SHADER_CEL = "28b5b31d78faf8a48bcf07d21897eff3";
const SHADER_CEL_DOUBLE = "b6946df7278f41e499ab355a01e9a48f";
const SHADER_URP_LIT = "933532a4fcc9baf4fa0491de14d08ed7";
// The older lit graphs, which the Fisher's and the Cheater's Boat still use, lit as URP Lit lights them:
// bitcraft_Material_01 tints the base texture; Bitcraft_Material_02 (the Fisher's sail) lays the texture, tinted, over
// the base tint through an "Overlay" subgraph the public repository lacks, read here as the texture's opaque part
// covering the tint (the sail's texture is white diamonds on transparent black, which the game's icon shows red).
const SHADER_LEGACY = "5b8a7e2214f208f4fbd6ab08256f3124";
const SHADER_LEGACY_OVERLAY = "1c73a605074142b48b80d1d92b0d797b";
// Their light from the sky, which URP takes from the scene's ambient probe.
const LEGACY_AMBIENT = 0.45;

// The flags' light from the sky, which the grass stand-in takes from the scene's ambient probe.
const GRASS_AMBIENT = 0.35;

/** Uniforms a deployable's materials share: the time, and the frame of the game's world (Unity's axes and metres). */
export interface SharedUniforms {
  time: { value: number };
  gameFromWorld: { value: THREE.Matrix4 };
  worldFromGame: { value: THREE.Matrix4 };
}

const vertexShader = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
uniform vec4 baseMapST;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vUv = uv * baseMapST.xy + baseMapST.zw;
  vec3 objectNormal = vec3(normal);
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  vec3 transformed = vec3(position);
  #include <skinning_vertex>
  vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(transpose(inverse(mat3(modelMatrix))) * objectNormal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const surfaceFragment = /* glsl */ `
uniform sampler2D baseMap;
uniform bool hasBaseMap;
uniform vec3 baseColor;
uniform float baseAlpha;
uniform float fadeOut;
uniform float textureImpact;
uniform int celMode;
uniform vec3 colorDim;
uniform vec3 colorDimSteps;
uniform vec3 colorDimCurve;
uniform float selfShadingSize;
uniform float shadowEdgeSize;
uniform float flatness;
uniform sampler2D celStep;
uniform bool hasCelStep;
uniform sampler2D celCurve;
uniform bool hasCelCurve;
uniform bool celExtra;
uniform vec3 colorDimExtra;
uniform float selfShadingSizeExtra;
uniform float shadowEdgeSizeExtra;
uniform bool specular;
uniform vec3 specularColor;
uniform float specularSize;
uniform float specularEdgeSmoothness;
uniform bool rim;
uniform vec4 rimColor;
uniform float rimLightAlign;
uniform float rimSize;
uniform float rimEdgeSmoothness;
uniform float lightContribution;
uniform bool emission;
uniform sampler2D emissionMap;
uniform bool hasEmissionMap;
uniform vec3 emissionColor;
uniform bool alphaClip;
uniform float cutoff;
uniform bool transparentSurface;
uniform vec3 lightDirection;
uniform vec3 lightColor;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

float celStepOf(float ndotl, float size, float edge) {
  float threshold = 1.0 - size * 2.0;
  return smoothstep(threshold - edge, threshold + edge, ndotl);
}

void main() {
  vec4 tex = hasBaseMap ? texture2D(baseMap, vUv) : vec4(1.0);
  float alpha = tex.a * baseAlpha * clamp(fadeOut, 0.0, 1.0);
  if (alphaClip && alpha < cutoff) discard;

  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(lightDirection);
  float ndotl = dot(N, L);

  vec3 lit = baseColor;
  vec3 color = lit;
  if (celMode == 1) {
    color = mix(colorDim, lit, celStepOf(mix(ndotl, 1.0, 1.0 - flatness), selfShadingSize, shadowEdgeSize));
  } else if (celMode == 2) {
    float ramp = hasCelStep ? texture2D(celStep, vec2(clamp(ndotl * 0.5 + 0.5, 0.0, 1.0), 0.5)).r : 1.0;
    color = mix(colorDimSteps, lit, ramp);
  } else if (celMode == 3) {
    float ramp = hasCelCurve ? texture2D(celCurve, vec2(clamp(ndotl * 0.5 + 0.5, 0.0, 1.0), 0.5)).r : 1.0;
    color = mix(colorDimCurve, lit, ramp);
  }
  if (celExtra) color = mix(color * colorDimExtra, color, celStepOf(ndotl, selfShadingSizeExtra, shadowEdgeSizeExtra));

  color *= mix(vec3(1.0), tex.rgb, textureImpact);

  vec3 V = normalize(cameraPosition - vWorldPos);
  if (specular) {
    float ndoth = dot(N, normalize(L + V)) * 0.5 + 0.5;
    float spread = 1.0 - specularSize;
    float spot = pow(max(ndoth, 0.0), 100.0 * spread * spread);
    float edge = specularEdgeSmoothness * 0.1;
    color = mix(color, specularColor, smoothstep(0.5 - edge, 0.5 + edge, spot) * step(0.0, ndotl));
  }
  if (rim) {
    float r = 1.0 - clamp(dot(V, N), 0.0, 1.0);
    r *= mix(1.0, clamp(ndotl, 0.0, 1.0), rimLightAlign);
    float threshold = 1.0 - rimSize;
    color = mix(color, rimColor.rgb, smoothstep(threshold - rimEdgeSmoothness * 0.5, threshold + rimEdgeSmoothness * 0.5, r) * rimColor.a);
  }

  color *= mix(vec3(1.0), lightColor, lightContribution);
  if (emission) color += (hasEmissionMap ? texture2D(emissionMap, vUv).rgb : vec3(1.0)) * emissionColor;

  gl_FragColor = vec4(color, transparentSurface ? alpha : 1.0);
  #include <colorspace_fragment>
}
`;

const grassVertex = /* glsl */ `
#include <common>
uniform vec4 baseMapST;
uniform float time;
uniform mat4 gameFromWorld;
uniform mat4 worldFromGame;
uniform float windStrength;
uniform float windSpeed;
uniform vec3 windDirection;
uniform float windVertexRand;
uniform float windObjectRand;
uniform float windSwinging;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vMask;
varying float vObjectRand;

float hash13(vec3 p) {
  p = fract(p * 0.1031);
  p += dot(p, p.zyx + 31.32);
  return fract((p.x + p.y) * p.z);
}

void main() {
  vUv = uv * baseMapST.xy + baseMapST.zw;
  #ifdef USE_COLOR
    vMask = color.r;
  #else
    vMask = 1.0;
  #endif
  vec3 objectPos = (gameFromWorld * modelMatrix * vec4(0.0, 0.0, 0.0, 1.0)).xyz;
  vec3 positionWS = (gameFromWorld * modelMatrix * vec4(position, 1.0)).xyz;
  float objectRand = hash13(floor(objectPos * 10.0)) * windObjectRand;
  float vertexRand = hash13(positionWS * 7.3) * windVertexRand * 0.25;
  float phase = time * windSpeed + objectRand * 6.2831 + vertexRand + dot(positionWS.xz, vec2(0.13, 0.17));
  float sway = sin(phase) * (1.0 - windSwinging) + sin(phase * 2.3) * windSwinging;
  vec3 dir = normalize(vec3(windDirection.x, 0.0, windDirection.z) + vec3(0.0001, 0.0, 0.0));
  positionWS += dir * sway * windStrength * vMask * 0.5;
  vObjectRand = hash13(floor(objectPos * 10.0));
  vec4 worldPos = worldFromGame * vec4(positionWS, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(transpose(inverse(mat3(modelMatrix))) * normal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const grassFragment = /* glsl */ `
uniform sampler2D baseMap;
uniform bool hasBaseMap;
uniform vec3 baseColor;
uniform float baseAlpha;
uniform float cutoff;
uniform vec4 hueVariation;
uniform float occlusionStrength;
uniform float vertexDarkening;
uniform float translucencyDirect;
uniform float ambient;
uniform vec3 lightDirection;
uniform vec3 lightColor;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
varying float vMask;
varying float vObjectRand;

void main() {
  vec4 tex = hasBaseMap ? texture2D(baseMap, vUv) : vec4(1.0);
  if (tex.a * baseAlpha < cutoff) discard;
  vec3 albedo = tex.rgb * baseColor;
  albedo = mix(albedo, hueVariation.rgb, vObjectRand * hueVariation.a);
  albedo *= mix(1.0 - occlusionStrength, 1.0, vMask);
  albedo *= 1.0 - vObjectRand * vertexDarkening;
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 L = normalize(lightDirection);
  float ndotl = clamp(dot(N, L) * 0.5 + 0.5, 0.0, 1.0);
  vec3 V = normalize(cameraPosition - vWorldPos);
  float translucency = clamp(dot(-V, L), 0.0, 1.0) * translucencyDirect * vMask;
  vec3 color = albedo * (lightColor * (ndotl + translucency) + ambient);
  gl_FragColor = vec4(color, 1.0);
  #include <colorspace_fragment>
}
`;

const legacyFragment = /* glsl */ `
uniform sampler2D baseMap;
uniform bool hasBaseMap;
uniform vec3 tint;
uniform float strength;
uniform bool overlay;
uniform vec4 textureTint;
uniform float ambient;
uniform vec3 lightDirection;
uniform vec3 lightColor;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

void main() {
  vec4 tex = hasBaseMap ? texture2D(baseMap, vUv) : vec4(1.0);
  // Material_01 remaps the texture from 1 - strength to 1 and multiplies the tint by it.
  vec3 albedo = overlay ? mix(tint, textureTint.rgb * tex.rgb, tex.a * textureTint.a) : tint * mix(vec3(1.0), tex.rgb, strength);
  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  float ndl = max(dot(N, normalize(lightDirection)), 0.0);
  gl_FragColor = vec4(albedo * lightColor * (ambient + (1.0 - ambient) * ndl), 1.0);
  #include <colorspace_fragment>
}
`;

interface MaterialFile {
  shader: string;
  textures: Map<string, { guid?: string; st: [number, number, number, number] }>;
  floats: Map<string, number>;
  colors: Map<string, YamlMap>;
  keywords: Set<string>;
}

async function readMaterial(guid: string): Promise<MaterialFile | null> {
  const path = pathOfGuid(guid);
  if (!path || !path.endsWith(".mat")) return null;
  const mat = parseUnityYaml(await fetchText(path), "Material");
  const props = asMap(mat.m_SavedProperties);
  const textures = new Map<string, { guid?: string; st: [number, number, number, number] }>();
  for (const [name, value] of namedEntries(props.m_TexEnvs)) {
    const t = asMap(value);
    const scale = asMap(t.m_Scale);
    const offset = asMap(t.m_Offset);
    textures.set(name, {
      guid: asRef(t.m_Texture)?.guid,
      st: [num(scale.x, 1), num(scale.y, 1), num(offset.x, 0), num(offset.y, 0)],
    });
  }
  const floats = new Map<string, number>();
  for (const [name, value] of namedEntries(props.m_Floats)) floats.set(name, num(value, 0));
  const colors = new Map<string, YamlMap>();
  for (const [name, value] of namedEntries(props.m_Colors)) colors.set(name, asMap(value));
  const keywords = new Set<string>([
    ...asList(mat.m_ValidKeywords).map(String),
    ...String(typeof mat.m_ShaderKeywords === "string" ? mat.m_ShaderKeywords : "")
      .split(/\s+/)
      .filter(Boolean),
  ]);
  return { shader: asRef(mat.m_Shader)?.guid ?? "", textures, floats, colors, keywords };
}

function color(file: MaterialFile, name: string, fallback: [number, number, number]): THREE.Color {
  return srgb(file.colors.get(name), fallback);
}

function alphaOf(file: MaterialFile, name: string): number {
  return num(file.colors.get(name)?.a, 1);
}

function sideOf(cull: number): THREE.Side {
  return cull === 0 ? THREE.DoubleSide : cull === 1 ? THREE.BackSide : THREE.FrontSide;
}

async function surfaceMaterial(file: MaterialFile, shared: SharedUniforms): Promise<THREE.Material> {
  const f = (name: string, fallback: number) => file.floats.get(name) ?? fallback;
  const base = file.textures.get("_BaseMap");
  const [baseMap, celStep, celCurve, emissionMap] = await Promise.all([
    loadTexture(base?.guid),
    loadTexture(file.textures.get("_CelStepTexture")?.guid, { ramp: true }),
    loadTexture(file.textures.get("_CelCurveTexture")?.guid, { ramp: true }),
    loadTexture(file.textures.get("_EmissionMap")?.guid),
  ]);
  const k = (name: string) => file.keywords.has(name);
  const celMode = k("_CELPRIMARYMODE_SINGLE") ? 1 : k("_CELPRIMARYMODE_STEPS") ? 2 : k("_CELPRIMARYMODE_CURVE") ? 3 : 0;
  const transparent = f("_DstBlend", 0) !== 0;
  const rim = color(file, "_FlatRimColor", [0.85, 0.85, 0.85]);
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader: surfaceFragment,
    side: sideOf(f("_Cull", 2)),
    transparent,
    depthWrite: f("_ZWrite", 1) !== 0,
    uniforms: {
      baseMap: { value: baseMap },
      hasBaseMap: { value: baseMap !== null },
      baseMapST: { value: new THREE.Vector4(...(base?.st ?? [1, 1, 0, 0])) },
      baseColor: { value: color(file, "_BaseColor", [1, 1, 1]) },
      baseAlpha: { value: alphaOf(file, "_BaseColor") },
      fadeOut: { value: f("_FadeOut", 1) },
      textureImpact: { value: f("_TextureImpact", 1) },
      celMode: { value: celMode },
      colorDim: { value: color(file, "_ColorDim", [0.85, 0.85, 0.85]) },
      colorDimSteps: { value: color(file, "_ColorDimSteps", [0.85, 0.85, 0.85]) },
      colorDimCurve: { value: color(file, "_ColorDimCurve", [0.85, 0.85, 0.85]) },
      selfShadingSize: { value: f("_SelfShadingSize", 0.5) },
      shadowEdgeSize: { value: f("_ShadowEdgeSize", 0.05) },
      flatness: { value: f("_Flatness", 1) },
      celStep: { value: celStep },
      hasCelStep: { value: celStep !== null },
      celCurve: { value: celCurve },
      hasCelCurve: { value: celCurve !== null },
      celExtra: { value: k("DR_CEL_EXTRA_ON") },
      colorDimExtra: { value: color(file, "_ColorDimExtra", [0.85, 0.85, 0.85]) },
      selfShadingSizeExtra: { value: f("_SelfShadingSizeExtra", 0.6) },
      shadowEdgeSizeExtra: { value: f("_ShadowEdgeSizeExtra", 0.05) },
      specular: { value: k("DR_SPECULAR_ON") },
      specularColor: { value: color(file, "_FlatSpecularColor", [0.85, 0.85, 0.85]) },
      specularSize: { value: f("_FlatSpecularSize", 0.1) },
      specularEdgeSmoothness: { value: f("_FlatSpecularEdgeSmoothness", 0) },
      rim: { value: k("DR_RIM_ON") },
      rimColor: { value: new THREE.Vector4(rim.r, rim.g, rim.b, alphaOf(file, "_FlatRimColor")) },
      rimLightAlign: { value: f("_FlatRimLightAlign", 0) },
      rimSize: { value: f("_FlatRimSize", 0.5) },
      rimEdgeSmoothness: { value: f("_FlatRimEdgeSmoothness", 0.5) },
      lightContribution: { value: f("_LightContribution", 0) },
      emission: { value: k("_EMISSION") },
      emissionMap: { value: emissionMap },
      hasEmissionMap: { value: emissionMap !== null },
      emissionColor: { value: color(file, "_EmissionColor", [1, 1, 1]) },
      alphaClip: { value: k("_ALPHATEST_ON") },
      cutoff: { value: f("_Cutoff", 0.5) },
      transparentSurface: { value: transparent },
      lightDirection: light.direction,
      lightColor: light.color,
    },
  });
}

async function legacyMaterial(file: MaterialFile): Promise<THREE.Material> {
  const base = file.textures.get("Texture2D_A163A804");
  const baseMap = await loadTexture(base?.guid);
  const tiling = file.colors.get("Vector2_E472CA9E");
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader: legacyFragment,
    side: sideOf(file.floats.get("_Cull") ?? 2),
    uniforms: {
      baseMap: { value: baseMap },
      hasBaseMap: { value: baseMap !== null },
      baseMapST: { value: new THREE.Vector4(num(tiling?.r, 1), num(tiling?.g, 1), 0, 0) },
      tint: { value: color(file, "Color_5EA3F93E", [1, 1, 1]) },
      strength: { value: file.floats.get("Vector1_5E129810") ?? 1 },
      overlay: { value: file.shader === SHADER_LEGACY_OVERLAY },
      textureTint: { value: new THREE.Vector4(...color(file, "Color_B25B81DA", [1, 1, 1]).toArray(), alphaOf(file, "Color_B25B81DA")) },
      ambient: { value: LEGACY_AMBIENT },
      lightDirection: light.direction,
      lightColor: light.color,
    },
  });
}

async function grassMaterial(file: MaterialFile, shared: SharedUniforms, vertexColors: boolean): Promise<THREE.Material> {
  const f = (name: string, fallback: number) => file.floats.get(name) ?? fallback;
  const base = file.textures.get("_BaseMap");
  const baseMap = await loadTexture(base?.guid);
  const hue = color(file, "_HueVariation", [1, 0.63, 0]);
  const wind = asMap(file.colors.get("_WindDirection"));
  return new THREE.ShaderMaterial({
    vertexShader: grassVertex,
    fragmentShader: grassFragment,
    vertexColors,
    side: sideOf(f("_Cull", 0)),
    uniforms: {
      baseMap: { value: baseMap },
      hasBaseMap: { value: baseMap !== null },
      baseMapST: { value: new THREE.Vector4(...(base?.st ?? [1, 1, 0, 0])) },
      baseColor: { value: color(file, "_BaseColor", [0.49, 0.89, 0.12]) },
      baseAlpha: { value: alphaOf(file, "_BaseColor") },
      cutoff: { value: f("_Cutoff", 0.5) },
      hueVariation: { value: new THREE.Vector4(hue.r, hue.g, hue.b, alphaOf(file, "_HueVariation")) },
      occlusionStrength: { value: f("_OcclusionStrength", 0.25) },
      vertexDarkening: { value: f("_VertexDarkening", 0.1) },
      translucencyDirect: { value: f("_TranslucencyDirect", 1) },
      ambient: { value: GRASS_AMBIENT },
      windStrength: { value: f("_WindAmbientStrength", 0.2) },
      windSpeed: { value: f("_WindSpeed", 3) },
      // A Vector property, which Unity keeps among the colours.
      windDirection: { value: new THREE.Vector3(num(wind.r, 1), num(wind.g, 0), num(wind.b, 0)) },
      windVertexRand: { value: f("_WindVertexRand", 0.6) },
      windObjectRand: { value: f("_WindObjectRand", 0.5) },
      windSwinging: { value: f("_WindSwinging", 0.15) },
      time: shared.time,
      gameFromWorld: shared.gameFromWorld,
      worldFromGame: shared.worldFromGame,
      lightDirection: light.direction,
      lightColor: light.color,
    },
  });
}

/**
 * A deployable's materials, made once per material and per deployable (they share its uniforms): the stand-ins'
 * ports, the character cel shader for Svim, and the base colour unlit for the rest (the chests' black insides).
 */
export class DeployableMaterials {
  readonly shared: SharedUniforms = {
    time: { value: 0 },
    gameFromWorld: { value: new THREE.Matrix4() },
    worldFromGame: { value: new THREE.Matrix4() },
  };
  private readonly made = new Map<string, Promise<THREE.Material>>();
  private static readonly hidden = new THREE.MeshBasicMaterial({ visible: false });

  get(guid: string, vertexColors: boolean): Promise<THREE.Material> {
    if (!guid) return Promise.resolve(DeployableMaterials.hidden);
    const key = `${guid}:${vertexColors}`;
    let p = this.made.get(key);
    if (!p) {
      p = this.make(guid, vertexColors);
      this.made.set(key, p);
    }
    return p;
  }

  private async make(guid: string, vertexColors: boolean): Promise<THREE.Material> {
    const file = await readMaterial(guid);
    if (!file) return new THREE.MeshBasicMaterial({ color: 0x888888 });
    if (file.shader === SHADER_SURFACE) return surfaceMaterial(file, this.shared);
    if (file.shader === SHADER_GRASS) return grassMaterial(file, this.shared, vertexColors);
    if (file.shader === SHADER_LEGACY || file.shader === SHADER_LEGACY_OVERLAY) return legacyMaterial(file);
    if ([SHADER_CEL, SHADER_CEL_DOUBLE, SHADER_URP_LIT].includes(file.shader)) return createMaterial(await loadMaterialDef(guid));
    const c = file.colors.get("_BaseColor") ?? file.colors.get("_Color") ?? file.colors.get("Color_e630a502463e4889abd7c43f48959a85");
    return new THREE.MeshBasicMaterial({ color: srgb(c, [0, 0, 0]) });
  }
}
