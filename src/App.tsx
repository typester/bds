import { useEffect, useRef, useState } from "react";
import { Check, Link2, RotateCcw } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { loadCatalog, loadPlayer, TYPE, type Catalog, type Collectible, type Player } from "@/game/catalog";
import { dress } from "@/game/dress";
import { empireOf, loadEmpires, type Emblem, type Empire, type EmpireData } from "@/game/empires";
import { decodeOutfit, encodeOutfit, type EmblemMark } from "@/game/share";
import { deployableKind, EMPIRE_KEY, lookOf, RIDE_SLOTS, slotOf, SLOTS, type RideKind, type Wearing } from "@/game/slots";
import { deployableOf, mountOf } from "@/lib/repo";
import type { Character } from "@/render/character";
import { emblemPaint } from "@/render/emblem";
import type { StageMotion, Viewer } from "@/render/viewer";
import { EmpirePanel } from "@/ui/EmpirePanel";
import { ItemList } from "@/ui/ItemList";
import { MotionPicker } from "@/ui/MotionPicker";
import { SlotPicker } from "@/ui/SlotPicker";
import { Stage } from "@/ui/Stage";
import { WearingPanel } from "@/ui/WearingPanel";

function starterLook(catalog: Catalog): Wearing {
  const starters = [...catalog.collectibles.values()].filter((c) => c.startingLoadout).sort((a, b) => a.id - b.id);
  return lookOf(catalog, starters.map((c) => c.id), false);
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
  const [empires, setEmpires] = useState<EmpireData | null>(null);
  const [empiresFailed, setEmpiresFailed] = useState(false);
  const [emblem, setEmblem] = useState<Emblem | null>(null);
  const [basedOn, setBasedOn] = useState<Empire | null>(null);
  // An empire a link names, until the empires have arrived and its emblem is known.
  const [linkEmpire, setLinkEmpire] = useState<number | null>(null);
  const [slotKey, setSlotKey] = useState("torso");
  const [tab, setTab] = useState<"items" | "wearing">("items");
  const [busy, setBusy] = useState(true);
  const [copied, setCopied] = useState(false);
  const [motion, setMotion] = useState<StageMotion>("idle");
  const [pendingMotion, setPendingMotion] = useState<StageMotion | null>(null);
  const [rideLoading, setRideLoading] = useState(false);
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
    setEmblem(found.empire?.emblem ?? null);
    setBasedOn(null);
    setLinkEmpire(null);
  }

  useEffect(() => {
    loadCatalog().then(
      (cat) => {
        setCatalog(cat);
        const outfit = decodeOutfit(location.hash.slice(1));
        setWearing(outfit ? lookOf(cat, outfit.ids) : starterLook(cat));
        setEmblem(outfit?.emblem ?? null);
        setLinkEmpire(outfit?.empireId ?? null);
      },
      (e) => setError(`The game's data could not be reached: ${message(e)}`),
    );
    loadEmpires().then(setEmpires, () => setEmpiresFailed(true));
  }, []);

  useEffect(() => {
    if (!empires || linkEmpire === null) return;
    setEmblem(empires.empires.find((e) => e.id === linkEmpire)?.emblem ?? null);
    setLinkEmpire(null);
  }, [empires, linkEmpire]);

  useEffect(() => {
    if (!stage) return;
    if (!emblem || !empires) {
      stage.character.setEmblem(null);
      return;
    }
    let current = true;
    emblemPaint(empires, emblem).then(
      (paint) => current && stage.character.setEmblem(paint),
      (e) => current && setError(`The empire's emblem could not be loaded: ${message(e)}`),
    );
    return () => {
      current = false;
    };
  }, [stage, emblem, empires]);

  useEffect(() => {
    if (!stage || !catalog || !wearing) return;
    let current = true;
    setBusy(true);
    const look = new Map<number, Collectible>();
    for (const id of wearing.values()) {
      const c = catalog.collectibles.get(id);
      if (c && !deployableKind(c)) look.set(c.type, c);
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

  const rideKind = RIDE_SLOTS.find((k) => wearing?.has(k)) ?? null;
  const rideId = rideKind ? wearing?.get(rideKind) : undefined;
  const cacheId = wearing?.get("cache");
  const standId = wearing?.get("stand");

  useEffect(() => {
    if (!stage) return;
    let current = true;
    setRideLoading(true);
    const def = rideId === undefined ? null : (mountOf(rideId) ?? deployableOf(rideId));
    stage.viewer.setRide(def).then(
      () => current && setRideLoading(false),
      (e) => {
        if (!current) return;
        setError(`The ${rideKind ?? "mount"} could not be loaded: ${message(e)}`);
        setRideLoading(false);
      },
    );
    return () => {
      current = false;
    };
  }, [stage, rideId]);

  useEffect(() => {
    if (!stage) return;
    stage.viewer
      .setBeside("cache", cacheId === undefined ? null : deployableOf(cacheId))
      .catch((e) => setError(`The cache could not be loaded: ${message(e)}`));
  }, [stage, cacheId]);

  useEffect(() => {
    if (!stage) return;
    stage.viewer
      .setBeside("stand", standId === undefined ? null : deployableOf(standId))
      .catch((e) => setError(`The stand could not be loaded: ${message(e)}`));
  }, [stage, standId]);

  // Riding, the character only rests or moves: the stage plays the move for Walk and Fast run, and the buttons say so.
  useEffect(() => {
    if (rideKind && (motion === "walk" || motion === "fastRun")) setMotion("run");
  }, [rideKind, motion]);

  useEffect(() => {
    if (!wearing) return;
    const empire = emblem && empires ? empireOf(empires, emblem) : null;
    const mark: EmblemMark =
      linkEmpire !== null ? { empireId: linkEmpire } : empire ? { empireId: empire.id } : emblem ? { emblem } : null;
    history.replaceState(null, "", `#${encodeOutfit(wearing.values(), mark)}`);
  }, [wearing, emblem, empires, linkEmpire]);

  const slot = SLOTS.find((s) => s.key === slotKey) ?? SLOTS[0];

  /** Puts a collectible on its slot; boarding a mount, a boat or a cart leaves the one ridden before. */
  function wear(item: Collectible) {
    const target = slotOf(item);
    if (!target) return;
    setWearing((prev) => {
      const next = new Map(prev ?? []);
      if (RIDE_SLOTS.includes(target.key as RideKind)) for (const k of RIDE_SLOTS) next.delete(k);
      return next.set(target.key, item.id);
    });
  }

  function remove(key: string) {
    setWearing((prev) => {
      const next = new Map(prev ?? []);
      next.delete(key);
      return next;
    });
  }

  function reset() {
    if (!catalog) return;
    setWearing(player ? lookOf(catalog, player.look, false) : starterLook(catalog));
    setEmblem(player?.empire?.emblem ?? null);
    setBasedOn(null);
    setLinkEmpire(null);
  }

  /** An emblem shows on a cape only: choosing one with no cape on puts on the Empire Cape, the game's plain one. */
  function wearCapeIfNone() {
    if (!catalog || wearing?.has("cape")) return;
    const cape = [...catalog.collectibles.values()].find((c) => c.type === TYPE.ClothesCape && c.model === "Cape_Basic A");
    if (cape) wear(cape);
  }

  function chooseEmpire(empire: Empire | null) {
    setEmblem(empire?.emblem ?? null);
    setBasedOn(empire);
    setLinkEmpire(null);
    if (empire) wearCapeIfNone();
  }

  function editEmblem(next: Emblem) {
    const from = empires ? empireOf(empires, emblem) : null;
    if (from) setBasedOn(from);
    setEmblem(next);
    setLinkEmpire(null);
    wearCapeIfNone();
  }

  const emblemName = emblem ? ((empires && empireOf(empires, emblem)?.name) ?? "Custom") : null;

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
          {stage && <MotionPicker playing={motion} pending={pendingMotion} ride={rideKind} onSelect={play} />}
          {LOOKUP_TEXT[lookup] && (
            <span className="pointer-events-none absolute top-3 left-3 rounded-md bg-black/40 px-2 py-1 text-xs text-muted-foreground">
              {LOOKUP_TEXT[lookup]}
            </span>
          )}
          {(busy || rideLoading || !catalog) && !error && (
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
          <SlotPicker selected={slotKey === EMPIRE_KEY ? EMPIRE_KEY : slot.key} onSelect={setSlotKey} />
          {slotKey === EMPIRE_KEY ? (
            <EmpirePanel
              data={empires}
              failed={empiresFailed}
              emblem={emblem}
              memberId={player?.empire?.id ?? null}
              basedOn={basedOn}
              onChoose={chooseEmpire}
              onEdit={editEmblem}
            />
          ) : (
            catalog && (
              <ItemList
                catalog={catalog}
                slot={slot}
                wornId={wearing?.get(slot.key)}
                owned={player?.owned ?? null}
                onWear={wear}
              />
            )
          )}
        </aside>

        <aside
          className={`${tab === "wearing" ? "block" : "hidden"} min-h-0 flex-1 overflow-y-auto bg-panel md:order-3 md:block md:border-l md:border-border`}
        >
          {catalog && wearing && (
            <WearingPanel
              catalog={catalog}
              wearing={wearing}
              empire={emblemName}
              onRemoveEmblem={() => chooseEmpire(null)}
              selected={slotKey === EMPIRE_KEY ? EMPIRE_KEY : slot.key}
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
