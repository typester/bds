// Builds src/generated/index.json: which file of the game's public repository each cosmetic needs.
// It holds references only (addresses, GUIDs, paths); the page fetches the files themselves at runtime.
//
//   node scripts/build-index.ts [ref]     (ref defaults to master; the index records the commit it resolved to)

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { mergeNumbers } from "./numbering.ts";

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
];

// The collectible types this page dresses (collectible_desc.collectible_type tags).
const DRESSED_TYPES = new Set([1, 2, 3, 4, 6, 8, 9, 10, 11, 12, 13, 16, 18, 24, 25]);

const RIG = "Assets/_Project/StaticAssets/FBXs/Character/PlayerCharGeneric_VisualRig.fbx";
// The clips the game's player animator plays standing, walking and running (PlayerCharacterAnimatorController's Idle
// state, Walk_BlendTree, and Run_BlendTree at normal and at high speed).
const TRAVERSAL = "Assets/_Project/StaticAssets/FBXs/Character/PlayerCharGeneric_Animations_Traversal";
const MOTIONS = {
  idle: `${TRAVERSAL}/PlayerChar_Idle.fbx`,
  walk: `${TRAVERSAL}/PlayerChar_Walk.fbx`,
  run: `${TRAVERSAL}/PlayerChar_Run_Default.fbx`,
  fastRun: `${TRAVERSAL}/PlayerChar_Run_Fast.fbx`,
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
// graphs; the last two are the flag and fallback shaders' base textures.
const LIVE_TEXTURES = ["MainTex", "Mask_R_Emission", "Texture2D_4e230a29ff8a4480b312afa2ee6020df", "_BaseMap", "_BaseTexture"];

function materialReferences(text: string): string[] {
  const refs: string[] = [];
  for (const name of LIVE_TEXTURES) {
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
  const previous = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, "utf8")).numbers : undefined;
  const numbers = mergeNumbers(previous, idsByType);

  for (const p of [RIG, ...Object.values(MOTIONS)]) {
    if (!fs.existsSync(path.join(clone, `${p}.meta`))) throw new Error(`${p} is not in the repository at ${commit}`);
  }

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
  const base = { rig: pack(RIG), ...Object.fromEntries(Object.entries(MOTIONS).map(([m, p]) => [m, pack(p)])) };
  const index = { ref: commit, base, dirs, addresses, files, numbers };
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
  console.log(`${(fs.statSync(out).size / 1024).toFixed(0)} KB written to ${path.relative(root, out)}`);
  if (missing.length) console.log(`${missing.length} references not found, e.g.\n  ${missing.slice(0, 8).join("\n  ")}`);
}

main();
