// The short links' numbers: a collectible's place in its type's list, from 1 (0 is an empty slot). A list only ever
// grows at its end, and an id that leaves the game keeps its place, so a number never changes meaning and an old link
// keeps working.

export const MAX_PER_TYPE = 36 * 36 - 1;
// The types that share a slot with another (the Mount slot's deployables and their appearances) have half the range
// each (src/game/share.ts).
export const SHARED_TYPES = new Set([14, 23]);

/** One list: the previous list kept as it is, the ids it lacks added at its end in ascending order. */
export function mergeList(previous: number[] | undefined, current: number[], max: number, what: string): number[] {
  const kept = [...(previous ?? [])];
  const known = new Set(kept);
  const added = [...new Set(current)].filter((id) => !known.has(id)).sort((a, b) => a - b);
  const list = [...kept, ...added];
  if (list.length > max) throw new Error(`${what}: ${list.length} ids, more than a two-character link number can hold`);
  return list;
}

export function mergeNumbers(
  previous: Record<string, number[]> | undefined,
  current: Map<number, number[]>,
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const types = new Set<string>([...Object.keys(previous ?? {}), ...[...current.keys()].map(String)]);
  for (const type of [...types].sort((a, b) => Number(a) - Number(b))) {
    const max = SHARED_TYPES.has(Number(type)) ? Math.floor(MAX_PER_TYPE / 2) : MAX_PER_TYPE;
    out[type] = mergeList(previous?.[type], current.get(Number(type)) ?? [], max, `type ${type}`);
  }
  return out;
}

/** The emblem's link numbers: the empire colours (both kinds in one list) and the icons with the shapes. */
export interface EmblemNumbers {
  colors: number[];
  icons: number[];
}

export function mergeEmblemNumbers(previous: EmblemNumbers | undefined, colors: number[], icons: number[]): EmblemNumbers {
  return {
    colors: mergeList(previous?.colors, colors, MAX_PER_TYPE, "empire colours"),
    icons: mergeList(previous?.icons, icons, MAX_PER_TYPE, "empire icons and shapes"),
  };
}
