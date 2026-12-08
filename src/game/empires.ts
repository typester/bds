import { emblemLinkNumbers } from "@/lib/repo";
import { readCache, writeCache } from "./cache";
import { query, type Row } from "./relay";

/** An empire's emblem as the game keeps it (empire_emblem_state): its icon, its shape and its two colours, by id. */
export interface Emblem {
  icon: number;
  shape: number;
  color1: number;
  color2: number;
}

/** An empire colour: ARGB words. Colour 1's have no second shade; colour 2's dark shade is the cape's cloth. */
export interface EmpireColor {
  id: number;
  argb: number;
  argb2: number | null;
}

/** An icon or a shape: the character of the game's emblem font it stands for. */
export interface EmpireIcon {
  id: number;
  code: number;
  shape: boolean;
}

export interface Empire {
  id: number;
  name: string;
  claims: number;
  emblem: Emblem;
}

export interface EmpireData {
  /** Every empire, by name. */
  empires: Empire[];
  colors: Map<number, EmpireColor>;
  icons: Map<number, EmpireIcon>;
  /** The choices of the game's emblem editor, in its order: colours by hue, icons and shapes as the table lists them. */
  color1s: EmpireColor[];
  color2s: EmpireColor[];
  iconList: EmpireIcon[];
  shapeList: EmpireIcon[];
}

interface CachedEmpires {
  empires: Empire[];
  colors: EmpireColor[];
  icons: EmpireIcon[];
}

const EMPIRES_KEY = "empires-v1";
const EMPIRES_MAX_AGE = 24 * 3600 * 1000;

/** "ú" or "u00FA", as StaticDataHelper.UnicodeStringToChar reads empire_icon_desc.icon_unicode. */
export function parseIconCode(value: string): number | null {
  const m = /^\\?u([0-9a-fA-F]{1,6})$/.exec(value.trim());
  return m ? parseInt(m[1], 16) : null;
}

function optional(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  if (Array.isArray(value)) return Number(value[0]) === 0 ? Number(value[1]) : null;
  if (typeof value === "object") return "some" in value ? Number((value as { some: unknown }).some) : null;
  return Number(value);
}

// bitcraftsync spells the numbered columns color_1_id, color_2_id and color_2_argb; bitjita, by the module's schema,
// color1_id, color2_id and color2_argb.
export function toEmblem(r: Row): Emblem {
  return {
    icon: Number(r.icon_id),
    shape: Number(r.shape_id),
    color1: Number(r.color_1_id ?? r.color1_id),
    color2: Number(r.color_2_id ?? r.color2_id),
  };
}

export function readEmpireTables(t: Record<string, Row[]>): CachedEmpires {
  const emblems = new Map((t.empire_emblem_state ?? []).map((r) => [Number(r.entity_id), toEmblem(r)]));
  const empires: Empire[] = [];
  for (const r of t.empire_state ?? []) {
    const emblem = emblems.get(Number(r.entity_id));
    // Some names start with a tab or end with a space, which would sort them apart from the rest.
    const name = String(r.name ?? "").trim();
    if (emblem) empires.push({ id: Number(r.entity_id), name, claims: Number(r.num_claims ?? 0), emblem });
  }
  const colors = (t.empire_color_desc ?? []).map((r) => ({
    id: Number(r.id),
    argb: Number(r.color_argb),
    argb2: optional(r.color_2_argb ?? r.color2_argb),
  }));
  const icons: EmpireIcon[] = [];
  for (const r of t.empire_icon_desc ?? []) {
    const code = parseIconCode(String(r.icon_unicode ?? ""));
    if (code !== null) icons.push({ id: Number(r.id), code, shape: r.is_shape === true });
  }
  return { empires, colors, icons };
}

/** Unity's Color.RGBToHSV hue, by which the game's editor orders the colours. */
export function hueOf(argb: number): number {
  const r = ((argb >>> 16) & 255) / 255;
  const g = ((argb >>> 8) & 255) / 255;
  const b = (argb & 255) / 255;
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? (g - b) / d : max === g ? 2 + (b - r) / d : 4 + (r - g) / d;
  return ((h / 6) % 1 + 1) % 1;
}

