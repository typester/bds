import { useEffect, useRef } from "react";
import { PICKER_SLOTS } from "@/game/slots";

/** The slots, as a grid beside the list on a wide screen and as one row that scrolls sideways on a phone. */
export function SlotPicker({ selected, onSelect }: { selected: string; onSelect: (key: string) => void }) {
  const row = useRef<HTMLDivElement>(null);

  useEffect(() => {
    row.current?.querySelector<HTMLElement>(`[data-slot-key="${selected}"]`)?.scrollIntoView({ block: "nearest", inline: "center" });
  }, [selected]);

  return (
    <div
      ref={row}
      className="flex shrink-0 gap-1 overflow-x-auto border-b border-border p-2 [scrollbar-width:none] md:grid md:grid-cols-3 md:overflow-visible"
    >
      {PICKER_SLOTS.map((s) => (
        <button
          key={s.key}
          type="button"
          data-slot-key={s.key}
          onClick={() => onSelect(s.key)}
          className={`h-8 shrink-0 rounded-md px-3 text-sm whitespace-nowrap transition-colors md:px-2 ${
            s.key === selected ? "bg-accent text-foreground" : "text-muted-foreground hover:bg-accent/60 hover:text-foreground"
          }`}
        >
          {s.label}
        </button>
      ))}
    </div>
  );
}
