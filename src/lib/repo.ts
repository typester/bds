import rawIndex from "@/generated/index.json";
import { cachedFetch } from "./assetCache";

interface Index {
  ref: string;
  base: { rig: string; idle: string; walk: string; run: string; fastRun: string };
  dirs: string[];
  addresses: Record<string, string>;
  files: Record<string, string>;
  numbers: Record<string, number[]>;
}

const index = rawIndex as Index;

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
