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
  /** The take's frames Unity's import makes the clip of, first and last (a mount's clips carry them). */
  frames?: [number, number];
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

export type DeployableKind = "boat" | "cart" | "cache" | "stand";

/** What a renderer draws: one material GUID per sub-mesh ("" leaves one undrawn), and each sub-mesh's index count. */
export interface DeployableDraw {
  materials: string[];
  counts: number[];
}

/** A part of a boat's, a cart's or a cache's prefab, as scripts/deployables.ts reads it; places are Unity's. */
export interface DeployableNode {
  name: string;
  parent: number;
  p: [number, number, number];
  r: [number, number, number, number];
  s: [number, number, number];
  /** The root of an FBX's instance; the model's own nodes below it come from the file. */
  fbx?: string;
  /** That FBX's import Scale Factor, when it is not 1. */
  importScale?: number;
  /** What that FBX's instance draws, by mesh name. */
  draws?: Record<string, DeployableDraw>;
  /** A mesh of the prefab's own: its file (an FBX or a Unity mesh asset) and its name there. */
  mesh?: { file: string; name: string; importScale?: number; center?: [number, number, number] };
  draw?: DeployableDraw;
}

export interface DeployablePrefab {
  nodes: DeployableNode[];
  rocking?: { node: number; idle: string; sail: string };
  seat?: number;
  npcs: { node: number; clip: ClipRef }[];
  vanes: number[];
  sails?: {
    bones: { node: number; bone: string; amplitude: number; timeOffset: number }[];
    displacementMin: [number, number];
    displacementMax: [number, number];
    frequency: [number, number];
    cascades: number;
    falloff: number;
  };
  /** CartAnimator's and WagonAnimator's settings: node indices and numbers. */
  cart?: Record<string, number>;
  wagon?: Record<string, number>;
}

/** A boat, a cart, a cache or a stand a collectible stands for, with its prefab. */
export interface DeployableDef {
  id: number;
  kind: DeployableKind;
  prefabName: string;
  prefab: DeployablePrefab;
  seat?: { idle: ClipRef; moving: ClipRef; movingSpeed: number };
  /** On the ground, in the game's metres a second. */
  speed: number;
}

interface IndexLook {
  collectible: number;
  kind: DeployableKind;
  prefab: string;
  seat?: { idle: ClipRef; moving: ClipRef; movingSpeed: number };
  speed: number;
}

interface Index {
  ref: string;
  base: {
    rig: string;
    idle: string;
    walk: string;
    run: string;
    fastRun: string;
    mountedIdle: string;
    mountedRun: string;
    emblemFont: string;
  };
  dirs: string[];
  addresses: Record<string, string>;
  files: Record<string, string>;
  /** The textures the game does not repeat: Unity's wrap mode across and up (1 clamp, 2 mirror). */
  wraps?: Record<string, [number, number]>;
  numbers: Record<string, number[]>;
  /** The empire colours' and the icons' (shapes included) ids in their short-link order. */
  emblemNumbers: { colors: number[]; icons: number[] };
  mounts: MountDef[];
  deployables: { prefabs: Record<string, DeployablePrefab>; looks: IndexLook[] };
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

/** A texture's wrap mode in the game, across and up (0 repeat, 1 clamp, 2 mirror). */
export function wrapOfGuid(guid: string): [number, number] {
  return index.wraps?.[guid] ?? [0, 0];
}

export const RIG_PATH = unpack(index.base.rig);
export const MOTION_PATHS = {
  idle: unpack(index.base.idle),
  walk: unpack(index.base.walk),
  run: unpack(index.base.run),
  fastRun: unpack(index.base.fastRun),
};
export const MOUNTED_PATHS = { idle: unpack(index.base.mountedIdle), run: unpack(index.base.mountedRun) };
/** The TextMeshPro font asset whose SDF atlas holds the empires' icons and shapes. */
export const EMBLEM_FONT_PATH = unpack(index.base.emblemFont);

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

const unpackClip = (c: ClipRef): ClipRef => ({ ...c, file: unpack(c.file) });

const deployablePrefabs = new Map<string, DeployablePrefab>(
  Object.entries(index.deployables.prefabs).map(([name, p]) => [
    name,
    {
      ...p,
      nodes: p.nodes.map((n) => ({
        ...n,
        ...(n.fbx ? { fbx: unpack(n.fbx) } : {}),
        ...(n.mesh ? { mesh: { ...n.mesh, file: unpack(n.mesh.file) } } : {}),
      })),
      ...(p.rocking ? { rocking: { ...p.rocking, idle: unpack(p.rocking.idle), sail: unpack(p.rocking.sail) } } : {}),
      npcs: p.npcs.map((c) => ({ ...c, clip: unpackClip(c.clip) })),
    },
  ]),
);

const deployables = new Map<number, DeployableDef>(
  index.deployables.looks.map((l) => [
    l.collectible,
    {
      id: l.collectible,
      kind: l.kind,
      prefabName: l.prefab,
      prefab: deployablePrefabs.get(l.prefab)!,
      ...(l.seat ? { seat: { idle: unpackClip(l.seat.idle), moving: unpackClip(l.seat.moving), movingSpeed: l.seat.movingSpeed } } : {}),
      speed: l.speed,
    },
  ]),
);

/** The boat, cart, cache or stand a collectible (a deployable or its appearance) stands for, if this page knows it. */
export function deployableOf(collectibleId: number): DeployableDef | null {
  return deployables.get(collectibleId) ?? null;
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

/** The empire colours' or the icons' (shapes included) ids in their short-link order. */
export function emblemLinkNumbers(list: "colors" | "icons"): number[] {
  return index.emblemNumbers?.[list] ?? [];
}
