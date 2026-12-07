import { X } from "lucide-react";
import type { Catalog } from "@/game/catalog";
import { SLOTS, typesOf } from "@/game/slots";

export function WearingPanel({
  catalog,
  wearing,
  selected,
  onSelect,
  onRemove,
}: {
  catalog: Catalog;
  wearing: Map<number, number>;
  selected: string;
  onSelect: (key: string) => void;
  onRemove: (type: number) => void;
}) {
  return (
    <div className="p-3">
      <h2 className="mb-2 hidden px-1 text-xs font-medium tracking-wide text-muted-foreground uppercase md:block">Wearing</h2>
      <ul className="space-y-0.5">
        {SLOTS.map((slot) => {
          const id = typesOf(slot)
            .map((t) => wearing.get(t))
            .find((x) => x !== undefined);
          const item = id !== undefined ? catalog.collectibles.get(id) : undefined;
          return (
            <li key={slot.key} className="group flex items-center">
              <button
                type="button"
                onClick={() => onSelect(slot.key)}
                className={`flex min-w-0 flex-1 items-baseline gap-2 rounded-md px-2 py-1 text-left text-sm hover:bg-accent ${selected === slot.key ? "bg-accent" : ""}`}
              >
                <span className="w-16 shrink-0 text-xs text-muted-foreground">{slot.label}</span>
                <span className={`truncate ${item ? "" : "text-muted-foreground"}`}>{item?.name ?? "None"}</span>
              </button>
              {slot.removable && item && (
                <button
                  type="button"
                  aria-label={`Remove ${item.name}`}
                  onClick={() => onRemove(slot.type)}
                  className="ml-1 grid size-6 shrink-0 place-items-center rounded-md text-muted-foreground opacity-60 hover:bg-accent hover:text-foreground hover:opacity-100"
                >
                  <X className="size-3.5" />
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
