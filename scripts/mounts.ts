// The mounts a character can ride: for each animal look (a deployable appearance, or a deployable's own look), the
// model, where its prefab places it, its idle and run clips, and from scripts/mounts-client.json (read from the game's
// build, which the public prefabs leave short) each renderer's materials, the bone the rider sits on and the spring
// chains. References only: paths, GUIDs, names and numbers.

import fs from "node:fs";
import path from "node:path";
import { asList, asMap, asRef, parseUnityDocuments, type UnityDocument } from "../src/lib/unityYaml.ts";

export interface ClientSpring {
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
  colliders?: number;
}

export interface ClientPrefab {
  materials: Record<string, (string | null)[]>;
  seat: string | null;
  springBones: ClientSpring[];
}

export interface MountClip {
  file: string;
  /** The clip's local file ID in its FBX: xxHash64 of "Type:AnimationClip-><name>0" (src/lib/unityId.ts). */
  id: string;
  /** The take's frames Unity's import makes the clip of, first and last, when the `.meta` names them. */
  frames?: [number, number];
}

export interface MountDef {
  collectible: number;
  prefab: string;
  fbx: string;
  /** The model's place and size in its prefab, in the game's metres. */
  position: [number, number, number];
  scale: number;
  /** Mesh name → material GUIDs, one per sub-mesh. */
  materials: Record<string, string[]>;
  seat: string;
  idle: MountClip;
  run: MountClip;
  springBones: ClientSpring[];
}

interface Repo {
  clone: string;
  pathOf: Map<string, string>;
  addressOf: Map<string, string>;
}

const ROOT_TRANSFORM = "-8679921383154817045";
const SO = "Assets/_Project/StaticData/ScriptableObjects";

