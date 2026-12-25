import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import * as THREE from "three";
import { describe, expect, it } from "vitest";
import { TYPE, type Collectible } from "@/game/catalog";
import { lookOf, slotOf } from "@/game/slots";
import { decodePsd } from "@/lib/psd";
import { evaluate, parseClip, toAnimationClip } from "@/lib/unityClip";
import { meshFileId } from "@/lib/unityId";
import { parseUnityMesh } from "@/lib/unityMesh";
import { apexAngle, meshNamed, subMeshOrder } from "@/render/deployable";
import { axisTurnOf } from "@/render/fbx";
import { PLAYER_CONTROLLER, resolvePrefab, seatClips, slotAnimations, type ClientDeployable } from "../../scripts/deployables";

// A hand-written miniature of the repository's layout: a boat prefab whose animated root holds an FBX's instance
// (renamed), a crate prefab hung under that instance's root, a vane prefab holding another FBX's instance, and the
// seat; materials, one of them named twice; a rocking controller with its two clips; the player's controller.
function miniatureRepo() {
  const clone = fs.mkdtempSync(path.join(os.tmpdir(), "deployables-"));
  const pathOf = new Map<string, string>();
  const write = (p: string, text: string, guid?: string) => {
    fs.mkdirSync(path.dirname(path.join(clone, p)), { recursive: true });
    fs.writeFileSync(path.join(clone, p), text);
    if (guid) pathOf.set(guid, p);
  };
  const g = (n: number) => n.toString(16).padStart(32, "0");
  write("Assets/Fbx/Boat.fbx", "", g(1));
  write("Assets/Fbx/Boat.fbx.meta", "ModelImporter:\n  meshes:\n    lODScreenPercentages: []\n    globalScale: 15\n  humanDescription:\n    globalScale: 1\n");
  write("Assets/Fbx/Flag.fbx", "", g(2));
  write("Assets/Fbx/Props.fbx", "", g(3));
  write("Assets/Fbx/Props.fbx.meta", "ModelImporter:\n  meshes:\n    globalScale: 1\n");
  write("Assets/Mats/Wood.mat", "", g(11));
  write("Assets/Mats/Sail.mat", "", g(12));
  write("Assets/Mats/A/Rope.mat", "", g(13));
  write("Assets/Mats/B/Rope.mat", "", g(14));
  write("Assets/Anim/Idle.anim", "", g(21));
  write("Assets/Anim/Sail.anim", "", g(22));
  write(
    "Assets/Anim/Rock.controller",
    [
      "--- !u!206 &1",
      "BlendTree:",
      "  m_Childs:",
      `  - m_Motion: {fileID: 7400000, guid: ${g(22)}, type: 2}`,
      "    m_Threshold: 1",
      `  - m_Motion: {fileID: 7400000, guid: ${g(21)}, type: 2}`,
      "    m_Threshold: 0",
    ].join("\n"),
    g(31),
  );
  write(
    "Assets/Prefabs/Vane.prefab",
    [
      "--- !u!1 &100",
      "GameObject:",
      "  m_Name: Vane",
      "--- !u!4 &101",
      "Transform:",
      "  m_GameObject: {fileID: 100}",
      "  m_Father: {fileID: 0}",
      "--- !u!1001 &102",
      "PrefabInstance:",
      "  m_Modification:",
      "    m_TransformParent: {fileID: 101}",
      "    m_Modifications: []",
      `  m_SourcePrefab: {fileID: 100100000, guid: ${g(2)}, type: 3}`,
    ].join("\n"),
    g(42),
  );
  write(
    "Assets/Prefabs/Crate.prefab",
    [
      "--- !u!1 &200",
      "GameObject:",
      "  m_Name: Crate",
      "--- !u!4 &201",
      "Transform:",
      "  m_GameObject: {fileID: 200}",
      "  m_Father: {fileID: 0}",
      "--- !u!1 &210",
      "GameObject:",
      "  m_Name: CrateBox",
      "--- !u!4 &211",
      "Transform:",
      "  m_GameObject: {fileID: 210}",
      "  m_Father: {fileID: 201}",
      "--- !u!33 &212",
      "MeshFilter:",
      "  m_GameObject: {fileID: 210}",
      `  m_Mesh: {fileID: 4300123, guid: ${g(3)}, type: 3}`,
    ].join("\n"),
    g(43),
  );
  write(
    "Assets/Prefabs/Boat.prefab",
    [
      "--- !u!1 &1",
      "GameObject:",
      "  m_Name: Boat",
      "--- !u!4 &2",
      "Transform:",
      "  m_GameObject: {fileID: 1}",
      "  m_Father: {fileID: 0}",
      "--- !u!1 &3",
      "GameObject:",
      "  m_Name: AnimatedRoot",
      "--- !u!4 &4",
      "Transform:",
      "  m_GameObject: {fileID: 3}",
      "  m_Father: {fileID: 2}",
      "--- !u!95 &5",
      "Animator:",
      "  m_GameObject: {fileID: 3}",
      `  m_Controller: {fileID: 9100000, guid: ${g(31)}, type: 2}`,
      "--- !u!1 &6",
      "GameObject:",
      "  m_Name: Slots",
      "--- !u!4 &7",
      "Transform:",
      "  m_GameObject: {fileID: 6}",
      "  m_Father: {fileID: 4}",
      "--- !u!1 &8",
      "GameObject:",
      "  m_Name: Slot1",
      "--- !u!4 &9",
      "Transform:",
      "  m_GameObject: {fileID: 8}",
      "  m_Father: {fileID: 7}",
      "--- !u!1001 &10",
      "PrefabInstance:",
      "  m_Modification:",
      "    m_TransformParent: {fileID: 4}",
      "    m_Modifications:",
      `    - target: {fileID: 919132149155446097, guid: ${g(1)}, type: 3}`,
      "      propertyPath: m_Name",
      "      value: Hull",
      "      objectReference: {fileID: 0}",
      `    - target: {fileID: 555, guid: ${g(1)}, type: 3}`,
      "      propertyPath: m_Materials.Array.data[1]",
      "      value: ",
      `      objectReference: {fileID: 2100000, guid: ${g(14)}, type: 2}`,
      `  m_SourcePrefab: {fileID: 100100000, guid: ${g(1)}, type: 3}`,
      "--- !u!4 &11 stripped",
      "Transform:",
      `  m_CorrespondingSourceObject: {fileID: -8679921383154817045, guid: ${g(1)}, type: 3}`,
      "  m_PrefabInstance: {fileID: 10}",
      "--- !u!1001 &12",
      "PrefabInstance:",
      "  m_Modification:",
      "    m_TransformParent: {fileID: 4}",
      "    m_Modifications: []",
      `  m_SourcePrefab: {fileID: 100100000, guid: ${g(42)}, type: 3}`,
      "--- !u!1001 &13",
      "PrefabInstance:",
      "  m_Modification:",
      "    m_TransformParent: {fileID: 11}",
      "    m_Modifications: []",
      `  m_SourcePrefab: {fileID: 100100000, guid: ${g(43)}, type: 3}`,
    ].join("\n"),
    g(41),
  );
  write(
    PLAYER_CONTROLLER,
    [
      "--- !u!1101 &10",
      "AnimatorStateTransition:",
      "  m_Conditions:",
      "  - m_ConditionMode: 6",
      "    m_ConditionEvent: DeployableStateID",
      "    m_EventTreshold: 1",
      "  m_DstState: {fileID: 20}",
      "--- !u!1102 &20",
      "AnimatorState:",
      "  m_Name: Vehicle-Idle",
      "  m_Speed: 1",
      "  m_Transitions:",
      "  - {fileID: 30}",
      `  m_Motion: {fileID: -111, guid: ${g(51)}, type: 3}`,
      "--- !u!1101 &30",
      "AnimatorStateTransition:",
      "  m_Conditions:",
      "  - m_ConditionMode: 3",
      "    m_ConditionEvent: Forward",
      "    m_EventTreshold: 0.01",
      "  m_DstState: {fileID: 40}",
      "--- !u!1102 &40",
      "AnimatorState:",
      "  m_Name: Vehicle-Pull",
      "  m_Speed: 2",
      `  m_Motion: {fileID: -222, guid: ${g(51)}, type: 3}`,
    ].join("\n"),
  );
  write("Assets/Fbx/Cart.fbx", "", g(51));
  return { clone, pathOf, addressOf: new Map<string, string>() };
}

