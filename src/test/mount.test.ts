import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { clipFileId } from "@/lib/unityId";
import { parseUnityDocuments } from "@/lib/unityYaml";
import { unitScaleOf } from "@/render/fbx";
import { resolveMounts, type ClientPrefab } from "../../scripts/mounts";

describe("clipFileId", () => {
  it("gives the IDs the game's player controller references its clips by", () => {
    expect(clipFileId("IDLE")).toBe("2126459665172807778");
    expect(clipFileId("WALK")).toBe("864546719200000708");
    expect(clipFileId("RUN_DEFAULT")).toBe("5052070064779149687");
    expect(clipFileId("RUN_FAST")).toBe("-6637790631399880162");
  });
});

describe("unitScaleOf", () => {
  it("reads the double after the UnitScaleFactor string record's three strings", () => {
    const parts: number[] = [];
    const str = (s: string) => {
      parts.push(0x53, s.length, 0, 0, 0, ...new TextEncoder().encode(s));
    };
    parts.push(...new TextEncoder().encode("xx"));
    str("UnitScaleFactor");
    str("double");
    str("Number");
    str("");
    const value = new Uint8Array(new Float64Array([100]).buffer);
    parts.push(0x44, ...value);
    expect(unitScaleOf(new Uint8Array(parts).buffer)).toBe(100);
    expect(unitScaleOf(new TextEncoder().encode("no settings").buffer as ArrayBuffer)).toBe(1);
  });
});

describe("parseUnityDocuments", () => {
  it("reads each document with its class and file ID, stripped ones too", () => {
    const docs = parseUnityDocuments(
      [
        "%YAML 1.1",
        "--- !u!1001 &100",
        "PrefabInstance:",
        "  m_SourcePrefab: {fileID: 100100000, guid: aaa, type: 3}",
        "--- !u!4 &-200 stripped",
        "Transform:",
        "  m_PrefabInstance: {fileID: 100}",
      ].join("\n"),
    );
    expect(docs.map((d) => [d.classId, d.fileId, d.type])).toEqual([
      [1001, "100", "PrefabInstance"],
      [4, "-200", "Transform"],
    ]);
  });
});

// A hand-written miniature of the repository's layout: an appearance whose prefab is a variant of a base prefab that
// holds the model, a controller with a Locomotion blend tree, and the client table naming the materials.
function miniatureRepo() {
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), "mounts-"));
  const files: Record<string, string> = {};
  const write = (p: string, text: string, guid?: string) => {
    fs.mkdirSync(path.dirname(path.join(clone, p)), { recursive: true });
    fs.writeFileSync(path.join(clone, p), text);
    if (guid) files[guid] = p;
  };
  const so = "Assets/_Project/StaticData/ScriptableObjects";
  write(`${so}/Collectible/Collectible_Skin.asset`, "--- !u!114 &1\nMonoBehaviour:\n  id: 777\n  type: 23\n");
  write(`${so}/Collectible/Collectible_Skin.asset.meta`, "fileFormatVersion: 2\nguid: c0000000000000000000000000000001\n");
  write(`${so}/Deployable/Deployable_None.asset`, "--- !u!114 &1\nMonoBehaviour:\n  deployableName: None\n");
  write(
    `${so}/DeployableAppearanceOverride/Skin.asset`,
    "--- !u!114 &1\nMonoBehaviour:\n  collectible: {fileID: 11400000, guid: c0000000000000000000000000000001, type: 2}\n  modelAddress: Vehicles/Skin\n",
  );
  write("Assets/Fbx/Animal.fbx", "", "f0000000000000000000000000000001");
  write("Assets/Fbx/Animal_Idle.fbx", "", "f0000000000000000000000000000002");
  write("Assets/Fbx/Animal_Run.fbx", "", "f0000000000000000000000000000003");
  write("Assets/Materials/Animal_Skin.mat", "", "m0000000000000000000000000000001");
  write("Assets/Materials/Saddle.mat", "", "m0000000000000000000000000000002");
  write(
    "Assets/Fbx/Animal.controller",
    [
      "--- !u!1102 &10",
      "AnimatorState:",
      "  m_Name: Locomotion",
      "  m_Motion: {fileID: 20}",
      "--- !u!206 &20",
      "BlendTree:",
      "  m_Childs:",
      "  - m_Motion: {fileID: 333, guid: f0000000000000000000000000000003, type: 3}",
      "    m_Threshold: 1",
      "  - m_Motion: {fileID: -222, guid: f0000000000000000000000000000002, type: 3}",
      "    m_Threshold: 0",
    ].join("\n"),
    "a0000000000000000000000000000001",
  );
  write(
    "Assets/Prefabs/Base.prefab",
    [
      "--- !u!1001 &1",
      "PrefabInstance:",
      "  m_Modification:",
      "    m_Modifications:",
      "    - target: {fileID: -8679921383154817045, guid: f0000000000000000000000000000001, type: 3}",
      "      propertyPath: m_LocalScale.x",
      "      value: 3.5",
      "      objectReference: {fileID: 0}",
      "    - target: {fileID: -8679921383154817045, guid: f0000000000000000000000000000001, type: 3}",
      "      propertyPath: m_LocalPosition.z",
      "      value: -1.18",
      "      objectReference: {fileID: 0}",
      "    - target: {fileID: 5866666021909216657, guid: f0000000000000000000000000000001, type: 3}",
      "      propertyPath: m_Controller",
      "      value: ",
      "      objectReference: {fileID: 9100000, guid: a0000000000000000000000000000001, type: 2}",
      "  m_SourcePrefab: {fileID: 100100000, guid: f0000000000000000000000000000001, type: 3}",
    ].join("\n"),
    "p0000000000000000000000000000001",
  );
  write(
    "Assets/Prefabs/Skin.prefab",
    ["--- !u!1001 &1", "PrefabInstance:", "  m_SourcePrefab: {fileID: 100100000, guid: p0000000000000000000000000000001, type: 3}"].join("\n"),
    "p0000000000000000000000000000002",
  );
  const pathOf = new Map(Object.entries(files));
  const addressOf = new Map([["Prefabs/Vehicles/Skin", "p0000000000000000000000000000002"]]);
  return { clone, pathOf, addressOf };
}

