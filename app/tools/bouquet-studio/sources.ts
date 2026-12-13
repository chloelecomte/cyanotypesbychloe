// What drawing a bouquet needs from the Garden: decoded cut-outs, silhouettes, vase outlines and patterns.
import type { ItemStyle, Sources } from '@/lib/bouquet-studio/bouquet';
import { silhouetteOf, type Loaded } from '@/lib/bouquet-studio/images';
import { vase as vaseShape, vasePath } from '@/lib/bouquet-studio/vases';

export type LoadedPattern = { img: ImageBitmap; w: number; h: number; url: string };

/** Vase outlines, made once per shape. */
const vasePaths = new Map<string, Path2D>();
export function vasePath2D(id: string) {
  let p = vasePaths.get(id);
  if (!p) vasePaths.set(id, p = new Path2D(vasePath(vaseShape(id))));
  return p;
}

/** Draws flowers, vases and patterns from what is loaded; silhouettes are made once per flower and colour, at most `max` px. */
export function makeSources(loaded: Map<string, Loaded>, patterns: Map<string, LoadedPattern>, max: number): Sources {
  const silhouettes = new Map<string, HTMLCanvasElement>();
  return {
    flower: (id: string, style: ItemStyle, color: string) => {
      const l = loaded.get(id);
      if (!l) return null;
      if (style === 'photo') return l.bitmap;
      const k = `${id}|${color}`;
      let c = silhouettes.get(k);
      if (!c) silhouettes.set(k, c = silhouetteOf(l.bitmap, color, max));
      return c;
    },
    vase: vasePath2D,
    pattern: (id: string) => patterns.get(id) ?? null,
  };
}