const node = (name: string, parent: number) => ({ name, parent, p: [0, 0, 0] as [number, number, number], r: [0, 0, 0, 1] as [number, number, number, number], s: [1, 1, 1] as [number, number, number] });

const CLIENT: ClientDeployable = {
  nodes: [
    node("Boat", -1),
    node("AnimatedRoot", 0),
    node("Hull", 1),
    node("Armature", 2),
    node("Sail", 3),
    node("HullMesh", 2),
    node("Crate", 2),
    node("CrateBox", 6),
    node("Vane", 1),
    node("Flag", 8),
    node("FlagMesh", 9),
    node("Slots", 1),
    node("Slot1", 11),
  ],
  renderers: [
    { node: 5, skinned: true, mesh: "HullMesh", counts: [6, 3, 3], center: null, materials: ["Wood", "Rope", "WaterTransparencyMask"] },
    { node: 7, skinned: false, mesh: "CrateBox", counts: [3], center: [1, 2, 3], materials: ["Wood"] },
    { node: 10, skinned: false, mesh: "FlagMesh", counts: [3], center: [0, 0, 0], materials: ["Sail"] },
  ],
  animators: [{ node: 1, controller: "Rock" }],
  seat: 12,
  vanes: [8],
  sails: { bones: [{ node: 4, amplitude: 1, timeOffset: 0 }], displacementMin: [0, 1], displacementMax: [2, 3], frequency: [2, 5], cascades: 1, falloff: 0.8 },
};

