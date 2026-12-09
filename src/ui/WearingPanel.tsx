import { Fragment } from "react";
import { X } from "lucide-react";
import type { Catalog } from "@/game/catalog";
import { EMPIRE_KEY, SLOTS } from "@/game/slots";

export function WearingPanel({
  catalog,
  wearing,
  selected,
  onSelect,
  onRemove,
  empire,
  onRemoveEmblem,
}: {
  catalog: Catalog;
  wearing: Map<string, number>;
  selected: string;
  onSelect: (key: string) => void;
  onRemove: (key: string) => void;
  /** The emblem on the capes: its empire's name, "Custom", or null for none. */
  empire: string | null;
  onRemoveEmblem: () => void;
}) {
  const row = (key: string, label: string, name: string | null, onRemoveRow: (() => void) | null) => (
    <li key={key} className="group flex items-center">
      <button
        type="button"
        onClick={() => onSelect(key)}
        className={`flex min-w-0 flex-1 items-baseline gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent ${selected === key ? "bg-accent" : ""}`}
      >
        <span className="w-16 shrink-0 text-xs text-muted-foreground">{label}</span>
        <span className={`truncate ${name ? "" : "text-muted-foreground"}`}>{name ?? "None"}</span>
      </button>
      {onRemoveRow && name && (
        <button
          type="button"
          aria-label={`Remove ${name}`}
          onClick={onRemoveRow}
          className="ml-1 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-60 hover:bg-accent hover:text-foreground hover:opacity-100"
        >
          <X className="size-3.5" />
        </button>
      )}
    </li>
  );
  return (
    <div className="p-3">
      <h2 className="mb-2 hidden px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase md:block">Wearing</h2>
      <ul className="space-y-0.5">
        {SLOTS.map((slot) => {
          const id = wearing.get(slot.key);
          const item = id !== undefined ? catalog.collectibles.get(id) : undefined;
          return (
            <Fragment key={slot.key}>
              {row(slot.key, slot.label, item?.name ?? null, slot.removable ? () => onRemove(slot.key) : null)}
              {slot.key === "cape" && row(EMPIRE_KEY, "Empire", empire, onRemoveEmblem)}
            </Fragment>
          );
        })}
      </ul>
    </div>
  );
}
