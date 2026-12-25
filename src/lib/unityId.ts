// The local file ID Unity gives an object it imports from a model: xxHash64 (seed 0) of
// "Type:<class name>-><name><n>" in UTF-8, read as a signed 64-bit integer, n counting the earlier objects of that class
// and name in the file. It holds for an FBX's animation clips and meshes, which controllers and prefabs reference by these
// IDs; the IDs of a model's GameObjects and components follow another scheme.

const MASK = (1n << 64n) - 1n;
const P1 = 11400714785074694791n;
const P2 = 14029467366897019727n;
const P3 = 1609587929392839161n;
const P4 = 9650029242287828579n;
const P5 = 2870177450012600261n;

const rotl = (x: bigint, r: bigint) => ((x << r) | (x >> (64n - r))) & MASK;
const round = (acc: bigint, input: bigint) => (rotl((acc + input * P2) & MASK, 31n) * P1) & MASK;
const merge = (acc: bigint, val: bigint) => (((acc ^ round(0n, val)) * P1) + P4) & MASK;

export function xxh64(data: Uint8Array, seed = 0n): bigint {
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength);
  const n = data.length;
  let p = 0;
  let h: bigint;
  if (n >= 32) {
    let v1 = (seed + P1 + P2) & MASK;
    let v2 = (seed + P2) & MASK;
    let v3 = seed & MASK;
    let v4 = (seed - P1) & MASK;
    for (; p <= n - 32; p += 32) {
      v1 = round(v1, view.getBigUint64(p, true));
      v2 = round(v2, view.getBigUint64(p + 8, true));
      v3 = round(v3, view.getBigUint64(p + 16, true));
      v4 = round(v4, view.getBigUint64(p + 24, true));
    }
    h = (rotl(v1, 1n) + rotl(v2, 7n) + rotl(v3, 12n) + rotl(v4, 18n)) & MASK;
    h = merge(merge(merge(merge(h, v1), v2), v3), v4);
  } else {
    h = (seed + P5) & MASK;
  }
  h = (h + BigInt(n)) & MASK;
  for (; p + 8 <= n; p += 8) {
    h ^= round(0n, view.getBigUint64(p, true));
    h = ((rotl(h, 27n) * P1) + P4) & MASK;
  }
  if (p + 4 <= n) {
    h ^= (BigInt(view.getUint32(p, true)) * P1) & MASK;
    h = ((rotl(h, 23n) * P2) + P3) & MASK;
    p += 4;
  }
  for (; p < n; p++) {
    h ^= (BigInt(data[p]) * P5) & MASK;
    h = (rotl(h, 11n) * P1) & MASK;
  }
  h ^= h >> 33n;
  h = (h * P2) & MASK;
  h ^= h >> 29n;
  h = (h * P3) & MASK;
  h ^= h >> 32n;
  return h;
}

function fileId(type: string, name: string, nth: number): string {
  const h = xxh64(new TextEncoder().encode(`Type:${type}->${name}${nth}`));
  return BigInt.asIntN(64, h).toString();
}

/** The file ID of an FBX's animation clip of that name, as a decimal string like the YAML's. */
export function clipFileId(name: string): string {
  return fileId("AnimationClip", name, 0);
}

/** The file ID of an FBX's nth mesh of that name (0 the first). */
export function meshFileId(name: string, nth: number): string {
  return fileId("Mesh", name, nth);
}
