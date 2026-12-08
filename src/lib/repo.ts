import rawIndex from "@/generated/index.json";
import { cachedFetch } from "./assetCache";

export interface MountSpring {
  roots: string[];
  updateRate: number;
  updateMode: number;
  damping: number;
  elasticity: number;
  stiffness: number;
  inert: number;
  friction: number;
  radius: number;
  endLength: number;
  blendWeight: number;
  endOffset: number[];
  gravity: number[];
  force: number[];
}

/** A clip of an FBX, by the local file ID Unity gave it (src/lib/unityId.ts). */
export interface ClipRef {
  file: string;
  id: string;
}

/** An animal a character can ride, as scripts/mounts.ts reads it from the game's prefabs. */
export interface MountDef {
  id: number;
  fbx: string;
  /** The model's place and size in its prefab, in the game's metres. */
  position: [number, number, number];
  scale: number;
  /** Mesh name → material GUIDs, one per sub-mesh. */
  materials: Record<string, string[]>;
  seat: string;
  idle: ClipRef;
  run: ClipRef;
  springBones: MountSpring[];
}

interface Index {
  ref: string;
  base: { rig: string; idle: string; walk: string; run: string; fastRun: string; mountedIdle: string; mountedRun: string };
  dirs: string[];
  addresses: Record<string, string>;
  files: Record<string, string>;
  numbers: Record<string, number[]>;
  mounts: MountDef[];
}

const index = rawIndex as unknown as Index;

export const REPO_REF = index.ref;
const RAW = `https://raw.githubusercontent.com/clockworklabs/BitCraftPublic/${index.ref}/Assets/`;

function unpack(packed: string): string {
  const slash = packed.indexOf("/");
  return `${index.dirs[Number(packed.slice(0, slash))]}/${packed.slice(slash + 1)}`;
}

export function rawUrl(path: string): string {
  return RAW + path.split("/").map(encodeURIComponent).join("/");
}

export function pathOfAddress(address: string): string | null {
  const packed = index.addresses[address];
  return packed ? unpack(packed) : null;
}

export function pathOfGuid(guid: string): string | null {
  const packed = index.files[guid];
  return packed ? unpack(packed) : null;
}

export const RIG_PATH = unpack(index.base.rig);
export const MOTION_PATHS = {
  idle: unpack(index.base.idle),
  walk: unpack(index.base.walk),
  run: unpack(index.base.run),
  fastRun: unpack(index.base.fastRun),
};
export const MOUNTED_PATHS = { idle: unpack(index.base.mountedIdle), run: unpack(index.base.mountedRun) };

const mounts = new Map<number, MountDef>(
  index.mounts.map((m) => [
    m.id,
    { ...m, fbx: unpack(m.fbx), idle: { ...m.idle, file: unpack(m.idle.file) }, run: { ...m.run, file: unpack(m.run.file) } },
  ]),
);

/** The animal a collectible (a deployable or its appearance) seats the character on, if it is one this page knows. */
export function mountOf(collectibleId: number): MountDef | null {
  return mounts.get(collectibleId) ?? null;
}

const texts = new Map<string, Promise<string>>();

export function fetchText(path: string): Promise<string> {
  let p = texts.get(path);
  if (!p) {
    p = cachedFetch(rawUrl(path)).then((r) => {
      if (!r.ok) throw new Error(`${r.status} for ${path}`);
      return r.text();
    });
    p.catch(() => texts.delete(path));
    texts.set(path, p);
  }
  return p;
}

export function iconUrl(iconAssetName: string): string | null {
  const path = pathOfAddress(`Sprites/${iconAssetName}`);
  return path ? rawUrl(path) : null;
}

/** The collectible ids of a type in their short-link order (see scripts/numbering.ts). */
export function linkNumbers(type: number): number[] {
  return index.numbers[String(type)] ?? [];
}