export function toEmpireData(data: CachedEmpires): EmpireData {
  const byHue = (a: EmpireColor, b: EmpireColor) => hueOf(a.argb) - hueOf(b.argb);
  return {
    empires: [...data.empires].sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" })),
    colors: new Map(data.colors.map((c) => [c.id, c])),
    icons: new Map(data.icons.map((i) => [i.id, i])),
    color1s: data.colors.filter((c) => c.argb2 === null).sort(byHue),
    color2s: data.colors.filter((c) => c.argb2 !== null).sort(byHue),
    iconList: data.icons.filter((i) => !i.shape),
    shapeList: data.icons.filter((i) => i.shape),
  };
}

/** The empires, their emblems and the emblem editor's choices, kept in IndexedDB for a day. */
export async function loadEmpires(): Promise<EmpireData> {
  let data = await readCache<CachedEmpires>(EMPIRES_KEY, EMPIRES_MAX_AGE);
  if (!data) {
    data = readEmpireTables(
      await query("idc-global", [
        "SELECT * FROM empire_state",
        "SELECT * FROM empire_emblem_state",
        "SELECT * FROM empire_color_desc",
        "SELECT * FROM empire_icon_desc",
      ]),
    );
    void writeCache(EMPIRES_KEY, data);
  }
  return toEmpireData(data);
}

export function sameEmblem(a: Emblem | null, b: Emblem | null): boolean {
  if (!a || !b) return a === b;
  return a.icon === b.icon && a.shape === b.shape && a.color1 === b.color1 && a.color2 === b.color2;
}

/** The empire that has this emblem: every empire's is its own, so at most one does. */
export function empireOf(data: EmpireData, emblem: Emblem | null): Empire | null {
  return emblem ? (data.empires.find((e) => sameEmblem(e.emblem, emblem)) ?? null) : null;
}

/** Whether the four ids are among the game's choices, colour 1 and 2 and icon and shape each of their kind. */
export function validEmblem(data: EmpireData, e: Emblem): boolean {
  const c1 = data.colors.get(e.color1);
  const c2 = data.colors.get(e.color2);
  const icon = data.icons.get(e.icon);
  const shape = data.icons.get(e.shape);
  return !!c1 && c1.argb2 === null && !!c2 && c2.argb2 !== null && !!icon && !icon.shape && !!shape && shape.shape;
}

/** An emblem started from nothing: the first choice of each of the editor's lists. */
export function firstEmblem(data: EmpireData): Emblem {
  return { icon: data.iconList[0].id, shape: data.shapeList[0].id, color1: data.color1s[0].id, color2: data.color2s[0].id };
}

/** Link numbers of an emblem's four ids (colour 1, colour 2, shape, icon), or null if one has none. */
export function emblemNumbers(e: Emblem, numbersOf = emblemLinkNumbers): [number, number, number, number] | null {
  const colors = numbersOf("colors");
  const icons = numbersOf("icons");
  const n = [colors.indexOf(e.color1), colors.indexOf(e.color2), icons.indexOf(e.shape), icons.indexOf(e.icon)].map((i) => i + 1);
  return n.every((x) => x > 0) ? (n as [number, number, number, number]) : null;
}

/** The emblem four link numbers name, or null if one is empty or unknown. */
export function emblemFromNumbers(n: number[], numbersOf = emblemLinkNumbers): Emblem | null {
  const colors = numbersOf("colors");
  const icons = numbersOf("icons");
  const [c1, c2, shape, icon] = [colors[n[0] - 1], colors[n[1] - 1], icons[n[2] - 1], icons[n[3] - 1]];
  return [c1, c2, shape, icon].every((x) => x !== undefined) ? { color1: c1, color2: c2, shape, icon } : null;
}
