import { useEffect, useRef, useState } from "react";
import { cutGlyph, loadEmblemAtlas, paintEmblem, type EmblemAtlas, type Glyph, type Rgb } from "@/render/emblem";

/** The emblem font's atlas once it has loaded, else null. */
export function useEmblemAtlas(): EmblemAtlas | null {
  const [atlas, setAtlas] = useState<EmblemAtlas | null>(null);
  useEffect(() => {
    let current = true;
    loadEmblemAtlas().then(
      (a) => current && setAtlas(a),
      () => {},
    );
    return () => {
      current = false;
    };
  }, []);
  return atlas;
}

const glyphs = new Map<number, Glyph | null>();

function glyphOf(atlas: EmblemAtlas, code: number | null): Glyph | null {
  if (code === null) return null;
  if (!glyphs.has(code)) glyphs.set(code, cutGlyph(atlas, code));
  return glyphs.get(code) ?? null;
}

/**
 * An emblem drawn from the game's font atlas: the shape and the icon (code points) in the emblem's colours, or, with
 * no colours, the shape glyph alone in a light colour. It is drawn the first time it scrolls into view.
 */
export function EmblemImage({
  atlas,
  shape,
  icon = null,
  colors = null,
  size,
  className = "",
}: {
  atlas: EmblemAtlas | null;
  shape: number | null;
  icon?: number | null;
  colors?: [Rgb, Rgb, Rgb] | null;
  size: number;
  className?: string;
}) {
  const ref = useRef<HTMLCanvasElement>(null);
  const key = colors ? colors.flat().join(",") : "";

  useEffect(() => {
    const canvas = ref.current;
    if (!canvas || !atlas) return;
    const draw = () => {
      const px = Math.round(size * Math.min(window.devicePixelRatio || 1, 2));
      canvas.width = px;
      canvas.height = px;
      const ctx = canvas.getContext("2d");
      if (!ctx) return;
      const image = ctx.createImageData(px, px);
      paintEmblem(image, glyphOf(atlas, shape), glyphOf(atlas, icon), colors);
      ctx.putImageData(image, 0, 0);
    };
    const observer = new IntersectionObserver((entries) => {
      if (!entries.some((e) => e.isIntersecting)) return;
      observer.disconnect();
      draw();
    });
    observer.observe(canvas);
    return () => observer.disconnect();
    // The colours are compared by value (key), not by the array passed in.
  }, [atlas, shape, icon, key, size]);

  return <canvas ref={ref} width={1} height={1} style={{ width: size, height: size }} className={`shrink-0 ${className}`} />;
}