describe("resolvePrefab", () => {
  it("joins the build's nodes with the public prefab's by name, the models' own nodes left to their files", () => {
    const repo = miniatureRepo();
    const problems: string[] = [];
    const byName = new Map<string, string[]>();
    for (const [guid, p] of repo.pathOf) if (p.endsWith(".mat")) byName.set(path.basename(p, ".mat"), [...(byName.get(path.basename(p, ".mat")) ?? []), guid]);
    const prefab = resolvePrefab(repo, "Assets/Prefabs/Boat.prefab", CLIENT, byName, problems)!;
    expect(problems).toEqual([]);
    expect(prefab.nodes.map((n) => n.name)).toEqual(["Boat", "AnimatedRoot", "Hull", "Crate", "CrateBox", "Vane", "Flag", "Slots", "Slot1"]);
    const hull = prefab.nodes[2];
    expect(hull.fbx).toBe("Assets/Fbx/Boat.fbx");
    expect(hull.importScale).toBe(15);
    // Rope is named twice; the prefab's own reference picks the one in B. The water mask is left undrawn.
    expect(hull.draws).toEqual({ HullMesh: { materials: [`${"b".padStart(32, "0")}`, `${"e".padStart(32, "0")}`, ""], counts: [6, 3, 3] } });
    expect(prefab.nodes[3].parent).toBe(2);
    expect(prefab.nodes[4].mesh).toEqual({ file: "Assets/Fbx/Props.fbx", name: "CrateBox", center: [1, 2, 3] });
    expect(prefab.nodes[6].fbx).toBe("Assets/Fbx/Flag.fbx");
    expect(prefab.nodes[6].draws).toEqual({ FlagMesh: { materials: [`${"c".padStart(32, "0")}`], counts: [3] } });
    expect(prefab.rocking).toEqual({ node: 1, idle: "Assets/Anim/Idle.anim", sail: "Assets/Anim/Sail.anim" });
    expect(prefab.seat).toBe(8);
    expect(prefab.vanes).toEqual([5]);
    expect(prefab.sails?.bones).toEqual([{ node: 2, bone: "Sail", amplitude: 1, timeOffset: 0 }]);
    fs.rmSync(repo.clone, { recursive: true, force: true });
  });

  it("names a node the public prefab lacks", () => {
    const repo = miniatureRepo();
    const problems: string[] = [];
    const client = { ...CLIENT, nodes: [...CLIENT.nodes.slice(0, 11), node("Mast", 1), node("Slot1", 11)] };
    resolvePrefab(repo, "Assets/Prefabs/Boat.prefab", client, new Map(), problems);
    expect(problems).toContain("Boat.prefab: no public node for /Boat/AnimatedRoot/Mast");
    fs.rmSync(repo.clone, { recursive: true, force: true });
  });

  // A prefab holding one instance of Flag.fbx, its meshes swapped for these of Props.fbx.
  function swapping(ids: string[]) {
    const repo = miniatureRepo();
    const guidOf = (p: string) => [...repo.pathOf].find(([, q]) => q === p)![0];
    fs.writeFileSync(
      path.join(repo.clone, "Assets/Prefabs/Gift.prefab"),
      [
        "--- !u!1 &1",
        "GameObject:",
        "  m_Name: Gift",
        "--- !u!4 &2",
        "Transform:",
        "  m_GameObject: {fileID: 1}",
        "  m_Father: {fileID: 0}",
        "--- !u!1001 &3",
        "PrefabInstance:",
        "  m_Modification:",
        "    m_TransformParent: {fileID: 2}",
        "    m_Modifications:",
        ...ids.flatMap((id, i) => [
          `    - target: {fileID: ${555 + i}, guid: ${guidOf("Assets/Fbx/Flag.fbx")}, type: 3}`,
          "      propertyPath: m_Mesh",
          "      value: ",
          `      objectReference: {fileID: ${id}, guid: ${guidOf("Assets/Fbx/Props.fbx")}, type: 3}`,
        ]),
        `  m_SourcePrefab: {fileID: 100100000, guid: ${guidOf("Assets/Fbx/Flag.fbx")}, type: 3}`,
      ].join("\n"),
    );
    const wood = guidOf("Assets/Mats/Wood.mat");
    const resolve = (nodes: ClientDeployable["nodes"], renderers: ClientDeployable["renderers"]) => {
      const problems: string[] = [];
      const client: ClientDeployable = { nodes, renderers, animators: [], seat: null, vanes: [] };
      const prefab = resolvePrefab(repo, "Assets/Prefabs/Gift.prefab", client, new Map([["Wood", [wood]]]), problems)!;
      expect(problems).toEqual([]);
      fs.rmSync(repo.clone, { recursive: true, force: true });
      return prefab.nodes[1];
    };
    return { resolve, draw: { materials: [wood], counts: [3] } };
  }
  const renderer = (at: number, mesh: string) => ({ node: at, skinned: false, mesh, counts: [3], center: null, materials: ["Wood"] });

  it("draws a one-mesh instance whose mesh the prefab swaps as the other file's, told from its namesake by its ID", () => {
    const { resolve, draw } = swapping([meshFileId("Box", 1)]);
    expect(resolve([node("Gift", -1), node("Flag", 0)], [{ ...renderer(1, "Box"), center: [1, 2, 3] }])).toEqual({
      ...node("Flag", 0),
      mesh: { file: "Assets/Fbx/Props.fbx", name: "Box", nth: 1, center: [1, 2, 3] },
      draw,
    });
  });

  it("draws an instance that swaps every mesh it draws from the other file, and from its own when it swaps only some", () => {
    const nodes = [node("Gift", -1), node("Flag", 0), node("Hull", 1), node("Sail", 1)];
    const all = swapping([meshFileId("Hull", 0), meshFileId("Sail", 0)]);
    expect(all.resolve(nodes, [renderer(2, "Hull"), renderer(3, "Sail")])).toEqual({
      ...node("Flag", 0),
      fbx: "Assets/Fbx/Props.fbx",
      draws: { Hull: all.draw, Sail: all.draw },
    });
    const some = swapping([meshFileId("Hull", 0)]);
    expect(some.resolve(nodes, [renderer(2, "Hull"), renderer(3, "Sail")])).toEqual({
      ...node("Flag", 0),
      fbx: "Assets/Fbx/Flag.fbx",
      draws: { Hull: some.draw, Sail: some.draw },
    });
  });
});

