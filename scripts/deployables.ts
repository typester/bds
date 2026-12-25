// The boats, carts and caches: for each look (a deployable, or an appearance of one), what its prefab draws and the
// public file each part comes from. The public prefabs name a model's parts only by Unity's local file IDs, so the
// nodes, their places and each renderer's materials come from scripts/deployables-client.json, read from the game's
// build (local/read-client.py); this joins them by name with the public prefabs, nested ones followed, which say
// which FBX each instance is of and which mesh each of the prefab's own renderers draws. References only.

import fs from "node:fs";
import path from "node:path";
import { meshFileId } from "../src/lib/unityId.ts";
import { asList, asMap, asRef, parseUnityDocuments, type UnityDocument, type YamlMap } from "../src/lib/unityYaml.ts";

export type Vec3 = [number, number, number];
export type Quat = [number, number, number, number];

export interface ClientNode {
  name: string;
  parent: number;
  p: Vec3;
  r: Quat;
  s: Vec3;
}

export interface ClientRenderer {
  node: number;
  skinned: boolean;
  mesh: string | null;
  /** Each sub-mesh's index count. */
  counts: number[];
  /** The centre of the mesh's bounds, in Unity's axes. */
  center: Vec3 | null;
  materials: (string | null)[];
}

/** What a renderer draws: one material GUID per sub-mesh ("" leaves one undrawn), and each sub-mesh's index count. */
export interface Draw {
  materials: string[];
  counts: number[];
}

export interface ClientSails {
  bones: { node: number; amplitude: number; timeOffset: number }[];
  displacementMin: [number, number];
  displacementMax: [number, number];
  frequency: [number, number];
  cascades: number;
  falloff: number;
}

export interface ClientDeployable {
  nodes: ClientNode[];
  renderers: ClientRenderer[];
  animators: { node: number; controller: string | null }[];
  seat: number | null;
  vanes: number[];
  sails?: ClientSails;
  cart?: Record<string, number>;
  wagon?: Record<string, number>;
}

export type DeployableKind = "boat" | "cart" | "cache" | "stand";

/** A clip of an FBX, by the local file ID Unity gave it. */
export interface DeployableClip {
  file: string;
  id: string;
}

export interface PartNode {
  name: string;
  parent: number;
  /** Unity's local position, rotation (x, y, z, w) and scale, in the game's metres and axes. */
  p: Vec3;
  r: Quat;
  s: Vec3;
  /** The root of an instance of this FBX: the model's own nodes below it come from the file. */
  fbx?: string;
  /** The FBX's import Scale Factor (its .meta's globalScale), when it is not 1: Unity scales the model by it. */
  importScale?: number;
  /** For an FBX's instance: the renderers it draws, by mesh name. */
  draws?: Record<string, Draw>;
  /**
   * A mesh of the prefab's own: the file it is in (an FBX, or a Unity mesh asset), its name there (and which of the
   * file's meshes of that name, when it is not the first), and the centre of its bounds as Unity imported it (moved to
   * its node's pivot).
   */
  mesh?: { file: string; name: string; nth?: number; importScale?: number; center?: Vec3 };
  /** What that mesh draws. */
  draw?: Draw;
}

export interface DeployablePrefab {
  nodes: PartNode[];
  /** The node a boat's animator rocks, and its clips (.anim) at rest and under full sail. */
  rocking?: { node: number; idle: string; sail: string };
  /** The driver's seat. */
  seat?: number;
  /** Characters of the prefab's own (Svim), each with the clip its animator starts in. */
  npcs: { node: number; clip: DeployableClip }[];
  /** Wind vanes, which the game turns to face the wind. */
  vanes: number[];
  sails?: Omit<ClientSails, "bones"> & { bones: { node: number; bone: string; amplitude: number; timeOffset: number }[] };
  /** CartAnimator's settings: node indices and numbers. */
  cart?: Record<string, number>;
  /** WagonAnimator's settings: node indices and numbers. */
  wagon?: Record<string, number>;
}

