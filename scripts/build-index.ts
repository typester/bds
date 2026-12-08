// Builds src/generated/index.json: which file of the game's public repository each cosmetic needs.
// It holds references only (addresses, GUIDs, paths); the page fetches the files themselves at runtime.
//
//   node scripts/build-index.ts [ref]     (ref defaults to master; the index records the commit it resolved to)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { resolveDeployables, type ClientDeployable, type DeployablePrefab } from "./deployables.ts";
import { resolveMounts, type ClientPrefab } from "./mounts.ts";
import { mergeEmblemNumbers, mergeNumbers } from "./numbering.ts";

const REPO = "https://github.com/clockworklabs/BitCraftPublic.git";
const root = path.resolve(import.meta.dirname, "..");
const clone = path.join(root, ".cache", "BitCraftPublic");
const out = path.join(root, "src", "generated", "index.json");
const ref = process.argv[2] ?? "master";

const SPARSE = [
  "/Assets/*.meta",
  "/Assets/*.mat",
  "/Assets/_Project/StaticAssets/**/*.meta",
  "/Assets/_Project/StaticAssets/_AddressedAssets/ScriptableObjects/Customization/**",
  "/Assets/_Project/StaticAssets/Materials/**/*.mat",
  "/Assets/AddressableAssetsData/AssetGroups/*.asset",
  "/Assets/_Project/StaticData/ScriptableObjects/Collectible/*.asset",
  "/Assets/_Project/StaticData/ScriptableObjects/Collectible/*.meta",
  "/Assets/_Project/StaticData/ScriptableObjects/Deployable/*.asset",
  "/Assets/_Project/StaticData/ScriptableObjects/DeployableAppearanceOverride/*.asset",
  "/Assets/_Project/StaticData/ScriptableObjects/EmpireColor/*.asset",
  "/Assets/_Project/StaticData/ScriptableObjects/EmpireIcon/*.asset",
  "/Assets/_Project/StaticAssets/_AddressedAssets/Prefabs/Vehicles/*.prefab",
  "/Assets/_Project/StaticAssets/FBXs/Mounts/**/*.controller",
  // The boats', carts', caches' and the stand's materials, the prefabs nested in them, and the controllers of the
  // boats, the player (its seats) and Svim.
  "/Assets/_Project/StaticAssets/InProgress/**/*.mat",
  "/Assets/_Project/StaticAssets/VFXs/Wind/*.mat",
  "/Assets/_Project/StaticAssets/VFXs/Wind/*.prefab",
  "/Assets/_Project/StaticAssets/VFXs/Boats/*.controller",
  "/Assets/_Project/StaticAssets/Prefabs/Buildings/Clutter/*.mat",
  "/Assets/_Project/StaticAssets/InProgress/Settlement_assets/Prefabs/Cart_Small.prefab",
  "/Assets/_Project/StaticAssets/InProgress/DeployableCaches/Prefabs/*.prefab",
  "/Assets/_Project/StaticAssets/InProgress/DungeonInteriorGreybox/dungeonProps/LostPiratesTreasure.prefab",
  "/Assets/_Project/StaticAssets/InProgress/Uncharted/Prefabs/TreasureChest.prefab",
  "/Assets/_Project/StaticAssets/_AddressedAssets/Prefabs/NPCs/Travelers/Svim.prefab",
  "/Assets/_Project/StaticAssets/_AddressedAssets/Prefabs/Buildings/Tier4/Building/T4_Building_Chest.prefab",
  "/Assets/_Project/StaticAssets/_AddressedAssets/Prefabs/Buildings/Tier1/Building/MarketCounter.prefab",
  "/Assets/_Project/StaticAssets/InProgress/Settlement_assets/Prefabs/Cart_Large.prefab",
  "/Assets/_Project/StaticAssets/InProgress/Vehicles/Prefabs/Rickshaw.prefab",
  "/Assets/_Project/StaticAssets/Prefabs/Equipment/boat_small.prefab",
  "/Assets/_Project/StaticAssets/Prefabs/Equipment/boat_canoe.prefab",
  "/Assets/_Project/StaticAssets/Animations/Character/PlayerCharacterAnimatorController.controller",
  "/Assets/_Project/StaticAssets/Animations/Travelers/Svim/*.controller",
];