describe("meshNamed", () => {
  it("tells meshes of one name apart by their order in the file, whatever else has it", () => {
    const [first, second] = [new THREE.Mesh(), new THREE.Mesh()];
    const group = new THREE.Group().add(first);
    first.name = second.name = group.name = "c";
    const root = new THREE.Group().add(group, second);
    expect(meshNamed(root, "c", 0)).toBe(first);
    expect(meshNamed(root, "c", 1)).toBe(second);
    expect(meshNamed(root, "c", 2)).toBeNull();
  });
});

describe("seatClips", () => {
  it("follows DeployableStateID to the seat's state, and Forward to the state it moves in at that state's speed", () => {
    const repo = miniatureRepo();
    expect(seatClips(repo, 1)).toEqual({
      idle: { file: "Assets/Fbx/Cart.fbx", id: "-111" },
      moving: { file: "Assets/Fbx/Cart.fbx", id: "-222" },
      movingSpeed: 2,
    });
    expect(seatClips(repo, 1003)).toBeNull();
    fs.rmSync(repo.clone, { recursive: true, force: true });
  });

  it("reads the slots' animations as little-endian integers", () => {
    expect(slotAnimations("eb030000ec030000")).toEqual([1003, 1004]);
    expect(slotAnimations(undefined)).toEqual([]);
  });
});