export interface DeployableLook {
  collectible: number;
  kind: DeployableKind;
  /** The prefab's file name, a key of the prefabs. */
  prefab: string;
  /** The driver's clips: at rest, and moving (sailing or pulling) at its speed; the same clip on a boat. */
  seat?: { idle: DeployableClip; moving: DeployableClip; movingSpeed: number };
  /** On the ground, in the game's metres a second (a cart's wheels turn by it). */
  speed: number;
}

interface Repo {
  clone: string;
  pathOf: Map<string, string>;
  addressOf: Map<string, string>;
}

const SO = "Assets/_Project/StaticData/ScriptableObjects";
const FBX_ROOT_GAME_OBJECT = "919132149155446097";
const FBX_ROOT_TRANSFORM = "-8679921383154817045";
export const PLAYER_CONTROLLER = "Assets/_Project/StaticAssets/Animations/Character/PlayerCharacterAnimatorController.controller";
// DeployableType: Cart 0, Mount 1 (the mounts, scripts/mounts.ts), Stall 2, Cache 3, Boat 4.
const KINDS: Partial<Record<number, DeployableKind>> = { 0: "cart", 2: "stand", 3: "cache", 4: "boat" };
// CartAnimator's and WagonAnimator's settings that are numbers; the rest name nodes.
const ANIMATOR_NUMBERS = new Set([
  "WheelRadius",
  "OccupiedPitchOffset",
  "VacantPitchOffset",
  "FrontWheelRadius",
  "BackWheelRadius",
  "OccupiedHandlePitchOffset",
  "VacantHandlePitchOffset",
  "MaxHandleOffset",
]);
// Materials of the game's build this page does not draw: the mask that keeps the sea out of a hull (the stage has
// no sea, and the public repository lacks the material).
const UNDRAWN = new Set(["WaterTransparencyMask"]);

function read(repo: Repo, p: string): string {
  return fs.readFileSync(path.join(repo.clone, p), "utf8");
}

function documents(repo: Repo, p: string): UnityDocument[] {
  return parseUnityDocuments(read(repo, p));
}

function soFiles(repo: Repo, folder: string): string[] {
  const dir = path.join(repo.clone, SO, folder);
  return fs.readdirSync(dir).filter((f) => f.endsWith(".asset")).map((f) => `${SO}/${folder}/${f}`);
}

function field(text: string, name: string): string | undefined {
  return new RegExp(`\\n  ${name}: (.*)\\n`).exec(text)?.[1].trim();
}

function refGuid(text: string, name: string): string | undefined {
  return new RegExp(`\\n  ${name}: \\{[^}]*guid: ([0-9a-f]{32})`).exec(text)?.[1];
}

// ---- The public prefabs as a tree of names ----

export interface PubNode {
  name: string;
  children: PubNode[];
  fbx?: string;
  /** The meshes of other files an FBX's instance draws in place of its own. */
  swaps?: { file: string; id: string }[];
  mesh?: { file: string; id: string };
  controller?: string;
}

interface Expanded {
  root: PubNode;
  /** Nodes by the local file IDs of their GameObject and Transform in this file. */
  byFileId: Map<string, PubNode>;
  /** The material GUIDs the file and its nested prefabs reference. */
  materials: Set<string>;
}

/**
 * A prefab's nodes by name: its own GameObjects, and each prefab instance as its root, an FBX's instance as a leaf
 * marked with the file (its own nodes are the model's), a nested prefab expanded in turn, or left a leaf when its
 * file is not checked out. Renames the instances make are applied.
 */