// The collectible types this page dresses or seats the character on (collectible_desc.collectible_type tags):
// 14 deployables and 23 their appearances, for the mounts.
const DRESSED_TYPES = new Set([1, 2, 3, 4, 6, 8, 9, 10, 11, 12, 13, 14, 16, 18, 23, 24, 25]);

const RIG = "Assets/_Project/StaticAssets/FBXs/Character/PlayerCharGeneric_VisualRig.fbx";
// The font the cape's EmpireEmblem component cuts an empire's icon and shape from (Character.prefab's _fontAsset,
// "EmpireIcons SDF"); only its path goes in the index, found through the .meta files.
const EMBLEM_FONT_GUID = "0304297fda36c9545a4d47f63a51d848";
// The clips the game's player animator plays standing, walking and running (PlayerCharacterAnimatorController's Idle
// state, Walk_BlendTree, and Run_BlendTree at normal and at high speed).
const TRAVERSAL = "Assets/_Project/StaticAssets/FBXs/Character/PlayerCharGeneric_Animations_Traversal";
const MOTIONS = {
  idle: `${TRAVERSAL}/PlayerChar_Idle.fbx`,
  walk: `${TRAVERSAL}/PlayerChar_Walk.fbx`,
  run: `${TRAVERSAL}/PlayerChar_Run_Default.fbx`,
  fastRun: `${TRAVERSAL}/PlayerChar_Run_Fast.fbx`,
  // A rider's, on a horse, a goat or a deer alike: HorseRiding-Idle and HorseRiding-Move.
  mountedIdle: "Assets/_Project/StaticAssets/FBXs/Character/PlayerCharGeneric_Animations_Mount/PlayerChar_Mounted_Idle.fbx",
  mountedRun: "Assets/_Project/StaticAssets/FBXs/Character/PlayerCharGeneric_Animations_Mount/PlayerChar_Mounted_Run.fbx",
};

function git(...args: string[]): string {
  return execFileSync("git", args, { cwd: clone, encoding: "utf8", maxBuffer: 1 << 28 });
}

function syncClone(): string {
  if (!fs.existsSync(path.join(clone, ".git"))) {
    fs.mkdirSync(path.dirname(clone), { recursive: true });
    execFileSync("git", ["clone", "--depth", "1", "--filter=blob:none", "--no-checkout", REPO, clone], { stdio: "inherit" });
  } else {
    git("fetch", "--depth", "1", "--filter=blob:none", "origin", ref);
  }
  git("sparse-checkout", "set", "--no-cone", ...SPARSE);
  const target = ref === "master" ? "origin/master" : ref;
  git("checkout", "--detach", target);
  return git("rev-parse", "HEAD").trim();
}

function walk(dir: string, visit: (file: string) => void) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full, visit);
    else visit(full);
  }
}

const GUID = /guid: ([0-9a-f]{32})/g;

function guidsIn(text: string): string[] {
  return [...text.matchAll(GUID)].map((m) => m[1]);
}