function read(repo: Repo, p: string): string {
  return fs.readFileSync(path.join(repo.clone, p), "utf8");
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

function documents(repo: Repo, p: string): UnityDocument[] {
  return parseUnityDocuments(read(repo, p));
}

interface Model {
  fbx: string;
  position: [number, number, number];
  scale: number;
}

/** The model a prefab shows: its own FBX instance, else the one of the prefab it is a variant of. */
function findModel(repo: Repo, prefab: string, seen = new Set<string>()): Model | null {
  if (seen.has(prefab)) return null;
  seen.add(prefab);
  const instances = documents(repo, prefab).filter((d) => d.type === "PrefabInstance");
  const sources = instances.map((d) => ({ doc: d, path: repo.pathOf.get(asRef(d.value.m_SourcePrefab)?.guid ?? "") ?? "" }));
  for (const { doc, path: p } of sources) {
    if (!p.toLowerCase().endsWith(".fbx")) continue;
    const mods = new Map<string, string>();
    for (const m of asList(asMap(doc.value.m_Modification).m_Modifications)) {
      const mod = asMap(m);
      if (asRef(mod.target)?.fileID === ROOT_TRANSFORM && typeof mod.propertyPath === "string") {
        mods.set(mod.propertyPath, typeof mod.value === "string" ? mod.value : "");
      }
    }
    const num = (k: string, d: number) => (mods.has(k) && mods.get(k) !== "" ? Number(mods.get(k)) : d);
    return {
      fbx: p,
      position: [num("m_LocalPosition.x", 0), num("m_LocalPosition.y", 0), num("m_LocalPosition.z", 0)],
      scale: num("m_LocalScale.x", 1),
    };
  }
  for (const { path: p } of sources) {
    if (p.endsWith(".prefab")) {
      const model = findModel(repo, p, seen);
      if (model) return model;
    }
  }
  return null;
}

/** The animator controller a prefab's model plays: set on its own Animator or FBX instance, else on the base prefab's. */
function findController(repo: Repo, prefab: string, seen = new Set<string>()): string | null {
  if (seen.has(prefab)) return null;
  seen.add(prefab);
  const text = read(repo, prefab);
  const own =
    /\n  m_Controller: \{fileID: 9100000, guid: ([0-9a-f]{32})/.exec(text) ??
    /propertyPath: m_Controller\s+value:[^\n]*\n\s+objectReference: \{fileID: 9100000, guid: ([0-9a-f]{32})/.exec(text);
  if (own) return repo.pathOf.get(own[1]) ?? null;
  for (const d of documents(repo, prefab).filter((x) => x.type === "PrefabInstance")) {
    const p = repo.pathOf.get(asRef(d.value.m_SourcePrefab)?.guid ?? "");
    if (p?.endsWith(".prefab")) {
      const c = findController(repo, p, seen);
      if (c) return c;
    }
  }
  return null;
}

/**
 * The frames Unity's import makes an FBX's clip of, first and last: its `.meta`'s clipAnimations entry with that
 * internal ID. A take can hold keys past them (TerrorBird_Run's reach frame 40; the game's clip ends at 24).
 */
export function clipFrames(meta: string, id: string): [number, number] | undefined {
  for (const entry of meta.matchAll(/\n {4}- serializedVersion: \d+((?:\n {6}.*)*)/g)) {
    const field = (name: string) => new RegExp(`^ {6}${name}: (-?[\\d.]+)$`, "m").exec(entry[1])?.[1];
    if (field("internalID") !== id) continue;
    const [first, last] = [Number(field("firstFrame")), Number(field("lastFrame"))];
    return Number.isFinite(first) && Number.isFinite(last) ? [first, last] : undefined;
  }
  return undefined;
}

/** The idle and run clips of a controller's Locomotion blend tree (threshold 0 and its highest). */
function locomotion(repo: Repo, controller: string): { idle: MountClip; run: MountClip } | null {
  const docs = documents(repo, controller);
  const state = docs.find((d) => d.type === "AnimatorState" && d.value.m_Name === "Locomotion");
  const treeId = asRef(state?.value.m_Motion)?.fileID;
  const tree = docs.find((d) => d.type === "BlendTree" && d.fileId === treeId);
  if (!tree) return null;
  const children = asList(tree.value.m_Childs)
    .map((c) => asMap(c))
    .map((c) => ({ ref: asRef(c.m_Motion), threshold: Number(c.m_Threshold) }))
    .filter((c) => c.ref?.guid)
    .sort((a, b) => a.threshold - b.threshold);
  if (children.length < 2) return null;
  const clip = (c: (typeof children)[number]): MountClip | null => {
    const file = repo.pathOf.get(c.ref!.guid!);
    if (!file) return null;
    const meta = path.join(repo.clone, `${file}.meta`);
    const frames = fs.existsSync(meta) ? clipFrames(fs.readFileSync(meta, "utf8"), c.ref!.fileID) : undefined;
    return { file, id: c.ref!.fileID, ...(frames ? { frames } : {}) };
  };
  const idle = clip(children[0]);
  const run = clip(children[children.length - 1]);
  return idle && run ? { idle, run } : null;
}

/** Material GUIDs by file name; a name several materials share is resolved by the folder the animals' materials use. */
function materialsByName(repo: Repo): Map<string, string> {
  const byName = new Map<string, string[]>();
  for (const [guid, p] of repo.pathOf) {
    if (!p.endsWith(".mat")) continue;
    const name = path.posix.basename(p, ".mat");
    byName.set(name, [...(byName.get(name) ?? []), guid]);
  }
  const out = new Map<string, string>();
  for (const [name, guids] of byName) {
    const preferred = guids.length === 1 ? guids : guids.filter((g) => repo.pathOf.get(g)!.includes("/Materials/NPCs/Animals/"));
    if (preferred.length === 1) out.set(name, preferred[0]);
  }
  return out;
}

// DynamicBone's UpdateMode.Default, the only one src/render/springBone.ts ports.
const DEFAULT_UPDATE_MODE = 3;

/** What a spring chain sets that src/render/springBone.ts leaves out, as the game's goats leave it unset. */
function unportedSpring(s: ClientSpring): string[] {
  const set = (v: number[]) => v.some((x) => x !== 0);
  return [
    s.updateMode !== DEFAULT_UPDATE_MODE ? `update mode ${s.updateMode}` : "",
    set(s.gravity) ? "gravity" : "",
    set(s.force) ? "force" : "",
    s.endLength > 0 || set(s.endOffset) ? "an end bone" : "",
    s.colliders ? "colliders" : "",
  ].filter(Boolean);
}

export function resolveMounts(repo: Repo, client: Record<string, ClientPrefab>): { mounts: MountDef[]; problems: string[] } {
  const problems: string[] = [];
  for (const [name, prefab] of Object.entries(client)) {
    for (const spring of prefab.springBones) {
      const unported = unportedSpring(spring);
      if (unported.length) problems.push(`${name}: a spring chain uses ${unported.join(", ")}, which springBone.ts does not port`);
    }
  }
  const collectibleOf = new Map<string, number>();
  for (const p of soFiles(repo, "Collectible")) {
    const meta = path.join(repo.clone, `${p}.meta`);
    if (!fs.existsSync(meta)) continue;
    const guid = /guid: ([0-9a-f]{32})/.exec(fs.readFileSync(meta, "utf8"))?.[1];
    const id = Number(field(read(repo, p), "id"));
    if (guid && Number.isFinite(id)) collectibleOf.set(guid, id);
  }

  const looks: { collectible: number; address: string }[] = [];
  for (const p of soFiles(repo, "DeployableAppearanceOverride")) {
    const text = read(repo, p);
    const id = collectibleOf.get(refGuid(text, "collectible") ?? "");
    const address = field(text, "modelAddress");
    if (id !== undefined && address) looks.push({ collectible: id, address });
  }
  for (const p of soFiles(repo, "Deployable")) {
    const text = read(repo, p);
    const id = collectibleOf.get(refGuid(text, "deployFromCollectible") ?? "");
    const address = field(text, "modelAddress");
    if (id !== undefined && address) looks.push({ collectible: id, address });
  }

  const matGuid = materialsByName(repo);
  const mounts: MountDef[] = [];
  for (const look of looks) {
    const prefab = repo.pathOf.get(repo.addressOf.get(`Prefabs/${look.address}`) ?? "");
    if (!prefab) continue;
    const fromClient = client[path.posix.basename(prefab)];
    if (!fromClient) continue;
    const model = findModel(repo, prefab);
    const controller = findController(repo, prefab);
    const clips = controller ? locomotion(repo, controller) : null;
    if (!model || !clips || !fromClient.seat) {
      problems.push(`${look.address}: ${!model ? "no model" : !clips ? "no idle and run clips" : "no seat"}`);
      continue;
    }
    const materials: Record<string, string[]> = {};
    for (const [mesh, names] of Object.entries(fromClient.materials)) {
      materials[mesh] = names.map((n) => {
        const g = n ? matGuid.get(n) : undefined;
        if (!g) problems.push(`${look.address}: no single public material named ${n}`);
        return g ?? "";
      });
    }
    mounts.push({
      collectible: look.collectible,
      prefab,
      fbx: model.fbx,
      position: model.position,
      scale: model.scale,
      materials,
      seat: fromClient.seat,
      idle: clips.idle,
      run: clips.run,
      springBones: fromClient.springBones,
    });
  }
  mounts.sort((a, b) => a.collectible - b.collectible);
  for (const name of Object.keys(client)) {
    if (!mounts.some((m) => path.posix.basename(m.prefab) === name)) problems.push(`${name}: in mounts-client.json but no look uses it`);
  }
  return { mounts, problems };
}

