import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { cachedFetch } from "@/lib/assetCache";
import { rawUrl } from "@/lib/repo";

// The FBX files name their authoring textures, which are not where the loader would look; the page textures every
// part from its Unity material instead, so those requests are answered with a blank pixel.
const BLANK_PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const fbxManager = new THREE.LoadingManager();
fbxManager.setURLModifier((url) => (/\.fbx$/i.test(url) || /^(data|blob):/.test(url) ? url : BLANK_PIXEL));
const fbxLoader = new FBXLoader(fbxManager);
const fbxCache = new Map<string, Promise<THREE.Group>>();

/**
 * A model of the game's repository, parsed once; userData.unitScale is its UnitScaleFactor (centimetres per unit),
 * userData.axisTurn the turn that brings its axes to Unity's (see axisTurnOf), and userData.frameRate its frames a
 * second (see frameRateOf).
 */
export function loadFbx(path: string): Promise<THREE.Group> {
  let p = fbxCache.get(path);
  if (!p) {
    const url = rawUrl(path);
    p = cachedFetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`${r.status} for ${path}`);
      const buffer = await r.arrayBuffer();
      const group = fbxLoader.parse(buffer, url.slice(0, url.lastIndexOf("/") + 1));
      group.userData.unitScale = unitScaleOf(buffer);
      group.userData.axisTurn = axisTurnOf(buffer);
      group.userData.frameRate = frameRateOf(buffer);
      return group;
    });
    p.catch(() => fbxCache.delete(path));
    fbxCache.set(path, p);
  }
  return p;
}

/**
 * A binary FBX's GlobalSettings property: a record of the string with that name, three more strings (its type names
 * and flags) and the value, a double (D) or an integer (I).
 */
function globalSetting(buffer: ArrayBuffer, property: string): number | null {
  const bytes = new Uint8Array(buffer);
  const name = new TextEncoder().encode(property);
  const view = new DataView(buffer);
  outer: for (let i = 0; i + name.length < bytes.length; i++) {
    // The name is a string record: "S", its length, then the name itself.
    if (bytes[i] !== 0x53 || view.getUint32(i + 1, true) !== name.length) continue;
    for (let k = 0; k < name.length; k++) if (bytes[i + 5 + k] !== name[k]) continue outer;
    let p = i + 5 + name.length;
    for (let s = 0; s < 3; s++) {
      if (bytes[p] !== 0x53) return null;
      p += 5 + view.getUint32(p + 1, true);
    }
    if (bytes[p] === 0x44) return view.getFloat64(p + 1, true);
    if (bytes[p] === 0x49) return view.getInt32(p + 1, true);
    return null;
  }
  return null;
}

/** The UnitScaleFactor, which Unity applies on import (useFileScale) and FBXLoader does not. */
export function unitScaleOf(buffer: ArrayBuffer): number {
  return globalSetting(buffer, "UnitScaleFactor") ?? 1;
}

// FbxTime's EMode: frames a second for each TimeMode; 14 is the file's CustomFrameRate.
const FRAME_RATES: Record<number, number> = {
  1: 120,
  2: 100,
  3: 60,
  4: 50,
  5: 48,
  6: 30,
  7: 30,
  8: 29.97,
  9: 29.97,
  10: 25,
  11: 24,
  12: 1000,
  13: 23.976,
  15: 96,
  16: 72,
  17: 59.94,
  18: 119.88,
};

/** The frames a second a file's takes are counted in, by which Unity's import names a clip's frames; null if unknown. */
export function frameRateOf(buffer: ArrayBuffer): number | null {
  const mode = globalSetting(buffer, "TimeMode");
  if (mode === 14) return globalSetting(buffer, "CustomFrameRate");
  return mode === null ? null : (FRAME_RATES[mode] ?? null);
}

/**
 * A take as Unity's import makes a clip of it: from its first frame to its last, a key a frame (resampleCurves). A take
 * whose keys end within those frames is left whole, as the game's build stops such a clip at the take's end (KNEEL
 * STEER's frames reach 60, its keys and the built clip 45).
 */
export function clipInFrames(clip: THREE.AnimationClip, frames: [number, number] | undefined, fps: number | null): THREE.AnimationClip {
  if (!frames || !fps) return clip;
  const start = frames[0] / fps;
  const end = Math.min(frames[1] / fps, clip.duration);
  const halfFrame = 0.5 / fps;
  if (start < halfFrame && end > clip.duration - halfFrame) return clip;
  const count = Math.max(1, Math.round((end - start) * fps));
  const tracks = clip.tracks.map((track) => {
    // The track's own interpolant (slerp for rotations), which setInterpolation puts on it; the typings omit it.
    const interpolant = (track as unknown as { createInterpolant(): THREE.Interpolant }).createInterpolant();
    const size = track.getValueSize();
    const copy = track.clone();
    copy.times = new Float32Array(count + 1);
    copy.values = new Float32Array((count + 1) * size);
    for (let i = 0; i <= count; i++) {
      const t = Math.min(start + i / fps, end);
      copy.times[i] = t - start;
      copy.values.set(interpolant.evaluate(t), i * size);
    }
    return copy;
  });
  return new THREE.AnimationClip(clip.name, end - start, tracks);
}

/**
 * The turn that brings a model's axes, as its file declares them (up, front and the third axis, each with a sign), to
 * the usual Y up, Z front and X across, which is how Unity's import leaves a model below its root: FBXLoader keeps the
 * file's own axes. Files written with Z to the back and X to the left (the boats', the rafts', Svim's, the goats')
 * need half a turn about Y; it is why FBXLoader reads the goats facing backwards. Null when nothing needs turning or
 * the axes would mirror the model.
 */
export function axisTurnOf(buffer: ArrayBuffer): THREE.Quaternion | null {
  const axis = (name: string, fallback: number) => {
    const index = globalSetting(buffer, name) ?? fallback;
    const sign = globalSetting(buffer, `${name}Sign`) ?? 1;
    const v = new THREE.Vector3();
    v.setComponent(index, sign < 0 ? -1 : 1);
    return v;
  };
  const up = axis("UpAxis", 1);
  const front = axis("FrontAxis", 2);
  const across = axis("CoordAxis", 0);
  // The rows of the turn are the file's across, up and front axes.
  const m = new THREE.Matrix4().set(across.x, across.y, across.z, 0, up.x, up.y, up.z, 0, front.x, front.y, front.z, 0, 0, 0, 0, 1);
  if (m.determinant() < 0) return null;
  const q = new THREE.Quaternion().setFromRotationMatrix(m);
  return Math.abs(q.w) > 1 - 1e-9 ? null : q;
}
