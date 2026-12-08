// Reads the subset of Unity's YAML that ScriptableObjects and materials use: block mappings, block sequences
// (also at the parent key's indentation), flow mappings such as {fileID: 0, guid: ..., type: 3}, and [] for an
// empty list. Scalars stay strings, because file IDs pass 2^53.

export type YamlValue = string | YamlValue[] | { [key: string]: YamlValue };
export type YamlMap = { [key: string]: YamlValue };

interface Line {
  indent: number;
  text: string;
}

function logicalLines(text: string): Line[] {
  const lines: Line[] = [];
  let pending: Line | null = null;
  let depth = 0;
  for (const raw of text.split(/\r?\n/)) {
    if (pending) {
      pending.text += " " + raw.trim();
    } else {
      if (!raw.trim() || raw.startsWith("%") || raw.startsWith("---")) continue;
      pending = { indent: raw.length - raw.trimStart().length, text: raw.trim() };
    }
    depth = 0;
    for (const c of pending.text) {
      if (c === "{" || c === "[") depth++;
      else if (c === "}" || c === "]") depth--;
    }
    if (depth <= 0) {
      lines.push(pending);
      pending = null;
    }
  }
  if (pending) lines.push(pending);
  return lines;
}

function splitFlow(body: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (c === "{" || c === "[") depth++;
    else if (c === "}" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      parts.push(body.slice(start, i).trim());
      start = i + 1;
    }
  }
  const last = body.slice(start).trim();
  if (last) parts.push(last);
  return parts;
}

function keyValue(text: string): [string, string] | null {
  const m = /^([^\s:{}[\],][^:]*?):(?:\s+(.*))?$/.exec(text);
  return m ? [m[1], m[2] ?? ""] : null;
}

export function parseScalar(text: string): YamlValue {
  const t = text.trim();
  if (t.startsWith("{") && t.endsWith("}")) {
    const map: YamlMap = {};
    for (const part of splitFlow(t.slice(1, -1))) {
      const kv = keyValue(part);
      if (kv) map[kv[0]] = parseScalar(kv[1]);
    }
    return map;
  }
  if (t.startsWith("[") && t.endsWith("]")) return splitFlow(t.slice(1, -1)).map(parseScalar);
  return t;
}

class Parser {
  private i = 0;
  private readonly lines: Line[];

  constructor(lines: Line[]) {
    this.lines = lines;
  }

  parseBlock(indent: number): YamlValue {
    const line = this.lines[this.i];
    if (!line || line.indent < indent) return "";
    if (line.text.startsWith("- ") || line.text === "-") return this.parseSequence(line.indent);
    return this.parseMapping(line.indent);
  }

  private parseSequence(indent: number): YamlValue[] {
    const items: YamlValue[] = [];
    while (this.i < this.lines.length) {
      const line = this.lines[this.i];
      if (line.indent !== indent || !(line.text.startsWith("- ") || line.text === "-")) break;
      const rest = line.text.slice(1).trimStart();
      const kv = rest.startsWith("{") ? null : keyValue(rest);
      if (kv) {
        // A mapping whose first key shares the dash's line; the rest of its keys sit two columns in.
        this.lines[this.i] = { indent: indent + 2, text: rest };
        items.push(this.parseMapping(indent + 2));
      } else {
        this.i++;
        items.push(rest ? parseScalar(rest) : this.parseBlock(indent + 1));
      }
    }
    return items;
  }

  private parseMapping(indent: number): YamlMap {
    const map: YamlMap = {};
    while (this.i < this.lines.length) {
      const line = this.lines[this.i];
      if (line.indent !== indent || line.text.startsWith("- ")) break;
      const kv = keyValue(line.text);
      this.i++;
      if (!kv) continue;
      const [key, value] = kv;
      if (value) {
        map[key] = parseScalar(value);
        continue;
      }
      const next = this.lines[this.i];
      if (next && (next.indent > indent || (next.indent === indent && next.text.startsWith("- ")))) {
        map[key] = this.parseBlock(next.indent);
      } else {
        map[key] = "";
      }
    }
    return map;
  }
}

/**
 * The top object of the file's document of that type, e.g. "MonoBehaviour" for a ScriptableObject or "Material"
 * for a .mat (which can carry a MonoBehaviour document of its own before the material).
 */
export function parseUnityYaml(text: string, type: string): YamlMap {
  const documents = text.split(/^--- .*$/m);
  for (const doc of documents) {
    const root = new Parser(logicalLines(doc)).parseBlock(0);
    if (typeof root !== "object" || Array.isArray(root)) continue;
    const value = root[type];
    if (value && typeof value === "object" && !Array.isArray(value)) return value;
  }
  return {};
}

export interface UnityDocument {
  classId: number;
  fileId: string;
  type: string;
  value: YamlMap;
  /** A stand-in for an object of a prefab instance: it holds only the source object and the instance. */
  stripped: boolean;
}

/** Every document of a prefab or a controller, with the class and local file ID its "--- !u!<class> &<id>" header gives. */
export function parseUnityDocuments(text: string): UnityDocument[] {
  const out: UnityDocument[] = [];
  const parts = text.split(/^--- !u!(\d+) &(-?\d+)( stripped)?[ \t]*$/m);
  for (let i = 1; i + 3 < parts.length; i += 4) {
    const root = new Parser(logicalLines(parts[i + 3])).parseBlock(0);
    if (typeof root !== "object" || Array.isArray(root)) continue;
    const [type, value] = Object.entries(root)[0] ?? [];
    if (!type || !value || typeof value !== "object" || Array.isArray(value)) continue;
    out.push({ classId: Number(parts[i]), fileId: parts[i + 1], type, value, stripped: parts[i + 2] !== undefined });
  }
  return out;
}

export interface Ref {
  fileID: string;
  guid?: string;
}

export function asRef(value: YamlValue | undefined): Ref | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const fileID = value.fileID;
  if (typeof fileID !== "string" || fileID === "0") return null;
  const guid = typeof value.guid === "string" ? value.guid : undefined;
  return { fileID, guid };
}

export function asList(value: YamlValue | undefined): YamlValue[] {
  return Array.isArray(value) ? value : [];
}

export function asMap(value: YamlValue | undefined): YamlMap {
  return value && typeof value === "object" && !Array.isArray(value) ? value : {};
}

/** Entries of a list of one-key maps, as Unity writes m_TexEnvs, m_Floats and m_Colors. */
export function namedEntries(value: YamlValue | undefined): Map<string, YamlValue> {
  const out = new Map<string, YamlValue>();
  for (const item of asList(value)) {
    for (const [k, v] of Object.entries(asMap(item))) out.set(k, v);
  }
  return out;
}
