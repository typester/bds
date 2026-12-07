// Fails the build if dist/ holds any file of the game's (models, textures, materials, Unity assets): the page must
// fetch those from the game's repository at runtime, never ship them.

import fs from "node:fs";
import path from "node:path";

const dist = path.resolve(import.meta.dirname, "..", "dist");
const GAME_FILES = /\.(fbx|png|jpe?g|tga|psd|exr|tif|bmp|webp|mat|asset|prefab|meta|shadergraph|anim|controller)$/i;
const offending: string[] = [];

function walk(dir: string) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walk(full);
    else if (GAME_FILES.test(entry.name)) offending.push(path.relative(dist, full));
  }
}

walk(dist);
if (offending.length) {
  console.error(`dist/ holds files that look like the game's assets:\n  ${offending.join("\n  ")}`);
  process.exit(1);
}
console.log("dist/ holds no game asset files");
