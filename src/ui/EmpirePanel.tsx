import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { empireOf, firstEmblem, type Emblem, type Empire, type EmpireData } from "@/game/empires";
import { emblemColors, type EmblemAtlas } from "@/render/emblem";
import { EmblemImage, useEmblemAtlas } from "./EmblemImage";

type View = "empires" | "icon" | "shape" | "color1" | "color2";

const VIEWS: [View, string][] = [
  ["empires", "Empires"],
  ["icon", "Icon"],
  ["shape", "Shape"],
  ["color1", "Color 1"],
  ["color2", "Color 2"],
];

/** The cape's grey outside an empire (Cape_Basic_A's base colour). */
const NO_EMPIRE_GREY = "#9f9f9f";

const hex = (argb: number) => `#${(argb & 0xffffff).toString(16).padStart(6, "0")}`;

function EmblemOf({ atlas, data, emblem, size }: { atlas: EmblemAtlas | null; data: EmpireData; emblem: Emblem | null; size: number }) {
  if (!emblem) return <span className="shrink-0 rounded-md" style={{ width: size, height: size, background: NO_EMPIRE_GREY }} />;
  return (
    <EmblemImage
      atlas={atlas}
      shape={data.icons.get(emblem.shape)?.code ?? null}
      icon={data.icons.get(emblem.icon)?.code ?? null}
      colors={emblemColors(data, emblem)}
      size={size}
      className="rounded-md bg-muted"
    />
  );
}

const claims = (n: number) => `${n} claim${n === 1 ? "" : "s"}`;

export function EmpirePanel({
  data,
  failed,
  emblem,
  memberId,
  basedOn,
  onChoose,
  onEdit,
}: {
  data: EmpireData | null;
  failed: boolean;
  emblem: Emblem | null;
  /** The loaded character's empire. */
  memberId: number | null;
  /** The empire an edited emblem started from. */
  basedOn: Empire | null;
  onChoose: (empire: Empire | null) => void;
  onEdit: (emblem: Emblem) => void;
}) {
  const atlas = useEmblemAtlas();
  const [view, setView] = useState<View>("empires");
  const [query, setQuery] = useState("");
  const list = useRef<HTMLUListElement>(null);
  const current = data ? empireOf(data, emblem) : null;

  const empires = useMemo(() => {
    const q = query.trim().toLowerCase();
    return (data?.empires ?? []).filter((e) => !q || e.name.toLowerCase().includes(q));
  }, [data, query]);

  // Opened on the empire chosen: the list starts scrolled to it.
  useEffect(() => {
    const ul = list.current;
    const row = ul?.querySelector<HTMLElement>("[data-selected=true]");
    if (!ul || !row) return;
    ul.scrollTop += row.getBoundingClientRect().top - ul.getBoundingClientRect().top - (ul.clientHeight - row.clientHeight) / 2;
  }, [view, data]);

  if (!data) {
    return <p className="px-3 py-6 text-center text-sm text-muted-foreground">{failed ? "The empires could not be reached" : "Loading…"}</p>;
  }

  const edit = (part: keyof Emblem, id: number) => onEdit({ ...(emblem ?? firstEmblem(data)), [part]: id });
  const tile = (key: number, selected: boolean, onClick: () => void, inner: ReactNode, label: string) => (
    <button
      key={key}
      type="button"
      aria-label={label}
      aria-pressed={selected}
      onClick={onClick}
      className={`grid aspect-square place-items-center rounded-md bg-card p-[3px] transition-colors hover:bg-accent ${selected ? "ring-2 ring-primary" : ""}`}
    >
      {inner}
    </button>
  );
  const grid = (tiles: ReactNode[]) => (
    <div className="min-h-0 flex-1 overflow-y-auto p-3">
      <div className="grid grid-cols-8 gap-1">{tiles}</div>
    </div>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <ToggleGroup
          size="sm"
          spacing={1}
          value={[view]}
          onValueChange={(value) => {
            const [picked] = value as View[];
            if (picked) setView(picked);
          }}
        >
          {VIEWS.map(([v, label]) => (
            <ToggleGroupItem key={v} value={v} className="px-1.5">
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        {view === "empires" ? (
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
            <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="pl-8" />
          </div>
        ) : (
          <div className="flex items-center gap-3">
            <EmblemOf atlas={atlas} data={data} emblem={emblem} size={40} />
            <span className="min-w-0">
              <span className="block truncate text-sm font-medium">{emblem ? (current?.name ?? "Custom") : "No empire"}</span>
              <span className="block truncate text-xs text-muted-foreground">
                {current ? claims(current.claims) : emblem && basedOn ? `From ${basedOn.name}` : ""}
              </span>
            </span>
          </div>
        )}
      </div>

      {view === "empires" && (
        <ul ref={list} className="min-h-0 flex-1 overflow-y-auto p-2">
          {!query.trim() && (
            <li>
              <button
                type="button"
                data-selected={!emblem}
                onClick={() => onChoose(null)}
                className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent ${!emblem ? "bg-accent ring-1 ring-primary/60" : ""}`}
              >
                <EmblemOf atlas={atlas} data={data} emblem={null} size={40} />
                <span className="min-w-0 flex-1 truncate text-sm">No empire</span>
              </button>
            </li>
          )}
          {empires.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">None</li>}
          {empires.map((e) => {
            const selected = e === current;
            return (
              <li key={e.id}>
                <button
                  type="button"
                  data-selected={selected}
                  onClick={() => onChoose(e)}
                  className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent ${selected ? "bg-accent ring-1 ring-primary/60" : ""}`}
                >
                  <EmblemOf atlas={atlas} data={data} emblem={e.emblem} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-sm">{e.name}</span>
                    <span className="flex items-center gap-1.5 text-xs">
                      <span className="text-muted-foreground">{claims(e.claims)}</span>
                      {e.id === memberId && <span className="rounded bg-emerald-500/15 px-1 text-emerald-300">Member</span>}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}

      {view === "icon" &&
        grid(
          data.iconList.map((i) =>
            tile(i.id, emblem?.icon === i.id, () => edit("icon", i.id), <EmblemImage atlas={atlas} shape={i.code} size={32} />, `Icon ${i.id}`),
          ),
        )}
      {view === "shape" &&
        grid(
          data.shapeList.map((i) =>
            tile(i.id, emblem?.shape === i.id, () => edit("shape", i.id), <EmblemImage atlas={atlas} shape={i.code} size={32} />, `Shape ${i.id}`),
          ),
        )}
      {view === "color1" &&
        grid(
          data.color1s.map((c) =>
            tile(
              c.id,
              emblem?.color1 === c.id,
              () => edit("color1", c.id),
              <span className="size-full rounded" style={{ background: hex(c.argb) }} />,
              `Color ${hex(c.argb)}`,
            ),
          ),
        )}
      {view === "color2" &&
        grid(
          data.color2s.map((c) =>
            tile(
              c.id,
              emblem?.color2 === c.id,
              () => edit("color2", c.id),
              <span className="grid size-full place-items-center rounded" style={{ background: hex(c.argb2 ?? 0) }}>
                <span className="size-1/2 rounded-sm" style={{ background: hex(c.argb) }} />
              </span>,
              `Color ${hex(c.argb)} on ${hex(c.argb2 ?? 0)}`,
            ),
          ),
        )}
    </div>
  );
}

