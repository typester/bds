import * as THREE from "three";

// A port of the game's "Character Cel Shader" (Shader Graph, URP Unlit target): the colour is overlaid on the
// texture, lit by one stepped ramp plus a flat ambient, with a rim from a fixed direction, an optional
// Blinn highlight for hair, and an emission mask that replaces the lit colour.

export interface CelParams {
  mainTex: THREE.Texture | null;
  emissionMask: THREE.Texture | null;
  specMask: THREE.Texture | null;
  color: THREE.Color;
  emission: THREE.Color;
  texStrength: number;
  splitChannel: boolean;
  rampOffset: number;
  rampSmoothness: number;
  ambient: number;
  rimPower: number;
  rimBrightness: number;
  rimSmooth: boolean;
  shiny: boolean;
  invertSpecMask: boolean;
  specMaskIntensity: number;
  specEdge: number;
  specStrength: number;
  smoothness: number;
  doubleSided: boolean;
  /** The flag shader's emblem settings (the capes'): the emblem's size and the icon outline's thresholds. */
  emblem?: { scale: number; outlineStart: number; outlineEnd: number };
}

export const light = {
  direction: { value: new THREE.Vector3(-0.35, 0.6, 0.72).normalize() },
  color: { value: new THREE.Color(1, 1, 1) },
};

const vertexShader = /* glsl */ `
#include <common>
#include <skinning_pars_vertex>
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;
void main() {
  vUv = uv;
  vec3 objectNormal = vec3(normal);
  #include <skinbase_vertex>
  #include <skinnormal_vertex>
  vec3 transformed = vec3(position);
  #include <skinning_vertex>
  vec4 worldPos = modelMatrix * vec4(transformed, 1.0);
  vWorldPos = worldPos.xyz;
  vWorldNormal = normalize(mat3(modelMatrix) * objectNormal);
  gl_Position = projectionMatrix * viewMatrix * worldPos;
}
`;

const fragmentShader = /* glsl */ `
uniform sampler2D mainTex;
uniform bool hasMainTex;
uniform sampler2D emissionMask;
uniform bool hasEmissionMask;
uniform sampler2D specMask;
uniform bool hasSpecMask;
uniform vec3 color;
uniform vec3 emission;
uniform float texStrength;
uniform bool splitChannel;
uniform float rampOffset;
uniform float rampSmoothness;
uniform float ambient;
uniform float rimPower;
uniform float rimBrightness;
uniform bool rimSmooth;
uniform bool shiny;
uniform bool invertSpecMask;
uniform float specMaskIntensity;
uniform float specEdge;
uniform float specStrength;
uniform float smoothness;
uniform vec3 lightDirection;
uniform vec3 lightColor;
uniform bool hasEmblem;
uniform vec3 emblemCloth;
uniform vec3 emblemShapeColor;
uniform vec3 emblemIconColor;
uniform sampler2D emblemShape;
uniform sampler2D emblemIcon;
uniform float emblemScale;
uniform float outlineStart;
uniform float outlineEnd;
varying vec2 vUv;
varying vec3 vWorldNormal;
varying vec3 vWorldPos;

// The flag shader's OverlayEmblem (EmpireEmblem.hlsl): the shape over the cloth, the icon at half size over both,
// outlined in the shape's colour. The game's graph reads a second UV set that the capes' meshes do not have; the
// emblem it draws sits where their only set puts it.
vec3 overlayEmblem() {
  vec2 shapeUv = (vUv - 0.5) / emblemScale + 0.5;
  vec2 iconUv = (vUv - 0.5) / (emblemScale * 0.5) + 0.5;
  float shapeA = texture2D(emblemShape, shapeUv).r;
  float iconA = texture2D(emblemIcon, iconUv).r;
  vec3 c = shapeA > 0.5 ? emblemShapeColor : emblemCloth;
  if (iconA > outlineEnd) c = emblemIconColor;
  else if (iconA > outlineStart) c = emblemShapeColor;
  return c;
}

void main() {
  vec4 t = hasMainTex ? texture2D(mainTex, vUv) : vec4(1.0);
  if (t.a < 0.001) discard;
  vec3 tex = splitChannel ? vec3(t.r) : t.rgb;

  vec3 base = hasEmblem ? overlayEmblem() : color;
  vec3 below = step(base, vec3(0.5));
  vec3 overlay = 2.0 * base * tex * below + (1.0 - below) * (1.0 - 2.0 * (1.0 - base) * (1.0 - tex));
  vec3 albedo = mix(base, overlay, texStrength);

  vec3 N = normalize(vWorldNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 V = normalize(cameraPosition - vWorldPos);
  vec3 L = normalize(lightDirection);

  float ndl = dot(N, L) * 0.5 + 0.5;
  float ramp = rampSmoothness > 0.0 ? smoothstep(rampOffset, rampOffset + rampSmoothness, ndl) : step(rampOffset, ndl);
  vec3 lighting = lightColor * ramp + ambient;

  float fresnel = dot(N, vec3(0.5, 0.5, 0.0)) * pow(1.0 - clamp(dot(N, V), 0.0, 1.0), rimPower);
  vec3 rim = clamp(albedo * (rimSmooth ? fresnel : step(0.1, fresnel)) * rimBrightness, 0.0, 1.0);

  vec3 lit = albedo + albedo * lighting + rim * lighting;

  if (shiny) {
    vec3 H = normalize(L + V);
    float blinn = pow(clamp(dot(N, H), 0.0, 1.0), exp2(10.0 * smoothness + 1.0));
    float m = hasSpecMask ? texture2D(specMask, vUv).r : 0.0;
    if (invertSpecMask) m = 1.0 - m;
    lit += color * smoothstep(0.0, max(specEdge, 1e-4), blinn - pow(m, specMaskIntensity)) * specStrength;
  }

  float em = hasEmissionMask ? texture2D(emissionMask, vUv).r : 0.0;
  gl_FragColor = vec4(mix(lit, em * emission, em), 1.0);
  #include <colorspace_fragment>
}
`;