export function expandPrefab(repo: Repo, prefab: string, problems: string[], seen = new Set<string>()): Expanded | null {
  if (seen.has(prefab) || !fs.existsSync(path.join(repo.clone, prefab))) return null;
  const inner = new Set([...seen, prefab]);
  const text = read(repo, prefab);
  const docs = parseUnityDocuments(text);
  const byId = new Map(docs.map((d) => [d.fileId, d]));
  const byFileId = new Map<string, PubNode>();
  const materials = new Set<string>();
  for (const m of text.matchAll(/guid: ([0-9a-f]{32})/g)) if (repo.pathOf.get(m[1])?.endsWith(".mat")) materials.add(m[1]);

  for (const d of docs) {
    if (d.type === "GameObject" && !d.stripped) byFileId.set(d.fileId, { name: String(d.value.m_Name ?? ""), children: [] });
  }
  for (const d of docs) {
    if ((d.type === "Transform" || d.type === "RectTransform") && !d.stripped) {
      const go = byFileId.get(asRef(d.value.m_GameObject)?.fileID ?? "");
      if (go) byFileId.set(d.fileId, go);
    }
  }

  const instances = new Map<string, { node: PubNode; nested: Expanded | null; fbx: boolean }>();
  for (const d of docs) {
    if (d.type !== "PrefabInstance") continue;
    const source = repo.pathOf.get(asRef(d.value.m_SourcePrefab)?.guid ?? "") ?? "";
    const mods = asList(asMap(d.value.m_Modification).m_Modifications).map(asMap);
    const renamed = (target: string) => {
      const m = mods.find((x) => asRef(x.target)?.fileID === target && x.propertyPath === "m_Name");
      return typeof m?.value === "string" && m.value ? m.value : undefined;
    };
    if (/\.fbx$/i.test(source)) {
      const node: PubNode = { name: renamed(FBX_ROOT_GAME_OBJECT) ?? path.posix.basename(source).replace(/\.fbx$/i, ""), children: [], fbx: source };
      for (const m of mods) {
        const ref = m.propertyPath === "m_Mesh" ? asRef(m.objectReference) : null;
        const file = repo.pathOf.get(ref?.guid ?? "");
        if (ref && file) node.swaps = [...(node.swaps ?? []), { file, id: ref.fileID }];
      }
      instances.set(d.fileId, { node, nested: null, fbx: true });
      continue;
    }
    const nested = source.endsWith(".prefab") ? expandPrefab(repo, source, problems, inner) : null;
    if (nested) {
      for (const m of mods) {
        const target = nested.byFileId.get(asRef(m.target)?.fileID ?? "");
        if (target && m.propertyPath === "m_Name" && typeof m.value === "string" && m.value) target.name = m.value;
        if (target && m.propertyPath === "m_Mesh") {
          const ref = asRef(m.objectReference);
          const file = repo.pathOf.get(ref?.guid ?? "");
          if (ref && file) target.mesh = { file, id: ref.fileID };
        }
      }
      for (const g of nested.materials) materials.add(g);
      instances.set(d.fileId, { node: nested.root, nested, fbx: false });
    } else {
      instances.set(d.fileId, { node: { name: path.posix.basename(source, ".prefab"), children: [] }, nested: null, fbx: false });
    }
  }

  const resolve = (fileId: string | undefined): PubNode | null => {
    if (!fileId) return null;
    const own = byFileId.get(fileId);
    if (own) return own;
    const d = byId.get(fileId);
    const source = asRef(d?.value.m_CorrespondingSourceObject)?.fileID;
    const instance = instances.get(asRef(d?.value.m_PrefabInstance)?.fileID ?? "");
    if (!d || !source || !instance) return null;
    if (instance.fbx) {
      if (source === FBX_ROOT_TRANSFORM || source === FBX_ROOT_GAME_OBJECT) return instance.node;
      problems.push(`${prefab}: something hangs under a node of ${instance.node.fbx} that only Unity's file IDs name`);
      return null;
    }
    return instance.nested?.byFileId.get(source) ?? null;
  };

  const roots: PubNode[] = [];
  for (const d of docs) {
    if ((d.type !== "Transform" && d.type !== "RectTransform") || d.stripped) continue;
    const node = byFileId.get(d.fileId);
    if (!node) continue;
    const father = asRef(d.value.m_Father)?.fileID;
    if (!father) roots.push(node);
    else resolve(father)?.children.push(node);
  }
  for (const [id, instance] of instances) {
    const parent = asRef(asMap(asMap(byId.get(id)?.value).m_Modification).m_TransformParent)?.fileID;
    if (!parent) roots.push(instance.node);
    else resolve(parent)?.children.push(instance.node);
  }
  for (const d of docs) {
    if (d.stripped || (d.type !== "MeshFilter" && d.type !== "Animator")) continue;
    const node = resolve(asRef(d.value.m_GameObject)?.fileID);
    if (!node) continue;
    if (d.type === "MeshFilter") {
      const ref = asRef(d.value.m_Mesh);
      const file = repo.pathOf.get(ref?.guid ?? "");
      if (ref && file) node.mesh = { file, id: ref.fileID };
    } else {
      const controller = repo.pathOf.get(asRef(d.value.m_Controller)?.guid ?? "");
      if (controller) node.controller = controller;
    }
  }
  if (roots.length !== 1) {
    problems.push(`${prefab}: ${roots.length} roots`);
    if (!roots.length) return null;
  }
  return { root: roots[0], byFileId, materials };
}

