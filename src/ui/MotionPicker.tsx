import type { RideKind } from "@/game/slots";
import type { StageMotion } from "@/render/viewer";

const MOTIONS: { key: StageMotion; label: string }[] = [
  { key: "idle", label: "Idle" },
  { key: "walk", label: "Walk" },
  { key: "run", label: "Run" },
  { key: "fastRun", label: "Fast run" },
];

// Riding, the character only rests or moves: a mount runs, a boat sails, a cart is pulled.
const MOVING_LABEL: Record<RideKind, string> = { mount: "Run", boat: "Sail", cart: "Pull" };

/** The motions, one row over the stage's bottom-left corner; the one whose clip is on its way pulses. */
export function MotionPicker({
  playing,
  pending,
  ride,
  onSelect,
}: {
  playing: StageMotion;
  pending: StageMotion | null;
  ride: RideKind | null;
  onSelect: (motion: StageMotion) => void;
}) {
  const motions = ride ? [MOTIONS[0], { key: "run" as const, label: MOVING_LABEL[ride] }] : MOTIONS;
  return (
    <div className="absolute bottom-3 left-3 flex max-w-[calc(100%-1.5rem)] gap-0.5 overflow-x-auto rounded-lg bg-black/45 p-[3px] [scrollbar-width:none]">
      {motions.map((m) => (
        <button
          key={m.key}
          type="button"
          aria-pressed={m.key === playing}
          onClick={() => onSelect(m.key)}
          className={`h-[30px] shrink-0 rounded-md px-3 text-[13px] font-medium whitespace-nowrap transition-colors ${
            m.key === playing ? "bg-input text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          } ${m.key === pending ? "animate-pulse" : ""}`}
        >
          {m.label}
        </button>
      ))}
    </div>
  );
}
