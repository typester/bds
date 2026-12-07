import { useEffect, useRef, useState } from "react";
import { Link2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadCatalog, loadPlayer, type Catalog, type Collectible, type Player } from "@/game/catalog";
import { dress } from "@/game/dress";
import { SLOTS, wearable } from "@/game/slots";
import type { Character } from "@/render/character";
import type { Viewer } from "@/render/viewer";
import { ItemList } from "@/ui/ItemList";
import { Stage } from "@/ui/Stage";
import { WearingPanel } from "@/ui/WearingPanel";

type Wearing = Map<number, number>;

const SLOT_TYPES = new Set(SLOTS.map((s) => s.type));

/** One collectible per type, the first given winning, as the game builds a look. */
function lookOf(catalog: Catalog, ids: Iterable<number>): Wearing {
  const look: Wearing = new Map();
  for (const id of ids) {
    const c = catalog.collectibles.get(id);
    if (c && SLOT_TYPES.has(c.type) && wearable(c) && !look.has(c.type)) look.set(c.type, c.id);
  }
  return look;
}

function starterLook(catalog: Catalog): Wearing {
  const starters = [...catalog.collectibles.values()].filter((c) => c.startingLoadout).sort((a, b) => a.id - b.id);
  return lookOf(catalog, starters.map((c) => c.id));
}

