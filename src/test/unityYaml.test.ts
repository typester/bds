import { describe, expect, it } from "vitest";
import { asList, asMap, asRef, namedEntries, parseUnityYaml } from "@/lib/unityYaml";

// Hand-written in the shape of Unity's files; the game's own files are never copied into this repository.
const MATERIAL = `%YAML 1.1
%TAG !u! tag:unity3d.com,2011:
--- !u!114 &-1234
MonoBehaviour:
  m_Name:
  version: 7
--- !u!21 &2100000
Material:
  serializedVersion: 8
  m_Name: Example
  m_Shader: {fileID: -6465566751694194690, guid: 0123456789abcdef0123456789abcdef,
    type: 3}
  m_ValidKeywords:
  - _ALPHATEST_ON
  m_InvalidKeywords: []
  m_SavedProperties:
    serializedVersion: 3
    m_TexEnvs:
    - MainTex:
        m_Texture: {fileID: 2800000, guid: aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa, type: 3}
        m_Scale: {x: 1, y: 1}
        m_Offset: {x: 0, y: 0}
    - Mask_R_Emission:
        m_Texture: {fileID: 0}
    m_Floats:
    - Toon_Ramp_Offset: 0.6
    - _Ambient: 0.25
    m_Colors:
    - _Color: {r: 0.5, g: 0.5, b: 0.5, a: 1}
`;

const PART = `%YAML 1.1
--- !u!114 &11400000
MonoBehaviour:
  m_Script: {fileID: 11500000, guid: 4c7040776cf03f249b343dcce658defb, type: 3}
  m_Name: Torso_Example
  mesh: {fileID: -2797811918949345379, guid: bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb, type: 3}
  materialVariants:
  - clothingMaterials:
    - {fileID: 2100000, guid: cccccccccccccccccccccccccccccccc, type: 2}
  - clothingMaterials:
    - {fileID: 2100000, guid: dddddddddddddddddddddddddddddddd, type: 2}
    - {fileID: 2100000, guid: eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee, type: 2}
  variants: []
  showsSkin: 1
  fullMesh: {fileID: 5085063122352912698, guid: ffffffffffffffffffffffffffffffff,
    type: 3}
`;

describe("parseUnityYaml", () => {
  it("reads the Material document, not the MonoBehaviour before it", () => {
    const mat = parseUnityYaml(MATERIAL, "Material");
    expect(mat.m_Name).toBe("Example");
    expect(asRef(mat.m_Shader)).toEqual({ fileID: "-6465566751694194690", guid: "0123456789abcdef0123456789abcdef" });
    const props = asMap(mat.m_SavedProperties);
    const tex = namedEntries(props.m_TexEnvs);
    expect(asRef(asMap(tex.get("MainTex")).m_Texture)?.guid).toBe("aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa");
    expect(asRef(asMap(tex.get("Mask_R_Emission")).m_Texture)).toBeNull();
    expect(namedEntries(props.m_Floats).get("Toon_Ramp_Offset")).toBe("0.6");
    expect(namedEntries(props.m_Colors).get("_Color")).toEqual({ r: "0.5", g: "0.5", b: "0.5", a: "1" });
    expect(asList(mat.m_ValidKeywords)).toEqual(["_ALPHATEST_ON"]);
  });

  it("reads lists at the parent key's indentation and keeps file IDs exact", () => {
    const so = parseUnityYaml(PART, "MonoBehaviour");
    expect(asRef(so.mesh)?.fileID).toBe("-2797811918949345379");
    const variants = asList(so.materialVariants).map((v) => asList(asMap(v).clothingMaterials).map((m) => asRef(m)?.guid));
    expect(variants).toEqual([
      ["cccccccccccccccccccccccccccccccc"],
      ["dddddddddddddddddddddddddddddddd", "eeeeeeeeeeeeeeeeeeeeeeeeeeeeeeee"],
    ]);
    expect(so.showsSkin).toBe("1");
    expect(asList(so.variants)).toEqual([]);
    expect(asRef(so.fullMesh)?.guid).toBe("ffffffffffffffffffffffffffffffff");
  });

  it("returns an empty object when the file has no document of that type", () => {
    expect(parseUnityYaml(PART, "Material")).toEqual({});
  });
});