// ---- Animator controllers ----

function motionOf(state: UnityDocument | undefined): DeployableClip | null {
  const ref = asRef(state?.value.m_Motion);
  return ref?.guid ? { file: ref.guid, id: ref.fileID } : null;
}

/** A boat's rocking: the two children of its controller's blend tree, at rest (threshold 0) and under full sail. */
export function rockingClips(repo: Repo, controller: string): { idle: string; sail: string } | null {
  const tree = documents(repo, controller).find((d) => d.type === "BlendTree");
  const children = asList(tree?.value.m_Childs)
    .map(asMap)
    .map((c) => ({ guid: asRef(c.m_Motion)?.guid, threshold: Number(c.m_Threshold) }))
    .sort((a, b) => a.threshold - b.threshold);
  const idle = repo.pathOf.get(children[0]?.guid ?? "");
  const sail = repo.pathOf.get(children[children.length - 1]?.guid ?? "");
  return children.length === 2 && idle && sail ? { idle, sail } : null;
}

/** The clip a character's controller starts in: its base layer's default state's. */
export function defaultClip(repo: Repo, controller: string): DeployableClip | null {
  const docs = documents(repo, controller);
  const byId = new Map(docs.map((d) => [d.fileId, d]));
  const machine = docs.find((d) => d.type === "AnimatorStateMachine");
  const clip = motionOf(byId.get(asRef(machine?.value.m_DefaultState)?.fileID ?? ""));
  const file = clip ? repo.pathOf.get(clip.file) : undefined;
  return clip && file ? { file, id: clip.id } : null;
}

interface Condition {
  mode: string;
  parameter: string;
  threshold: number;
}

function conditions(d: UnityDocument): Condition[] {
  return asList(d.value.m_Conditions)
    .map(asMap)
    .map((c: YamlMap) => ({ mode: String(c.m_ConditionMode), parameter: String(c.m_ConditionEvent), threshold: Number(c.m_EventTreshold) }));
}

// AnimatorConditionMode: Greater 3, Equals 6.
const GREATER = "3";
const EQUALS = "6";

/**
 * The clips a seat's PlayerDeployableAnimation plays, as the player's controller picks them: the state a transition
 * enters when DeployableStateID equals it, and the state that one moves to when Forward rises (a cart's pull, played
 * at that state's speed); with no such state, the same clip.
 */
