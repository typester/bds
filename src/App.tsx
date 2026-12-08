import { useEffect, useRef, useState } from "react";
import { Check, Link2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadCatalog, loadPlayer, TYPE, type Catalog, type Collectible, type Player } from "@/game/catalog";
import { dress } from "@/game/dress";
import { decodeOutfit, encodeOutfit } from "@/game/share";
import { isMountType, SLOTS, slotOfType, typesOf, wearable } from "@/game/slots";
import { mountOf } from "@/lib/repo";
import type { Character } from "@/render/character";
import type { StageMotion, Viewer } from "@/render/viewer";
import { ItemList } from "@/ui/ItemList";
import { MotionPicker } from "@/ui/MotionPicker";
import { SlotPicker } from "@/ui/SlotPicker";
import { Stage } from "@/ui/Stage";
import { WearingPanel } from "@/ui/WearingPanel";

type Wearing = Map<number, number>;

const SLOT_TYPES = new Set(SLOTS.flatMap(typesOf));

/**
 * One collectible per slot, the first given winning, as the game builds a look. A character's own look never seats it
 * on a mount (`mounts` false): the game draws mounts apart from the character.
 */
function lookOf(catalog: Catalog, ids: Iterable<number>, mounts = true): Wearing {
  const look: Wearing = new Map();
  for (const id of ids) {
    const c = catalog.collectibles.get(id);
    if (!c || !SLOT_TYPES.has(c.type) || !wearable(c) || (!mounts && isMountType(c.type))) continue;
    if (typesOf(slotOfType(c.type)!).some((t) => look.has(t))) continue;
    look.set(c.type, c.id);
  }
  return look;
}

function starterLook(catalog: Catalog): Wearing {
  const starters = [...catalog.collectibles.values()].filter((c) => c.startingLoadout).sort((a, b) => a.id - b.id);
  return lookOf(catalog, starters.map((c) => c.id), false);
}

