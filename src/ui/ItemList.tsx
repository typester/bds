import { useMemo, useState } from "react";
import { Search } from "lucide-react";
import { Input } from "@/components/ui/input";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import type { Catalog, Collectible } from "@/game/catalog";
import { itemsOfSlot, storeStatus, type SlotDef } from "@/game/slots";
import { ItemIcon } from "./ItemIcon";
import { rarityClass, rarityName } from "./rarity";

type Filter = "all" | "premium" | "gone" | "owned";

export function ItemList({
  catalog,
  slot,
  wornId,
  owned,
  onWear,
}: {
  catalog: Catalog;
  slot: SlotDef;
  wornId: number | undefined;
  owned: Set<number> | null;
  onWear: (item: Collectible) => void;
}) {
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState<Filter>("all");
  const effective = filter === "owned" && !owned ? "all" : filter;

  const all = useMemo(() => itemsOfSlot(catalog, slot), [catalog, slot]);
  const items = useMemo(() => {
    const q = query.trim().toLowerCase();
    return all.filter((c) => {
      if (q && !c.name.toLowerCase().includes(q)) return false;
      const status = storeStatus(catalog, c);
      if (effective === "premium") return status !== null;
      if (effective === "gone") return status === "gone";
      if (effective === "owned") return owned?.has(c.id) ?? false;
      return true;
    });
  }, [all, query, effective, catalog, owned]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="space-y-2 border-b border-border p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Search" className="pl-8" />
        </div>
        <ToggleGroup
          size="sm"
          value={[effective]}
          onValueChange={(value) => {
            const [picked] = value as Filter[];
            if (picked) setFilter(picked);
          }}
        >
          <ToggleGroupItem value="all">All</ToggleGroupItem>
          <ToggleGroupItem value="premium">Premium</ToggleGroupItem>
          <ToggleGroupItem value="gone">Gone</ToggleGroupItem>
          {owned && <ToggleGroupItem value="owned">Owned</ToggleGroupItem>}
        </ToggleGroup>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-2">
        {items.length === 0 && <li className="px-2 py-6 text-center text-sm text-muted-foreground">None</li>}
        {items.map((item) => {
          const status = storeStatus(catalog, item);
          const worn = item.id === wornId;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => onWear(item)}
                className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-accent ${worn ? "bg-accent ring-1 ring-primary/60" : ""}`}
              >
                <ItemIcon item={item} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm">{item.name}</span>
                  <span className="flex items-center gap-1.5 text-xs">
                    <span className={rarityClass(item.rarity)}>{rarityName(item.rarity)}</span>
                    {owned?.has(item.id) && <span className="rounded bg-emerald-500/15 px-1 text-emerald-300">Owned</span>}
                    {status === "inStore" && <span className="rounded bg-sky-500/15 px-1 text-sky-300">In store</span>}
                    {status === "gone" && <span className="rounded bg-amber-500/15 px-1 text-amber-300">Gone</span>}
                  </span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