export function seatClips(repo: Repo, animation: number): DeployableLook["seat"] | null {
  const docs = documents(repo, PLAYER_CONTROLLER);
  const byId = new Map(docs.map((d) => [d.fileId, d]));
  const transitions = docs.filter((d) => d.type === "AnimatorStateTransition" || d.type === "AnimatorTransition");
  const entry = transitions.find(
    (t) => byId.get(asRef(t.value.m_DstState)?.fileID ?? "")?.type === "AnimatorState" &&
      conditions(t).some((c) => c.parameter === "DeployableStateID" && c.mode === EQUALS && c.threshold === animation),
  );
  const state = byId.get(asRef(entry?.value.m_DstState)?.fileID ?? "");
  const idle = motionOf(state);
  if (!state || !idle) return null;
  const moveTransition = asList(state.value.m_Transitions)
    .map((t) => byId.get(asRef(t)?.fileID ?? ""))
    .find((t) => t && conditions(t).some((c) => c.parameter === "Forward" && c.mode === GREATER));
  const moveState = byId.get(asRef(moveTransition?.value.m_DstState)?.fileID ?? "");
  const moving = motionOf(moveState) ?? idle;
  const file = (clip: DeployableClip) => repo.pathOf.get(clip.file);
  if (!file(idle) || !file(moving)) return null;
  return {
    idle: { file: file(idle)!, id: idle.id },
    moving: { file: file(moving)!, id: moving.id },
    movingSpeed: Number((moveState ?? state).value.m_Speed ?? 1),
  };
}

// ---- Materials ----

function materialGuids(repo: Repo): Map<string, string[]> {
  const byName = new Map<string, string[]>();
  for (const [guid, p] of repo.pathOf) {
    if (!p.endsWith(".mat")) continue;
    const name = path.posix.basename(p, ".mat");
    byName.set(name, [...(byName.get(name) ?? []), guid]);
  }
  return byName;
}

/** An FBX's import Scale Factor: the first globalScale of its .meta, under "meshes". */
export function importScale(repo: Repo, fbx: string): number {
  const meta = path.join(repo.clone, `${fbx}.meta`);
  if (!fs.existsSync(meta)) return 1;
  const text = fs.readFileSync(meta, "utf8");
  const meshes = text.indexOf("\n  meshes:\n");
  const m = /\n    globalScale: ([-\d.eE+]+)\n/.exec(meshes < 0 ? text : text.slice(meshes));
  const scale = m ? Number(m[1]) : 1;
  return Number.isFinite(scale) && scale > 0 ? scale : 1;
}

/** Which of an FBX's meshes of that name an ID means (0 the first), or -1. */
function nthOfMesh(id: string, name: string): number {
  for (let n = 0; n < 16; n++) if (meshFileId(name, n) === id) return n;
  return -1;
}

// ---- The join ----

/**
 * One prefab's parts: the build's nodes matched by name, from the root down, with the public prefab's; a node under
 * an FBX's instance that the public prefab does not name is the model's own and is left to the file.
 */