describe("subMeshOrder", () => {
  it("gives each of the loader's material slots the sub-mesh of the same index count", () => {
    const g = new THREE.BufferGeometry();
    g.addGroup(0, 6, 0);
    g.addGroup(6, 3, 1);
    g.addGroup(9, 6, 0);
    expect(subMeshOrder(g, [3, 12])).toEqual([1, 0]);
    expect(subMeshOrder(g, [12, 3])).toEqual([0, 1]);
    expect(subMeshOrder(g, [5, 7])).toEqual([0, 1]);
  });
});

const CLIP = `%YAML 1.1
--- !u!74 &7400000
AnimationClip:
  m_Name: Test
  m_EulerCurves:
  - curve:
      serializedVersion: 2
      m_Curve:
      - serializedVersion: 3
        time: 0
        value: {x: 0, y: 0, z: 0}
        inSlope: {x: 0, y: 0, z: 0}
        outSlope: {x: 0, y: 0, z: Infinity}
      - serializedVersion: 3
        time: 2
        value: {x: 0, y: 90, z: 10}
        inSlope: {x: 0, y: 0, z: 0}
        outSlope: {x: 0, y: 0, z: 0}
      m_RotationOrder: 4
    path:
  m_PositionCurves:
  - curve:
      serializedVersion: 2
      m_Curve:
      - serializedVersion: 3
        time: 0
        value: {x: 1, y: 0, z: 0}
        inSlope: {x: 0, y: 1, z: 0}
        outSlope: {x: 0, y: 1, z: 0}
      - serializedVersion: 3
        time: 1
        value: {x: 1, y: 1, z: 0}
        inSlope: {x: 0, y: 1, z: 0}
        outSlope: {x: 0, y: 1, z: 0}
    path:
  m_AnimationClipSettings:
    m_StopTime: 2
`;

