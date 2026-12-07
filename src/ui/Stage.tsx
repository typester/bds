import { useEffect, useRef } from "react";
import type { Character } from "@/render/character";
import { Viewer } from "@/render/viewer";

export function Stage({ onReady, onError }: { onReady: (viewer: Viewer, character: Character) => void; onError: (e: unknown) => void }) {
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const viewer = new Viewer(host.current!);
    let alive = true;
    viewer.loadCharacter().then(
      (character) => alive && onReady(viewer, character),
      (e) => alive && onError(e),
    );
    return () => {
      alive = false;
      viewer.dispose();
    };
  }, []);

  return <div ref={host} className="absolute inset-0 cursor-grab active:cursor-grabbing" />;
}
