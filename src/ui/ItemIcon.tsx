import { useState } from "react";
import { TYPE, type Collectible } from "@/game/catalog";
import { iconUrl } from "@/lib/repo";

export function ItemIcon({ item, className = "size-10" }: { item: Collectible; className?: string }) {
  const [failed, setFailed] = useState(false);
  if ((item.type === TYPE.HairColor || item.type === TYPE.BodyColor) && /^#[0-9a-fA-F]{6}$/.test(item.color)) {
    return <span className={`${className} shrink-0 rounded-md border border-border`} style={{ background: item.color }} />;
  }
  const url = item.icon ? iconUrl(item.icon) : null;
  if (!url || failed) {
    return (
      <span className={`${className} grid shrink-0 place-items-center rounded-md bg-muted text-xs text-muted-foreground`}>
        {item.name.slice(0, 1)}
      </span>
    );
  }
  return (
    <img
      src={url}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      className={`${className} shrink-0 rounded-md bg-card object-contain`}
    />
  );
}
