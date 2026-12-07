import { REPO_REF } from "./repo";

// The game's files, kept in the visitor's own browser (Cache Storage) under the pinned commit, which never changes
// what a URL holds. Cache Storage exists only in a secure context (https, localhost); elsewhere this is plain fetch.

const PREFIX = "dressing-room-";

let opened: Promise<Cache | null> | null = null;

function openCache(): Promise<Cache | null> {
  if (!opened) {
    opened =
      typeof caches === "undefined"
        ? Promise.resolve(null)
        : (async () => {
            const name = PREFIX + REPO_REF;
            for (const key of await caches.keys()) {
              if (key.startsWith(PREFIX) && key !== name) await caches.delete(key);
            }
            return caches.open(name);
          })().catch(() => null);
  }
  return opened;
}

export async function cachedFetch(url: string): Promise<Response> {
  const cache = await openCache();
  const hit = await cache?.match(url);
  if (hit) return hit;
  const response = await fetch(url);
  if (response.ok && cache) await cache.put(url, response.clone()).catch(() => undefined);
  return response;
}