describe("unity clips", () => {
  it("reads the curves of the animator's own object and evaluates them between keys as Hermite", () => {
    const clip = parseClip(CLIP);
    expect(clip.duration).toBe(2);
    expect(evaluate(clip.position!, 0.5, 1)).toBeCloseTo(0.5);
    expect(evaluate(clip.euler!, 1, 1)).toBeCloseTo(45);
    // An infinite tangent holds the key's value up to the next key.
    expect(evaluate(clip.euler!, 1.9, 2)).toBe(0);
    expect(evaluate(clip.position!, 5, 1)).toBe(1);
  });

  it("samples three.js tracks in three's axes", () => {
    const anim = toAnimationClip(parseClip(CLIP), "test", 2);
    const position = anim.tracks.find((t) => t.name === ".position")!;
    const rotation = anim.tracks.find((t) => t.name === ".quaternion")!;
    expect(Array.from(position.values.slice(0, 3))).toEqual([-1, 0, 0]);
    const last = Array.from(rotation.values.slice(-4));
    expect(last[1]).toBeCloseTo(-Math.SQRT1_2, 2);
    expect(last[3]).toBeCloseTo(Math.SQRT1_2, 2);
  });
});

describe("parseUnityMesh", () => {
  it("reads positions, normals and UVs from the vertex stream, mirrored, with each triangle turned back", () => {
    const vertices = [
      [1, 0, 0, 0, 0, 1, 0, 0],
      [0, 1, 0, 0, 0, 1, 1, 0],
      [0, 0, 1, 0, 0, 1, 0, 1],
    ];
    const data = new DataView(new ArrayBuffer(3 * 32));
    vertices.flat().forEach((v, i) => data.setFloat32(i * 4, v, true));
    const hex = (bytes: Uint8Array) => Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
    const channel = (offset: number, dimension: number) => `    - stream: 0\n      offset: ${offset}\n      format: 0\n      dimension: ${dimension}`;
    const text = [
      "--- !u!43 &4300000",
      "Mesh:",
      "  m_Name: Tri",
      "  m_SubMeshes:",
      "  - serializedVersion: 2",
      "    firstByte: 0",
      "    indexCount: 3",
      "  m_IndexFormat: 0",
      "  m_IndexBuffer: 000001000200",
      "  m_VertexData:",
      "    serializedVersion: 3",
      "    m_VertexCount: 3",
      "    m_Channels:",
      channel(0, 3),
      channel(12, 3),
      channel(0, 0),
      channel(0, 0),
      channel(24, 2),
      `    m_DataSize: ${3 * 32}`,
      `    _typelessdata: ${hex(new Uint8Array(data.buffer))}`,
    ].join("\n");
    const g = parseUnityMesh(text);
    expect(Array.from(g.getAttribute("position").array.slice(0, 3))).toEqual([-1, 0, 0]);
    expect(Array.from(g.getAttribute("uv").array.slice(2, 4))).toEqual([1, 0]);
    expect(Array.from(g.index!.array)).toEqual([0, 2, 1]);
    expect(g.groups).toEqual([{ start: 0, count: 3, materialIndex: 0 }]);
  });
});

describe("apexAngle", () => {
  it("gives the angle between an isosceles triangle's equal sides, as the game's MathUtil does", () => {
    expect(apexAngle(1, 1)).toBeCloseTo(60);
    expect(apexAngle(2, 0)).toBe(0);
    expect(apexAngle(1, Math.SQRT2)).toBeCloseTo(90);
  });
});