export function createCelMaterial(p: CelParams): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    vertexShader,
    fragmentShader,
    side: p.doubleSided ? THREE.DoubleSide : THREE.FrontSide,
    uniforms: {
      mainTex: { value: p.mainTex },
      hasMainTex: { value: p.mainTex !== null },
      emissionMask: { value: p.emissionMask },
      hasEmissionMask: { value: p.emissionMask !== null },
      specMask: { value: p.specMask },
      hasSpecMask: { value: p.specMask !== null },
      color: { value: p.color.clone() },
      emission: { value: p.emission.clone() },
      texStrength: { value: p.texStrength },
      splitChannel: { value: p.splitChannel },
      rampOffset: { value: p.rampOffset },
      rampSmoothness: { value: p.rampSmoothness },
      ambient: { value: p.ambient },
      rimPower: { value: p.rimPower },
      rimBrightness: { value: p.rimBrightness },
      rimSmooth: { value: p.rimSmooth },
      shiny: { value: p.shiny },
      invertSpecMask: { value: p.invertSpecMask },
      specMaskIntensity: { value: p.specMaskIntensity },
      specEdge: { value: p.specEdge },
      specStrength: { value: p.specStrength },
      smoothness: { value: p.smoothness },
      lightDirection: light.direction,
      lightColor: light.color,
      hasEmblem: { value: false },
      emblemCloth: { value: new THREE.Color() },
      emblemShapeColor: { value: new THREE.Color() },
      emblemIconColor: { value: new THREE.Color() },
      emblemShape: { value: null },
      emblemIcon: { value: null },
      emblemScale: { value: p.emblem?.scale ?? 1 },
      outlineStart: { value: p.emblem?.outlineStart ?? 0.2 },
      outlineEnd: { value: p.emblem?.outlineEnd ?? 0.5 },
    },
    userData: { flag: p.emblem !== undefined },
  });
}

/** Paints an emblem on a flag material (a cape's), or takes it off; other materials are left alone. */
export function setMaterialEmblem(
  material: THREE.Material,
  paint: { cloth: THREE.Color; shapeColor: THREE.Color; iconColor: THREE.Color; shape: THREE.Texture; icon: THREE.Texture } | null,
) {
  if (!material.userData.flag) return;
  const u = (material as THREE.ShaderMaterial).uniforms;
  u.hasEmblem.value = paint !== null;
  if (!paint) return;
  u.emblemCloth.value.copy(paint.cloth);
  u.emblemShapeColor.value.copy(paint.shapeColor);
  u.emblemIconColor.value.copy(paint.iconColor);
  u.emblemShape.value = paint.shape;
  u.emblemIcon.value = paint.icon;
}
