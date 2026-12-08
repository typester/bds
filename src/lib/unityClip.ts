import * as THREE from "three";
import { asList, asMap, parseUnityYaml, type YamlValue } from "./unityYaml";

// A Unity AnimationClip (.anim, YAML) that moves the object its animator sits on: its position and Euler curves, as
// the boats' rocking clips have them. Each curve is Hermite between keys, as Unity evaluates an unweighted
// AnimationCurve; the clip is sampled into three.js tracks in three's axes (X mirrored, as Unity's import mirrors it).

export interface CurveKey {
  time: number;
  value: number[];
  inSlope: number[];
  outSlope: number[];
}

export interface UnityClip {
  duration: number;
  position: CurveKey[] | null;
  euler: CurveKey[] | null;
}

function vector(v: YamlValue | undefined): number[] {
  const m = asMap(v);
  return ["x", "y", "z"].map((k) => Number(m[k]));
}

function keysOf(list: YamlValue | undefined): CurveKey[] | null {
  const own = asList(list)
    .map(asMap)
    .find((c) => (typeof c.path === "string" ? c.path : "") === "");
  const curve = asMap(own?.curve);
  // m_RotationOrder 4 is Unity's default, Z then X then Y.
  if (own && curve.m_RotationOrder !== undefined && curve.m_RotationOrder !== "4") {
    throw new Error(`An Euler curve in rotation order ${String(curve.m_RotationOrder)}`);
  }
  const keys = asList(curve.m_Curve)
    .map(asMap)
    .map((k) => ({ time: Number(k.time), value: vector(k.value), inSlope: vector(k.inSlope), outSlope: vector(k.outSlope) }));
  return keys.length ? keys : null;
}

export function parseClip(text: string): UnityClip {
  const clip = parseUnityYaml(text, "AnimationClip");
  const position = keysOf(clip.m_PositionCurves);
  const euler = keysOf(clip.m_EulerCurves);
  const stop = Number(asMap(clip.m_AnimationClipSettings).m_StopTime);
  const last = Math.max(position?.at(-1)?.time ?? 0, euler?.at(-1)?.time ?? 0);
  return { duration: Number.isFinite(stop) && stop > 0 ? stop : last, position, euler };
}

/** One component of a curve at a time, Hermite between the keys around it, held past the ends. */
export function evaluate(keys: CurveKey[], t: number, axis: number): number {
  if (t <= keys[0].time) return keys[0].value[axis];
  for (let i = 0; i < keys.length - 1; i++) {
    const a = keys[i];
    const b = keys[i + 1];
    if (t > b.time) continue;
    const dt = b.time - a.time;
    if (dt <= 0 || t === b.time) return b.value[axis];
    const m0 = a.outSlope[axis] * dt;
    const m1 = b.inSlope[axis] * dt;
    // An infinite tangent is a constant step.
    if (!Number.isFinite(m0) || !Number.isFinite(m1)) return a.value[axis];
    const s = (t - a.time) / dt;
    const s2 = s * s;
    const s3 = s2 * s;
    return (2 * s3 - 3 * s2 + 1) * a.value[axis] + (s3 - 2 * s2 + s) * m0 + (-2 * s3 + 3 * s2) * b.value[axis] + (s3 - s2) * m1;
  }
  return keys[keys.length - 1].value[axis];
}

const euler = new THREE.Euler();
const quaternion = new THREE.Quaternion();

/** The clip as three.js tracks on the object the mixer drives (".position", ".quaternion"), sampled at `fps`. */
export function toAnimationClip(clip: UnityClip, name: string, fps = 30): THREE.AnimationClip {
  const frames = Math.max(1, Math.round(clip.duration * fps));
  const times: number[] = [];
  for (let i = 0; i <= frames; i++) times.push((i / frames) * clip.duration);
  const tracks: THREE.KeyframeTrack[] = [];
  if (clip.position) {
    const keys = clip.position;
    const values = times.flatMap((t) => [-evaluate(keys, t, 0), evaluate(keys, t, 1), evaluate(keys, t, 2)]);
    tracks.push(new THREE.VectorKeyframeTrack(".position", times, values));
  }
  if (clip.euler) {
    const keys = clip.euler;
    const values = times.flatMap((t) => {
      // Quaternion.Euler(x, y, z) turns by z, then x, then y: three's "YXZ" order.
      euler.set(
        THREE.MathUtils.degToRad(evaluate(keys, t, 0)),
        THREE.MathUtils.degToRad(evaluate(keys, t, 1)),
        THREE.MathUtils.degToRad(evaluate(keys, t, 2)),
        "YXZ",
      );
      quaternion.setFromEuler(euler);
      return [quaternion.x, -quaternion.y, -quaternion.z, quaternion.w];
    });
    tracks.push(new THREE.QuaternionKeyframeTrack(".quaternion", times, values));
  }
  return new THREE.AnimationClip(name, clip.duration, tracks);
}
