import { useEffect, useRef, useState } from "react";
import { loadCatalog, loadPlayer } from "@/game/catalog";
import { dress, lookFromIds } from "@/game/dress";
import { Viewer } from "@/render/viewer";

// A page with no UI for checking the rendering: #player=<name> dresses that character as the game shows them,
// &wear=<collectible ids> puts those on top.
export function Spike() {
  const host = useRef<HTMLDivElement>(null);
  const [status, setStatus] = useState("loading");

  useEffect(() => {
    const viewer = new Viewer(host.current!);
    let cancelled = false;
    (async () => {
      const params = new URLSearchParams(location.hash.slice(1));
      const [character, catalog] = await Promise.all([viewer.loadCharacter(), loadCatalog()]);
      if (cancelled) return;
      const player = params.get("player");
      const vault = player ? await loadPlayer(player) : null;
      const ids = [
        ...(params.get("wear") ?? "").split(",").filter(Boolean).map(Number),
        ...(vault?.activated ?? []),
      ];
      const look = lookFromIds(catalog, ids);
      await dress(character, catalog, look);
      viewer.frameCharacter();
      setStatus(`ready: ${[...look.values()].map((c) => c.name).join(", ")}`);
      (window as unknown as { viewer: Viewer }).viewer = viewer;
    })().catch((e) => setStatus(`error: ${e instanceof Error ? e.message : String(e)}`));
    return () => {
      cancelled = true;
      viewer.dispose();
    };
  }, []);

  return (
    <div className="relative h-full w-full">
      <div ref={host} className="absolute inset-0" />
      <div id="status" className="absolute bottom-2 left-2 text-xs text-neutral-400">
        {status}
      </div>
    </div>
  );
}