export function resolvePrefab(
  repo: Repo,
  prefab: string,
  client: ClientDeployable,
  byName: Map<string, string[]>,
  problems: string[],
): DeployablePrefab | null {
  const name = path.posix.basename(prefab);
  const expanded = expandPrefab(repo, prefab, problems);
  if (!expanded) {
    problems.push(`${name}: not in the repository`);
    return null;
  }
  const matched: (PubNode | null)[] = client.nodes.map(() => null);
  const used = new Set<PubNode>();
  matched[0] = expanded.root;
  const pathOf = (i: number): string => (i < 0 ? "" : `${pathOf(client.nodes[i].parent)}/${client.nodes[i].name}`);
  const instanceOf: number[] = client.nodes.map(() => -1);
  for (let i = 1; i < client.nodes.length; i++) {
    const node = client.nodes[i];
    const parent = matched[node.parent];
    if (!parent) {
      instanceOf[i] = instanceOf[node.parent];
      continue;
    }
    const found = parent.children.find((c) => c.name === node.name && !used.has(c));
    if (found) {
      used.add(found);
      matched[i] = found;
    } else if (parent.fbx) {
      instanceOf[i] = node.parent;
    } else {
      problems.push(`${name}: no public node for ${pathOf(i)}`);
    }
  }

  // A model's own node that an animator moves (the wagon's wheels, body and handles are its FBX's) is drawn as the
  // prefab's own meshes are: placed by its Unity transform, from the FBX by name, moved to its node's pivot. Turning
  // the node FBXLoader made would swing it round the file's pivot instead.
  const promoted = new Set<number>();
  for (const key of ["cart", "wagon"] as const) {
    for (const [k, v] of Object.entries(client[key] ?? {})) {
      if (ANIMATOR_NUMBERS.has(k) || matched[v] || instanceOf[v] < 0) continue;
      for (let i = v; i >= 0 && !matched[i]; i = client.nodes[i].parent) promoted.add(i);
    }
  }

  const material = (n: string | null): string => {
    if (!n || UNDRAWN.has(n)) return "";
    const candidates = byName.get(n) ?? [];
    const own = candidates.filter((g) => expanded.materials.has(g));
    const pick = candidates.length === 1 ? candidates : own;
    if (pick.length !== 1) {
      problems.push(`${name}: ${candidates.length ? "more than one public material" : "no public material"} named ${n}`);
      return "";
    }
    return pick[0];
  };

  const index = new Map<number, number>();
  const nodes: PartNode[] = [];
  client.nodes.forEach((n, i) => {
    if (!matched[i] && !promoted.has(i)) return;
    index.set(i, nodes.length);
    // The root's own place is the deployable's in the world (one inflatable raft's prefab keeps a stray one).
    const placed = i === 0 ? { p: [0, 0, 0] as Vec3, r: [0, 0, 0, 1] as Quat, s: [1, 1, 1] as Vec3 } : { p: n.p, r: n.r, s: n.s };
    const fbx = matched[i]?.fbx;
    const scale = fbx ? importScale(repo, fbx) : 1;
    nodes.push({
      name: n.name,
      parent: n.parent < 0 ? -1 : index.get(n.parent)!,
      ...placed,
      ...(fbx ? { fbx } : {}),
      ...(scale !== 1 ? { importScale: scale } : {}),
    });
  });

  const swapOf = (model: PubNode, mesh: string) => {
    for (const s of model.swaps ?? []) {
      const nth = nthOfMesh(s.id, mesh);
      if (nth >= 0) return { file: s.file, nth };
    }
    return null;
  };
  const ownMesh = (part: PartNode, r: ClientRenderer, file: string, nth: number, draw: Draw) => {
    const scale = /\.fbx$/i.test(file) ? importScale(repo, file) : 1;
    part.mesh = {
      file,
      name: r.mesh ?? client.nodes[r.node].name,
      ...(nth > 0 ? { nth } : {}),
      ...(scale !== 1 ? { importScale: scale } : {}),
      ...(r.center ? { center: r.center } : {}),
    };
    part.draw = draw;
  };
  const drawnIn = new Map<number, { node: string; mesh: string; draw: Draw; file?: string }[]>();

  for (const r of client.renderers) {
    const node = matched[r.node];
    const mesh = r.mesh ?? client.nodes[r.node].name;
    const draw: Draw = { materials: r.materials.map(material), counts: r.counts };
    if (promoted.has(r.node)) {
      ownMesh(nodes[index.get(r.node)!], r, matched[instanceOf[r.node]]!.fbx!, 0, draw);
    } else if (node?.fbx) {
      // A model of one mesh: Unity puts its renderer on the instance's root.
      const part = nodes[index.get(r.node)!];
      const swap = swapOf(node, mesh);
      if (swap) {
        delete part.fbx;
        delete part.importScale;
        ownMesh(part, r, swap.file, swap.nth, draw);
      } else {
        part.draws = { ...part.draws, [mesh]: draw };
      }
    } else if (node?.mesh) {
      ownMesh(nodes[index.get(r.node)!], r, node.mesh.file, nthOfMesh(node.mesh.id, mesh), draw);
    } else if (!node && instanceOf[r.node] >= 0) {
      const i = instanceOf[r.node];
      const drawn = { node: client.nodes[r.node].name, mesh, draw, file: swapOf(matched[i]!, mesh)?.file };
      drawnIn.set(i, [...(drawnIn.get(i) ?? []), drawn]);
    } else {
      problems.push(`${name}: no public mesh for the renderer at ${pathOf(r.node)}`);
    }
  }

  // An instance that swaps every mesh it draws for another file's is drawn as that file's (the Navy and Pirate Skiffs,
  // whose ropes are sub-meshes of their own there); one that swaps only some keeps its own, of the same names.
  for (const [i, drawn] of drawnIn) {
    const part = nodes[index.get(i)!];
    const file = drawn.every((d) => d.file === drawn[0].file) ? drawn[0].file : undefined;
    if (file) {
      part.fbx = file;
      delete part.importScale;
      const scale = importScale(repo, file);
      if (scale !== 1) part.importScale = scale;
    }
    part.draws = Object.fromEntries(drawn.map((d) => [file ? d.mesh : d.node, d.draw]));
  }

  const own = (i: number | null | undefined, what: string): number | undefined => {
    if (i === null || i === undefined) return undefined;
    const j = index.get(i);
    if (j === undefined) problems.push(`${name}: the ${what} is a node of a model's own`);
    return j;
  };

  const out: DeployablePrefab = { nodes, npcs: [], vanes: client.vanes.map((v) => own(v, "wind vane")!).filter((v) => v !== undefined) };
  const seat = own(client.seat, "seat");
  if (seat !== undefined) out.seat = seat;
  for (const a of client.animators) {
    const node = matched[a.node];
    if (!node?.controller) {
      problems.push(`${name}: no public controller for the animator at ${pathOf(a.node)}`);
      continue;
    }
    const rocking = rockingClips(repo, node.controller);
    if (rocking) {
      out.rocking = { node: own(a.node, "rocking node")!, ...rocking };
      continue;
    }
    const clip = defaultClip(repo, node.controller);
    if (clip) out.npcs.push({ node: own(a.node, "character")!, clip });
    else problems.push(`${name}: no clip in ${node.controller}`);
  }
  if (client.sails) {
    const bones = client.sails.bones.map((b) => {
      const instance = instanceOf[b.node];
      if (matched[b.node] || instance < 0) problems.push(`${name}: the sail bone at ${pathOf(b.node)} is not a model's own`);
      return { node: index.get(instance) ?? -1, bone: client.nodes[b.node].name, amplitude: b.amplitude, timeOffset: b.timeOffset };
    });
    out.sails = { ...client.sails, bones };
  }
  for (const key of ["cart", "wagon"] as const) {
    const settings = client[key];
    if (!settings) continue;
    const resolved: Record<string, number> = {};
    for (const [k, v] of Object.entries(settings)) resolved[k] = ANIMATOR_NUMBERS.has(k) ? v : own(v, k)!;
    out[key] = resolved;
  }
  return out;
}