describe("decodePsd", () => {
  it("reads the merged image of an RGB file in PackBits, as RGBA rows from the top", () => {
    const bytes: number[] = [];
    const u16 = (v: number) => bytes.push(v >> 8, v & 255);
    const u32 = (v: number) => bytes.push((v >>> 24) & 255, (v >> 16) & 255, (v >> 8) & 255, v & 255);
    bytes.push(0x38, 0x42, 0x50, 0x53);
    u16(1);
    bytes.push(0, 0, 0, 0, 0, 0);
    u16(3);
    u32(1);
    u32(2);
    u16(8);
    u16(3);
    u32(0);
    u32(0);
    u32(0);
    u16(1);
    // One row per channel: a literal run of two bytes (3 bytes), then for blue a repeat run (2 bytes).
    u16(3);
    u16(3);
    u16(2);
    bytes.push(1, 10, 20, 1, 30, 40, 0xff, 50);
    const image = decodePsd(new Uint8Array(bytes).buffer);
    expect([image.width, image.height]).toEqual([2, 1]);
    expect(Array.from(image.data)).toEqual([10, 30, 50, 255, 20, 40, 50, 255]);
  });
});

describe("axisTurnOf", () => {
  const settings = (values: Record<string, number>) => {
    const bytes: number[] = [];
    const str = (s: string) => {
      const b = new TextEncoder().encode(s);
      bytes.push(0x53, b.length, 0, 0, 0, ...b);
    };
    for (const [name, value] of Object.entries(values)) {
      str(name);
      str("int");
      str("Integer");
      str("");
      bytes.push(0x49, ...new Uint8Array(new Int32Array([value]).buffer));
    }
    return new Uint8Array(bytes).buffer;
  };

  it("turns a model written with Z to the back and X to the left half round Y, and leaves the usual axes", () => {
    const back = axisTurnOf(settings({ UpAxis: 1, UpAxisSign: 1, FrontAxis: 2, FrontAxisSign: -1, CoordAxis: 0, CoordAxisSign: -1 }))!;
    expect(Math.abs(back.y)).toBeCloseTo(1);
    expect(axisTurnOf(settings({ UpAxis: 1, UpAxisSign: 1, FrontAxis: 2, FrontAxisSign: 1, CoordAxis: 0, CoordAxisSign: 1 }))).toBeNull();
  });
});

describe("lookOf", () => {
  const collectible = (id: number, type: number): Collectible => ({
    id,
    type,
    name: String(id),
    rarity: 1,
    variant: 0,
    color: "",
    emission: "",
    model: "",
    icon: "",
    tag: "",
    itemDeedId: 0,
    startingLoadout: false,
  });
  // Collectibles of the index: Equous (I), the Navy Clipper appearance, Cart (I), Personal Cache (I), the Trader Stand,
  // Wagon (I) and the Rideable Ox.
  const horse = collectible(2106909126, TYPE.Deployable);
  const clipper = collectible(2146656655, TYPE.DeployableAppearanceOverride);
  const cart = collectible(128, TYPE.Deployable);
  const cache = collectible(790337329, TYPE.Deployable);
  const stand = collectible(139, TYPE.Deployable);
  const wagon = collectible(129, TYPE.Deployable);
  const ox = collectible(1289105478, TYPE.Deployable);
  const catalog = { collectibles: new Map([horse, clipper, cart, cache, stand, wagon, ox].map((c) => [c.id, c])) };

  it("puts each deployable in its kind's slot", () => {
    expect([horse, clipper, cart, cache, stand, wagon, ox].map((c) => slotOf(c)?.key)).toEqual([
      "mount",
      "boat",
      "cart",
      "cache",
      "stand",
      "cart",
      "mount",
    ]);
  });

  it("seats the character in one deployable at most, and sets a cache and a stand down beside any", () => {
    expect([...lookOf(catalog, [horse.id, clipper.id, cache.id, stand.id])]).toEqual([
      ["mount", horse.id],
      ["cache", cache.id],
      ["stand", stand.id],
    ]);
    expect([...lookOf(catalog, [clipper.id, cart.id])]).toEqual([["boat", clipper.id]]);
  });

  it("leaves deployables out of a character's own look", () => {
    expect(lookOf(catalog, [clipper.id, cache.id], false).size).toBe(0);
  });
});
