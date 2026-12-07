import * as THREE from "three";
import { FBXLoader } from "three/addons/loaders/FBXLoader.js";
import { cachedFetch } from "@/lib/assetCache";
import { rawUrl } from "@/lib/repo";

// The FBX files name their authoring textures, which are not where the loader would look; the page textures every
// part from its Unity material instead, so those requests are answered with a blank pixel.
const BLANK_PIXEL =
  "data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";
const fbxManager = new THREE.LoadingManager();
fbxManager.setURLModifier((url) => (/\.fbx$/i.test(url) || /^(data|blob):/.test(url) ? url : BLANK_PIXEL));
const fbxLoader = new FBXLoader(fbxManager);
const fbxCache = new Map<string, Promise<THREE.Group>>();

/** A model of the game's repository, parsed once; userData.unitScale is its UnitScaleFactor (centimetres per unit). */
export function loadFbx(path: string): Promise<THREE.Group> {
  let p = fbxCache.get(path);
  if (!p) {
    const url = rawUrl(path);
    p = cachedFetch(url).then(async (r) => {
      if (!r.ok) throw new Error(`${r.status} for ${path}`);
      const buffer = await r.arrayBuffer();
      const group = fbxLoader.parse(buffer, url.slice(0, url.lastIndexOf("/") + 1));
      group.userData.unitScale = unitScaleOf(buffer);
      return group;
    });
    p.catch(() => fbxCache.delete(path));
    fbxCache.set(path, p);
  }
  return p;
}

/**
 * A binary FBX's GlobalSettings UnitScaleFactor, which Unity applies on import (useFileScale) and FBXLoader does not:
 * the record is the string "UnitScaleFactor", three more strings ("double", "Number", "") and the value, a double.
 */
export function unitScaleOf(buffer: ArrayBuffer): number {
  const bytes = new Uint8Array(buffer);
  const name = new TextEncoder().encode("UnitScaleFactor");
  const view = new DataView(buffer);
  outer: for (let i = 0; i + name.length < bytes.length; i++) {
    for (let k = 0; k < name.length; k++) if (bytes[i + k] !== name[k]) continue outer;
    let p = i + name.length;
    for (let s = 0; s < 3; s++) {
      if (bytes[p] !== 0x53) return 1;
      p += 5 + view.getUint32(p + 1, true);
    }
    return bytes[p] === 0x44 ? view.getFloat64(p + 1, true) : 1;
  }
  return 1;
}
