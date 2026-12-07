// The short links' numbers: a collectible's place in its type's list, from 1 (0 is an empty slot). A list only ever
// grows at its end, and an id that leaves the game keeps its place, so a number never changes meaning and an old link
// keeps working.

export const MAX_PER_TYPE = 36 * 36 - 1;

export function mergeNumbers(
  previous: Record<string, number[]> | undefined,
  current: Map<number, number[]>,
): Record<string, number[]> {
  const out: Record<string, number[]> = {};
  const types = new Set<string>([...Object.keys(previous ?? {}), ...[...current.keys()].map(String)]);
  for (const type of [...types].sort((a, b) => Number(a) - Number(b))) {
    const kept = [...(previous?.[type] ?? [])];
    const known = new Set(kept);
    const added = [...(current.get(Number(type)) ?? [])].filter((id) => !known.has(id)).sort((a, b) => a - b);
    const list = [...kept, ...added];
    if (list.length > MAX_PER_TYPE) {
      throw new Error(`type ${type} has ${list.length} collectibles, more than a two-character link number can hold`);
    }
    out[type] = list;
  }
  return out;
}