describe("resolveMounts", () => {
  it("follows a variant to its base prefab's model and controller, and names the materials from the client table", () => {
    const repo = miniatureRepo();
    const client: Record<string, ClientPrefab> = {
      "Skin.prefab": { materials: { Animal: ["Animal_Skin"], Saddle: ["Saddle"] }, seat: "DEF-Saddle", springBones: [] },
    };
    const { mounts, problems } = resolveMounts(repo, client);
    expect(problems).toEqual([]);
    expect(mounts).toHaveLength(1);
    const [m] = mounts;
    expect(m.collectible).toBe(777);
    expect(m.fbx).toBe("Assets/Fbx/Animal.fbx");
    expect(m.position).toEqual([0, 0, -1.18]);
    expect(m.scale).toBe(3.5);
    expect(m.materials).toEqual({ Animal: ["m0000000000000000000000000000001"], Saddle: ["m0000000000000000000000000000002"] });
    expect(m.idle).toEqual({ file: "Assets/Fbx/Animal_Idle.fbx", id: "-222" });
    expect(m.run).toEqual({ file: "Assets/Fbx/Animal_Run.fbx", id: "333" });
    fs.rmSync(repo.clone, { recursive: true, force: true });
  });

  it("refuses a spring chain that sets what springBone.ts does not port", () => {
    const repo = miniatureRepo();
    const spring = {
      roots: ["DEF-EarBase.L"],
      updateRate: 30,
      updateMode: 0,
      damping: 0.5,
      elasticity: 0.3,
      stiffness: 0.6,
      inert: 0.7,
      friction: 1,
      radius: 0.1,
      endLength: 0,
      blendWeight: 1,
      endOffset: [0, 0, 0],
      gravity: [0, -9.8, 0],
      force: [0, 0, 0],
    };
    const client: Record<string, ClientPrefab> = {
      "Skin.prefab": { materials: { Animal: ["Animal_Skin"], Saddle: ["Saddle"] }, seat: "DEF-Saddle", springBones: [spring] },
    };
    expect(resolveMounts(repo, client).problems).toEqual([
      "Skin.prefab: a spring chain uses update mode 0, gravity, which springBone.ts does not port",
    ]);
    fs.rmSync(repo.clone, { recursive: true, force: true });
  });
});