function hashParams(): URLSearchParams {
  return new URLSearchParams(location.hash.slice(1));
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

type Lookup = "idle" | "loading" | "notFound" | "failed";

const LOOKUP_TEXT: Record<Lookup, string> = {
  idle: "",
  loading: "Loading…",
  notFound: "No character by that name",
  failed: "The game's data could not be reached",
};

export function App() {
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stage, setStage] = useState<{ viewer: Viewer; character: Character } | null>(null);
  const [player, setPlayer] = useState<Player | null>(null);
  const [lookup, setLookup] = useState<Lookup>("idle");
  const [name, setName] = useState(() => hashParams().get("c") ?? "");
  const [wearing, setWearing] = useState<Wearing | null>(null);
  const [slotKey, setSlotKey] = useState("torso");
  const [busy, setBusy] = useState(true);
  const [copied, setCopied] = useState(false);
  const framed = useRef(false);

  async function loadByName(who: string, override: Wearing | null, cat: Catalog) {
    setLookup("loading");
    let found: Player | null;
    try {
      found = await loadPlayer(who, cat);
    } catch {
      setLookup("failed");
      setWearing((prev) => override ?? prev ?? starterLook(cat));
      return;
    }
    if (!found) {
      setLookup("notFound");
      setWearing((prev) => override ?? prev ?? starterLook(cat));
      return;
    }
    setPlayer(found);
    setName(found.name);
    setLookup("idle");
    setWearing(override ?? lookOf(cat, found.look));
  }

  useEffect(() => {
    loadCatalog().then(
      (cat) => {
        setCatalog(cat);
        const params = hashParams();
        const who = params.get("c");
        const ids = params.get("w");
        const fromUrl = ids ? lookOf(cat, ids.split(",").map(Number)) : null;
        if (who) void loadByName(who, fromUrl, cat);
        else setWearing(fromUrl ?? starterLook(cat));
      },
      (e) => setError(`The game's data could not be reached: ${message(e)}`),
    );
  }, []);

  useEffect(() => {
    if (!stage || !catalog || !wearing) return;
    let current = true;
    setBusy(true);
    const look = new Map<number, Collectible>();
    for (const [type, id] of wearing) {
      const c = catalog.collectibles.get(id);
      if (c) look.set(type, c);
    }
    dress(stage.character, catalog, look).then(
      () => {
        if (!current) return;
        if (!framed.current) {
          stage.viewer.frameCharacter();
          framed.current = true;
        }
        setBusy(false);
      },
      (e) => {
        if (!current) return;
        setError(`A model could not be loaded: ${message(e)}`);
        setBusy(false);
      },
    );
    return () => {
      current = false;
    };
  }, [stage, catalog, wearing]);

  useEffect(() => {
    if (!wearing) return;
    const params = new URLSearchParams();
    if (player) params.set("c", player.name);
    params.set("w", [...wearing.values()].join(","));
    history.replaceState(null, "", `#${params.toString().replaceAll("%2C", ",")}`);
  }, [wearing, player]);

  const slot = SLOTS.find((s) => s.key === slotKey) ?? SLOTS[0];

  function wear(item: Collectible) {
    setWearing((prev) => new Map(prev ?? []).set(item.type, item.id));
  }

  function remove(type: number) {
    setWearing((prev) => {
      const next = new Map(prev ?? []);
      next.delete(type);
      return next;
    });
  }

  function reset() {
    if (!catalog) return;
    setWearing(player ? lookOf(catalog, player.look) : starterLook(catalog));
  }

  async function copyLink() {
    await navigator.clipboard.writeText(location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  return (
    <div className="flex h-full flex-col">
      <header className="flex min-h-12 shrink-0 flex-wrap items-center gap-x-3 gap-y-2 border-b border-border bg-panel px-4 py-2">
        <span className="font-semibold tracking-tight">Dressing Room</span>
        <form
          className="flex items-center gap-2 md:ml-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (catalog && name.trim()) void loadByName(name.trim(), null, catalog);
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Character name" className="w-44" />
          <Button type="submit" variant="secondary" disabled={!catalog || lookup === "loading"}>
            Load
          </Button>
        </form>
        {LOOKUP_TEXT[lookup] && <span className="text-xs text-muted-foreground">{LOOKUP_TEXT[lookup]}</span>}
        <div className="ml-auto flex items-center gap-2">
          <Button variant="outline" onClick={reset} disabled={!catalog}>
            <RotateCcw />
            Reset
          </Button>
          <Button variant="outline" onClick={() => void copyLink()}>
            <Link2 />
            {copied ? "Copied" : "Copy link"}
          </Button>
        </div>
      </header>

      <div className="grid min-h-0 flex-1 grid-cols-1 md:grid-cols-[320px_minmax(0,1fr)_260px]">
        <aside className="order-2 flex min-h-[60vh] flex-col border-border bg-panel md:order-1 md:min-h-0 md:border-r">
          <div className="grid grid-cols-3 gap-1 border-b border-border p-2">
            {SLOTS.map((s) => (
              <button
                key={s.key}
                type="button"
                onClick={() => setSlotKey(s.key)}
                className={`rounded-md px-2 py-1.5 text-sm transition-colors ${
                  s.key === slot.key ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
                }`}
              >
                {s.label}
              </button>
            ))}
          </div>
          {catalog && (
            <ItemList
              catalog={catalog}
              type={slot.type}
              wornId={wearing?.get(slot.type)}
              owned={player?.owned ?? null}
              onWear={wear}
            />
          )}
        </aside>

        <main className="relative order-1 h-[55vh] bg-stage md:order-2 md:h-auto">
          <Stage
            onReady={(viewer, character) => {
              if (import.meta.env.DEV) Object.assign(window, { viewer });
              setStage({ viewer, character });
            }}
            onError={(e) => setError(`The character could not be loaded: ${message(e)}`)}
          />
          {(busy || !catalog) && !error && (
            <span className="pointer-events-none absolute top-3 right-3 rounded-md bg-black/40 px-2 py-1 text-xs text-muted-foreground">
              Loading…
            </span>
          )}
          {error && (
            <div className="absolute inset-x-4 top-4 mx-auto max-w-md rounded-lg border border-border bg-card p-3 text-sm">{error}</div>
          )}
        </main>

        <aside className="order-3 overflow-y-auto border-border bg-panel md:border-l">
          {catalog && wearing && (
            <WearingPanel catalog={catalog} wearing={wearing} selected={slot.key} onSelect={setSlotKey} onRemove={remove} />
          )}
        </aside>
      </div>

      <footer className="shrink-0 border-t border-border px-4 py-1.5 text-[11px] text-muted-foreground">
        Based on BitCraft assets by Clockwork Labs, loaded from{" "}
        <a className="underline-offset-2 hover:underline" href="https://github.com/clockworklabs/BitCraftPublic">
          clockworklabs/BitCraftPublic
        </a>
        . Not affiliated with Clockwork Labs.
      </footer>
    </div>
  );
}