/** The worn collectible of a slot, of whichever of its types. */
function wornIn(wearing: Wearing | null, types: number[]): number | undefined {
  return types.map((t) => wearing?.get(t)).find((x) => x !== undefined);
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
  const [name, setName] = useState("");
  const [wearing, setWearing] = useState<Wearing | null>(null);
  const [slotKey, setSlotKey] = useState("torso");
  const [tab, setTab] = useState<"items" | "wearing">("items");
  const [busy, setBusy] = useState(true);
  const [copied, setCopied] = useState(false);
  const [motion, setMotion] = useState<StageMotion>("idle");
  const [pendingMotion, setPendingMotion] = useState<StageMotion | null>(null);
  const [mountLoading, setMountLoading] = useState(false);
  const motionRequest = useRef(0);
  const framed = useRef(false);

  async function loadByName(who: string, cat: Catalog) {
    setLookup("loading");
    let found: Player | null;
    try {
      found = await loadPlayer(who, cat);
    } catch {
      setLookup("failed");
      return;
    }
    if (!found) {
      setLookup("notFound");
      return;
    }
    setPlayer(found);
    setName(found.name);
    setLookup("idle");
    setWearing(lookOf(cat, found.look, false));
  }

  useEffect(() => {
    loadCatalog().then(
      (cat) => {
        setCatalog(cat);
        const ids = decodeOutfit(location.hash.slice(1));
        setWearing(ids ? lookOf(cat, ids) : starterLook(cat));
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

  const mountId = wornIn(wearing, [TYPE.DeployableAppearanceOverride, TYPE.Deployable]);
  const mounted = mountId !== undefined;

  useEffect(() => {
    if (!stage) return;
    let current = true;
    setMountLoading(true);
    stage.viewer.setMount(mountId !== undefined ? mountOf(mountId) : null).then(
      () => current && setMountLoading(false),
      (e) => {
        if (!current) return;
        setError(`The mount could not be loaded: ${message(e)}`);
        setMountLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [stage, mountId]);

  // A mount only idles or runs: the stage plays its run for Walk and Fast run, and the buttons say Run.
  useEffect(() => {
    if (mounted && (motion === "walk" || motion === "fastRun")) setMotion("run");
  }, [mounted, motion]);

  useEffect(() => {
    if (wearing) history.replaceState(null, "", `#${encodeOutfit(wearing)}`);
  }, [wearing]);

  const slot = SLOTS.find((s) => s.key === slotKey) ?? SLOTS[0];

  function wear(item: Collectible) {
    setWearing((prev) => {
      const next = new Map(prev ?? []);
      for (const t of typesOf(slotOfType(item.type)!)) next.delete(t);
      return next.set(item.type, item.id);
    });
  }

  /** Empties the slot of that type, of all its types. */
  function remove(type: number) {
    setWearing((prev) => {
      const next = new Map(prev ?? []);
      for (const t of typesOf(slotOfType(type)!)) next.delete(t);
      return next;
    });
  }

  function reset() {
    if (!catalog) return;
    setWearing(player ? lookOf(catalog, player.look, false) : starterLook(catalog));
  }

  function play(next: StageMotion) {
    if (!stage) return;
    const request = ++motionRequest.current;
    setPendingMotion(next);
    stage.viewer.setMotion(next).then(
      () => {
        if (request !== motionRequest.current) return;
        setMotion(next);
        setPendingMotion(null);
      },
      (e) => {
        if (request !== motionRequest.current) return;
        setPendingMotion(null);
        setError(`An animation could not be loaded: ${message(e)}`);
      },
    );
  }

  async function copyLink() {
    await navigator.clipboard.writeText(location.href);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  }

  const lookupFailed = lookup === "notFound" || lookup === "failed";

  return (
    <div className="flex h-dvh flex-col">
      <header className="flex shrink-0 items-center gap-2 border-b border-border bg-panel px-3 py-2 md:gap-3 md:px-4">
        <span className="hidden items-baseline gap-2 md:flex">
          <span className="font-semibold tracking-tight">BDS</span>
          <span className="text-xs text-muted-foreground">Dressing simulator for BitCraft</span>
        </span>
        <form
          className="flex min-w-0 flex-1 items-center gap-2 md:ml-4 md:flex-none"
          onSubmit={(e) => {
            e.preventDefault();
            if (catalog && name.trim()) void loadByName(name.trim(), catalog);
          }}
        >
          <Input
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              if (lookupFailed) setLookup("idle");
            }}
            placeholder="Character name"
            aria-invalid={lookupFailed || undefined}
            className="min-w-0 flex-1 md:w-44 md:flex-none"
          />
          <Button type="submit" variant="secondary" disabled={!catalog || lookup === "loading"}>
            Load
          </Button>
        </form>
        <div className="ml-auto flex shrink-0 items-center gap-1.5 md:gap-2">
          <Button variant="outline" onClick={reset} disabled={!catalog} aria-label="Reset">
            <RotateCcw />
            <span className="hidden md:inline">Reset</span>
          </Button>
          <Button variant="outline" onClick={() => void copyLink()} aria-label="Copy link">
            {copied ? <Check /> : <Link2 />}
            <span className="hidden md:inline">{copied ? "Copied" : "Copy link"}</span>
          </Button>
        </div>
      </header>

      <div className="flex min-h-0 flex-1 flex-col md:grid md:grid-cols-[320px_minmax(0,1fr)_260px] md:grid-rows-[minmax(0,1fr)]">
        <main className="relative h-[45dvh] shrink-0 bg-stage md:order-2 md:h-auto">
          <Stage
            onReady={(viewer, character) => {
              if (import.meta.env.DEV) Object.assign(window, { viewer });
              setStage({ viewer, character });
            }}
            onError={(e) => setError(`The character could not be loaded: ${message(e)}`)}
          />
          {stage && <MotionPicker playing={motion} pending={pendingMotion} mounted={mounted} onSelect={play} />}
          {LOOKUP_TEXT[lookup] && (
            <span className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/40 px-2 py-1 text-xs text-muted-foreground">
              {LOOKUP_TEXT[lookup]}
            </span>
          )}
          {(busy || mountLoading || !catalog) && !error && (
            <span className="pointer-events-none absolute top-3 right-3 rounded-md bg-black/40 px-2 py-1 text-xs text-muted-foreground">
              Loading…
            </span>
          )}
          {error && (
            <div className="absolute inset-x-4 top-12 mx-auto max-w-md rounded-lg border border-border bg-card p-3 text-sm">{error}</div>
          )}
        </main>

        <div className="flex shrink-0 border-b border-border bg-panel md:hidden">
          {(["items", "wearing"] as const).map((t) => (
            <button
              key={t}
              type="button"
              onClick={() => setTab(t)}
              className={`h-10 flex-1 text-sm transition-colors ${
                tab === t ? "border-b-2 border-primary text-foreground" : "border-b-2 border-transparent text-muted-foreground"
              }`}
            >
              {t === "items" ? "Items" : "Wearing"}
            </button>
          ))}
        </div>

        <aside
          className={`${tab === "items" ? "flex" : "hidden"} min-h-0 flex-1 flex-col bg-panel md:order-1 md:flex md:border-r md:border-border`}
        >
          <SlotPicker selected={slot.key} onSelect={setSlotKey} />
          {catalog && (
            <ItemList
              catalog={catalog}
              slot={slot}
              wornId={wornIn(wearing, typesOf(slot))}
              owned={player?.owned ?? null}
              onWear={wear}
            />
          )}
        </aside>

        <aside
          className={`${tab === "wearing" ? "block" : "hidden"} min-h-0 flex-1 overflow-y-auto bg-panel md:order-3 md:block md:border-l md:border-border`}
        >
          {catalog && wearing && (
            <WearingPanel
              catalog={catalog}
              wearing={wearing}
              selected={slot.key}
              onSelect={(key) => {
                setSlotKey(key);
                setTab("items");
              }}
              onRemove={remove}
            />
          )}
        </aside>
      </div>

      <footer className="shrink-0 border-t border-border px-3 py-1 text-[10px] leading-snug text-muted-foreground md:px-4 md:py-1.5 md:text-[11px]">
        Based on BitCraft assets by Clockwork Labs, loaded from{" "}
        <a className="underline-offset-2 hover:underline" href="https://github.com/clockworklabs/BitCraftPublic">
          clockworklabs/BitCraftPublic
        </a>
        . Not affiliated with Clockwork Labs.{" "}
        <a className="underline underline-offset-2" href="/about" target="_blank" rel="noopener">
          About
        </a>
      </footer>
    </div>
  );
}