// A material's live textures: the cel shader reads only its first three slots, the others are leftovers of older
// graphs; the last two are the flag and fallback shaders' base textures. The stand-in for Flat Kit's Stylized Surface
// (the boats', carts' and caches', and the crowns') also reads its cel ramps and its emission map.
const LIVE_TEXTURES = ["MainTex", "Mask_R_Emission", "Texture2D_4e230a29ff8a4480b312afa2ee6020df", "_BaseMap", "_BaseTexture"];
const SURFACE_TEXTURES = [...LIVE_TEXTURES, "_CelStepTexture", "_CelCurveTexture", "_EmissionMap"];
// The older lit graphs (bitcraft_Material_01 and _02: the Fisher's and the Cheater's Boat) name their texture so.
const LEGACY_TEXTURES = [...LIVE_TEXTURES, "Texture2D_A163A804"];
const CEL_SHADER = "28b5b31d78faf8a48bcf07d21897eff3";
const SURFACE_SHADER = "a98eec4f16d7c45fbbe7584b82968acf";
const LEGACY_SHADERS = ["5b8a7e2214f208f4fbd6ab08256f3124", "1c73a605074142b48b80d1d92b0d797b"];

function materialReferences(text: string): string[] {
  const refs: string[] = [];
  const shader = (guid: string) => new RegExp(`m_Shader: \\{[^}]*guid: ${guid}`).test(text);
  const live = shader(CEL_SHADER)
    ? LIVE_TEXTURES.slice(0, 3)
    : shader(SURFACE_SHADER)
      ? SURFACE_TEXTURES
      : LEGACY_SHADERS.some(shader)
        ? LEGACY_TEXTURES
        : LIVE_TEXTURES;
  for (const name of live) {
    const m = new RegExp(`- ${name}:\\n\\s+m_Texture: \\{[^}]*guid: ([0-9a-f]{32})`).exec(text);
    if (m) refs.push(m[1]);
  }
  return refs;
}