// ---- The looks ----

interface DeployableSo {
  collectible: number;
  model: string;
  kind: DeployableKind | undefined;
  animations: number[];
  groundSpeed: number;
}

/** playerAnimationsInDeployableSlots: little-endian 32-bit integers written as hex. */
export function slotAnimations(hex: string | undefined): number[] {
  const out: number[] = [];
  for (let i = 0; hex && i + 8 <= hex.length; i += 8) {
    const bytes = hex.slice(i, i + 8).match(/../g)!.map((b) => parseInt(b, 16));
    out.push(bytes[0] | (bytes[1] << 8) | (bytes[2] << 16) | (bytes[3] << 24));
  }
  return out;
}

export function resolveDeployables(
  repo: Repo,
  client: Record<string, ClientDeployable>,
): { prefabs: Record<string, DeployablePrefab>; looks: DeployableLook[]; problems: string[] } {
  const problems: string[] = [];
  const collectibleOf = new Map<string, number>();
  for (const p of soFiles(repo, "Collectible")) {
    const meta = path.join(repo.clone, `${p}.meta`);
    if (!fs.existsSync(meta)) continue;
    const guid = /guid: ([0-9a-f]{32})/.exec(fs.readFileSync(meta, "utf8"))?.[1];
    const id = Number(field(read(repo, p), "id"));
    if (guid && Number.isFinite(id)) collectibleOf.set(guid, id);
  }
  const prefabFile = (address: string) => repo.pathOf.get(repo.addressOf.get(`Prefabs/${address}`) ?? "");

  const deployables: DeployableSo[] = [];
  for (const p of soFiles(repo, "Deployable")) {
    const text = read(repo, p);
    const collectible = collectibleOf.get(refGuid(text, "deployFromCollectible") ?? "");
    const model = field(text, "modelAddress");
    if (collectible === undefined || !model) continue;
    const speed = /\n  speed:\n((?:  - surfaceType: \d+\n    speed: [\d.]+\n)+)/.exec(text)?.[1] ?? "";
    const ground = /surfaceType: 0\n\s+speed: ([\d.]+)/.exec(speed)?.[1];
    deployables.push({
      collectible,
      model,
      kind: KINDS[Number(field(text, "deployableType"))],
      animations: slotAnimations(field(text, "playerAnimationsInDeployableSlots")),
      groundSpeed: Number(ground ?? 0),
    });
  }

  const byName = materialGuids(repo);
  const prefabs: Record<string, DeployablePrefab> = {};
  const prefabOf = (model: string): string | null => {
    const file = prefabFile(model);
    const name = file ? path.posix.basename(file) : "";
    if (!file || !client[name]) return null;
    if (!prefabs[name]) {
      const resolved = resolvePrefab(repo, file, client[name], byName, problems);
      if (resolved) prefabs[name] = resolved;
    }
    return prefabs[name] ? name : null;
  };

  const looks: DeployableLook[] = [];
  const look = (collectible: number, model: string, bases: DeployableSo[]) => {
    const prefab = prefabOf(model);
    if (!prefab) return;
    const kinds = new Set(bases.map((b) => b.kind));
    const drivers = new Set(bases.map((b) => b.animations[0]));
    if (kinds.size !== 1 || drivers.size !== 1 || !bases[0].kind) {
      problems.push(`${model}: its deployables differ in kind or driver's animation`);
      return;
    }
    const kind = bases[0].kind;
    const driver = bases[0].animations[0];
    const entry: DeployableLook = { collectible, kind, prefab, speed: Math.min(...bases.map((b) => b.groundSpeed)) };
    if (kind === "boat" || kind === "cart") {
      const seat = driver === undefined ? null : seatClips(repo, driver);
      if (!seat || prefabs[prefab].seat === undefined) {
        problems.push(`${model}: no seat or no clips for the driver's animation ${driver}`);
        return;
      }
      entry.seat = seat;
    }
    looks.push(entry);
  };

  for (const d of deployables) if (d.kind) look(d.collectible, d.model, [d]);
  for (const p of soFiles(repo, "DeployableAppearanceOverride")) {
    const text = read(repo, p);
    const collectible = collectibleOf.get(refGuid(text, "collectible") ?? "");
    const model = field(text, "modelAddress");
    const affected = [...text.matchAll(/\n  - (Vehicles\/\S+)/g)].map((m) => m[1]);
    const bases = deployables.filter((d) => affected.includes(d.model) && d.kind);
    if (collectible === undefined || !model || !bases.length) continue;
    look(collectible, model, bases);
  }
  looks.sort((a, b) => a.collectible - b.collectible);
  for (const name of Object.keys(client)) {
    if (!prefabs[name]) problems.push(`${name}: in deployables-client.json but no look uses it`);
  }
  return { prefabs, looks, problems };
}
