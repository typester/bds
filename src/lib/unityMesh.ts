import * as THREE from "three";
import { asList, asMap, parseUnityYaml } from "./unityYaml";

// A Unity Mesh asset (.asset, YAML), as the combined models are kept (Svim's chest): its positions, normals and first
// UVs from the vertex streams, its index buffer and its sub-meshes as groups. Unity's axes are left-handed, so X is
// mirrored and each triangle's winding turned back.

// VertexAttributeFormat sizes in bytes: Float32, Float16, UNorm8, SNorm8, UNorm16, SNorm16, UInt8, SInt8, UInt16,
// SInt16, UInt32, SInt32.
const FORMAT_SIZE = [4, 2, 1, 1, 2, 2, 1, 1, 2, 2, 4, 4];
const POSITION = 0;
const NORMAL = 1;
const UV0 = 4;

function hexBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length >> 1);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(hex.substr(i * 2, 2), 16);
  return out;
}

interface Channel {
  stream: number;
  offset: number;
  format: number;
  dimension: number;
}

export function parseUnityMesh(text: string): THREE.BufferGeometry {
  const mesh = parseUnityYaml(text, "Mesh");
  const vertexData = asMap(mesh.m_VertexData);
  const count = Number(vertexData.m_VertexCount);
  const channels: Channel[] = asList(vertexData.m_Channels)
    .map(asMap)
    .map((c) => ({ stream: Number(c.stream), offset: Number(c.offset), format: Number(c.format), dimension: Number(c.dimension) & 0xf }));
  const data = hexBytes(String(vertexData._typelessdata ?? ""));
  const view = new DataView(data.buffer);

  // Each stream holds its channels interleaved; streams follow one another, each starting on 16 bytes.
  const strides = [0, 0, 0, 0];
  for (const c of channels) {
    if (c.dimension) strides[c.stream] = Math.max(strides[c.stream], c.offset + FORMAT_SIZE[c.format] * c.dimension);
  }
  const starts: number[] = [];
  let offset = 0;
  for (const stride of strides) {
    starts.push(offset);
    offset = Math.ceil((offset + stride * count) / 16) * 16;
  }

  const read = (index: number): Float32Array | null => {
    const c = channels[index];
    if (!c?.dimension) return null;
    if (c.format !== 0 && c.format !== 1) throw new Error(`A mesh channel in format ${c.format}`);
    const out = new Float32Array(count * c.dimension);
    for (let v = 0; v < count; v++) {
      const base = starts[c.stream] + v * strides[c.stream] + c.offset;
      for (let d = 0; d < c.dimension; d++) {
        out[v * c.dimension + d] =
          c.format === 0 ? view.getFloat32(base + d * 4, true) : THREE.DataUtils.fromHalfFloat(view.getUint16(base + d * 2, true));
      }
    }
    return out;
  };

  const geometry = new THREE.BufferGeometry();
  const position = read(POSITION);
  if (!position) throw new Error("A mesh with no positions");
  for (let v = 0; v < count; v++) position[v * 3] = -position[v * 3];
  geometry.setAttribute("position", new THREE.BufferAttribute(position, 3));
  const normal = read(NORMAL);
  if (normal) {
    for (let v = 0; v < count; v++) normal[v * 3] = -normal[v * 3];
    geometry.setAttribute("normal", new THREE.BufferAttribute(normal, 3));
  }
  const uv = read(UV0);
  if (uv) geometry.setAttribute("uv", new THREE.BufferAttribute(uv, 2));

  const wide = mesh.m_IndexFormat === "1";
  const indexBytes = hexBytes(String(mesh.m_IndexBuffer ?? ""));
  const indexView = new DataView(indexBytes.buffer);
  const indices = new Uint32Array(indexBytes.length / (wide ? 4 : 2));
  for (let i = 0; i < indices.length; i++) indices[i] = wide ? indexView.getUint32(i * 4, true) : indexView.getUint16(i * 2, true);
  for (let i = 0; i + 2 < indices.length; i += 3) [indices[i + 1], indices[i + 2]] = [indices[i + 2], indices[i + 1]];
  geometry.setIndex(new THREE.BufferAttribute(indices, 1));
  asList(mesh.m_SubMeshes)
    .map(asMap)
    .forEach((s, i) => geometry.addGroup(Number(s.firstByte) / (wide ? 4 : 2), Number(s.indexCount), i));
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return geometry;
}