function main() {
  const commit = syncClone();
  const assets = path.join(clone, "Assets");

  const pathOf = new Map<string, string>();
  walk(assets, (file) => {
    if (!file.endsWith(".meta")) return;
    const head = fs.readFileSync(file, "utf8").slice(0, 200);
    const m = /guid: ([0-9a-f]{32})/.exec(head);
    if (m) pathOf.set(m[1], path.relative(clone, file).slice(0, -".meta".length));
  });

  const addressOf = new Map<string, string>();
  const groups = path.join(assets, "AddressableAssetsData", "AssetGroups");
  for (const group of fs.readdirSync(groups)) {
    if (!group.endsWith(".asset")) continue;
    const text = fs.readFileSync(path.join(groups, group), "utf8");
    for (const m of text.matchAll(/- m_GUID: ([0-9a-f]{32})\n\s+m_Address: (.+)\n/g)) addressOf.set(m[2].trim(), m[1]);
  }

  const keep = new Map<string, string>();
  const missing: string[] = [];
  const read = (p: string) => fs.readFileSync(path.join(clone, p), "utf8");
  const references = (p: string): string[] => {
    if (p.endsWith(".mat")) {
      if (fs.existsSync(path.join(clone, p))) return materialReferences(read(p));
      missing.push(`${p} (not checked out)`);
    } else if (p.endsWith(".asset") && p.includes("/Customization/")) {
      return guidsIn(read(p).replace(/m_Script: \{[^}]*\}/, ""));
    }
    return [];
  };
  const follow = (guid: string, from: string) => {
    if (keep.has(guid)) return;
    const p = pathOf.get(guid);
    if (!p) {
      missing.push(`${guid} (from ${from})`);
      return;
    }
    keep.set(guid, p);
    for (const g of references(p)) follow(g, p);
  };

  const roots = new Map<string, string>();
  const addRoot = (address: string, guid: string) => {
    const p = pathOf.get(guid);
    if (!p) {
      missing.push(`${guid} (address ${address})`);
      return;
    }
    roots.set(address.replace(/^ScriptableObjects\//, ""), p);
    for (const g of references(p)) follow(g, p);
  };

  for (const [address, guid] of addressOf) {
    if (address.startsWith("ScriptableObjects/Customization/") && !address.startsWith("ScriptableObjects/Customization/Equipment/")) {
      addRoot(address, guid);
    }
  }

  const idsByType = new Map<number, number[]>();
  const collectibles = path.join(assets, "_Project", "StaticData", "ScriptableObjects", "Collectible");
  for (const file of fs.readdirSync(collectibles)) {
    if (!file.endsWith(".asset")) continue;
    const text = fs.readFileSync(path.join(collectibles, file), "utf8");
    const type = Number(/\n  type: (\d+)/.exec(text)?.[1]);
    const id = Number(/\n  id: (-?\d+)/.exec(text)?.[1]);
    if (!DRESSED_TYPES.has(type)) continue;
    if (Number.isFinite(id)) idsByType.set(type, [...(idsByType.get(type) ?? []), id]);
    const icon = /\n  iconAssetName: (.*)\n/.exec(text)?.[1].trim();
    if (!icon) continue;
    const guid = addressOf.get(`Sprites/${icon}`);
    if (guid) addRoot(`Sprites/${icon}`, guid);
  }
  const previous = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")) : undefined;
  const numbers = mergeNumbers(previous?.numbers, idsByType);
  const soIds = (dir: string) => {
    const full = path.join(assets, "_Project", "StaticData", "ScriptableObjects", dir);
    return fs
      .readdirSync(full)
      .filter((f) => f.endsWith(".asset"))
      .map((f) => Number(/\n  id: (-?\d+)/.exec(fs.readFileSync(path.join(full, f), "utf8"))?.[1]))
      .filter(Number.isFinite);
  };
  const emblemNumbers = mergeEmblemNumbers(previous?.emblemNumbers, soIds("EmpireColor"), soIds("EmpireIcon"));

  const client = JSON.parse(fs.readFileSync(path.join(root, "scripts", "mounts-client.json"), "utf8")) as Record<string, ClientPrefab>;
  const { mounts, problems } = resolveMounts({ clone, pathOf, addressOf }, client);
  if (problems.length) throw new Error(`mounts:\n  ${problems.join("\n  ")}`);
  for (const m of mounts) for (const guids of Object.values(m.materials)) for (const g of guids) follow(g, m.prefab);

  const deployablesClient = JSON.parse(fs.readFileSync(path.join(root, "scripts", "deployables-client.json"), "utf8")) as Record<
    string,
    ClientDeployable
  >;
  const deployables = resolveDeployables({ clone, pathOf, addressOf }, deployablesClient);
  if (deployables.problems.length) throw new Error(`deployables:\n  ${deployables.problems.join("\n  ")}`);
  for (const [name, prefab] of Object.entries(deployables.prefabs)) {
    for (const node of prefab.nodes) {
      for (const draw of [...Object.values(node.draws ?? {}), ...(node.draw ? [node.draw] : [])]) {
        for (const g of draw.materials) if (g) follow(g, name);
      }
    }
  }

  for (const p of [RIG, ...Object.values(MOTIONS)]) {
    if (!fs.existsSync(path.join(clone, `${p}.meta`))) throw new Error(`${p} is not in the repository at ${commit}`);
  }
  const emblemFont = pathOf.get(EMBLEM_FONT_GUID);
  if (!emblemFont) throw new Error(`the emblem font ${EMBLEM_FONT_GUID} is not in the repository at ${commit}`);

  // Paths are stored as "<directory index>/<file name>", relative to Assets/, to keep the index small.
  const dirs: string[] = [];
  const dirIndex = new Map<string, number>();
  const pack = (p: string) => {
    const rel = p.replace(/^Assets\//, "");
    const dir = path.posix.dirname(rel);
    let i = dirIndex.get(dir);
    if (i === undefined) {
      i = dirs.length;
      dirs.push(dir);
      dirIndex.set(dir, i);
    }
    return `${i}/${path.posix.basename(rel)}`;
  };
  const sorted = <T>(entries: [string, T][]) => entries.sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const addresses = Object.fromEntries(sorted([...roots].map(([a, p]) => [a, pack(p)])));
  const files = Object.fromEntries(sorted([...keep].map(([g, p]) => [g, pack(p)])));
  // The few textures the game does not repeat (the Fisher's sail lays one pattern on it, clamped): their wrap modes.
  const wraps: Record<string, [number, number]> = {};
  for (const [g, p] of keep) {
    if (!/\.(png|tga|psd|jpe?g|tiff?|exr)$/i.test(p)) continue;
    const meta = read(`${p}.meta`);
    const wrap = (axis: string) => Math.max(0, Number(new RegExp(`\\n\\s+wrap${axis}: (-?\\d+)`).exec(meta)?.[1] ?? 0));
    const [u, v] = [wrap("U"), wrap("V")];
    if (u || v) wraps[g] = [u, v];
  }
  const base = {
    rig: pack(RIG),
    ...Object.fromEntries(Object.entries(MOTIONS).map(([m, p]) => [m, pack(p)])),
    emblemFont: pack(emblemFont),
  };
  const mountEntries = mounts.map((m) => ({
    id: m.collectible,
    fbx: pack(m.fbx),
    position: m.position,
    scale: m.scale,
    materials: m.materials,
    seat: m.seat,
    idle: { ...m.idle, file: pack(m.idle.file) },
    run: { ...m.run, file: pack(m.run.file) },
    springBones: m.springBones,
  }));
  const packPrefab = (p: DeployablePrefab): DeployablePrefab => ({
    ...p,
    nodes: p.nodes.map((n) => ({
      ...n,
      ...(n.fbx ? { fbx: pack(n.fbx) } : {}),
      ...(n.mesh ? { mesh: { ...n.mesh, file: pack(n.mesh.file) } } : {}),
    })),
    ...(p.rocking ? { rocking: { ...p.rocking, idle: pack(p.rocking.idle), sail: pack(p.rocking.sail) } } : {}),
    npcs: p.npcs.map((c) => ({ ...c, clip: { ...c.clip, file: pack(c.clip.file) } })),
  });
  const deployableEntries = {
    prefabs: Object.fromEntries(Object.entries(deployables.prefabs).map(([name, p]) => [name, packPrefab(p)])),
    looks: deployables.looks.map((l) => ({
      ...l,
      ...(l.seat
        ? {
            seat: {
              idle: { ...l.seat.idle, file: pack(l.seat.idle.file) },
              moving: { ...l.seat.moving, file: pack(l.seat.moving.file) },
              movingSpeed: l.seat.movingSpeed,
            },
          }
        : {}),
    })),
  };
  const index = {
    ref: commit,
    base,
    dirs,
    addresses,
    files,
    wraps,
    numbers,
    emblemNumbers,
    mounts: mountEntries,
    deployables: deployableEntries,
  };
  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.writeFileSync(out, JSON.stringify(index) + "\n");

  const kinds = new Map<string, number>();
  for (const p of keep.values()) {
    const ext = path.extname(p).toLowerCase();
    kinds.set(ext, (kinds.get(ext) ?? 0) + 1);
  }
  console.log(`commit ${commit}`);
  console.log(`${roots.size} addresses, ${keep.size} referenced files: ${[...kinds].map(([k, n]) => `${n} ${k}`).join(", ")}`);
  console.log(`link numbers: ${Object.entries(numbers).map(([t, ids]) => `type ${t} ${ids.length}`).join(", ")}`);
  console.log(`emblem numbers: ${emblemNumbers.colors.length} colours, ${emblemNumbers.icons.length} icons and shapes`);
  console.log(`${mounts.length} mounts`);
  console.log(`${deployables.looks.length} boats, carts and caches from ${Object.keys(deployables.prefabs).length} prefabs`);
  console.log(`${(fs.statSync(out).size / 1024).toFixed(0)} KB written to ${path.relative(root, out)}`);
  if (missing.length) console.log(`${missing.length} references not found, e.g.\n  ${missing.slice(0, 8).join("\n  ")}`);
}

main();
