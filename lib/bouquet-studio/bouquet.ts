// A bouquet: flowers from the Garden and vases laid out on a sheet of paper, like pressed flowers
// arranged on a paper vase before exposure. Everything is drawn as a positive: what is light here
// prints pale, what is dark prints deep blue once Negative Studio makes the negative.
import { SIZES } from '@/lib/print-studio/print';

export type ItemStyle = 'photo' | 'silhouette';

/** One flower or vase on the paper. Positions and sizes are shares of the paper, so a new paper size keeps the layout. */
export type Item = {
  id: string;
  kind: 'flower' | 'vase';
  /** The Garden flower's id, or the vase shape's. */
  ref: string;
  /** Centre, as shares of the paper's width and height. */
  x: number; y: number;
  /** Height as a share of the paper's height; the width follows from `aspect`. */
  h: number;
  /** Width over height of the flower's cut-out or the vase. */
  aspect: number;
  /** Degrees, clockwise. */
  rot: number;
  flip: boolean;
  /** Flowers: as scanned, or as a solid shape (like an opaque flower in a photogram). */
  style: ItemStyle;
  /** Vases (and silhouettes): their fill. */
  color: string;
  /** Stays put: can't be dragged, and clicks go to what's in front of it first. */
  locked?: boolean;
  /** Vases: a pattern image filling the vase (its id), over `color`. */
  pattern?: string | null;
  /** How much the pattern is enlarged beyond just covering the vase (1 = covers it exactly). */
  patternZoom?: number;
  /** Where the pattern sits when enlarged: -1 to 1 across and down (0 = centred). */
  patternX?: number; patternY?: number;
};

export type Paper = { size: string; w: number; h: number };

/** What is saved of a bouquet's layout. */
export type Design = {
  paper: Paper;
  /** The paper behind everything. Black prints as the deepest blue. */
  background: string;
  /** Bottom to top. */
  items: Item[];
};

export type Bouquet = Design & {
  id: string; name: string;
  updatedAt: number;
  /** A small JPEG data URL of it, for the list of bouquets. */
  thumbnail?: string | null;
};

export const PAPERS = SIZES.filter(s => ['5x7', '8x10', 'letter', '11x14', '12x18', '16x20', 'a5', 'a4', 'a3', '30x40cm', '8x8', '12x12'].includes(s.id));

export const BACKGROUNDS = [['#000000', 'Black · deep blue'], ['#3a3a3a', 'Dark gray · mid blue'], ['#ffffff', 'White · bare paper']] as const;

export function newBouquet(name: string, id: string = crypto.randomUUID()): Bouquet {
  const p = SIZES.find(s => s.id === '12x18')!;
  return { id, name, paper: { size: p.id, w: p.w, h: p.h }, background: '#000000', items: [], updatedAt: Date.now() };
}

/** The item's size in pixels on a W × H drawing of the paper. */
export function itemSize(it: Pick<Item, 'h' | 'aspect'>, H: number) {
  const h = it.h * H;
  return { w: h * it.aspect, h };
}

/**
 * A point on the W × H drawing, in the item's own box: (0, 0) is its top-left corner and (1, 1) its
 * bottom-right, before rotation and flipping. Outside [0, 1] means the point is off the item.
 */
export function toItem(it: Item, px: number, py: number, W: number, H: number) {
  const { w, h } = itemSize(it, H);
  const a = -it.rot * Math.PI / 180, dx = px - it.x * W, dy = py - it.y * H;
  let u = (dx * Math.cos(a) - dy * Math.sin(a)) / w + 0.5;
  const v = (dx * Math.sin(a) + dy * Math.cos(a)) / h + 0.5;
  if (it.flip) u = 1 - u;
  return { u, v };
}

/** The inverse of `toItem`: a point in the item's box, on the W × H drawing. */
export function fromItem(it: Item, u: number, v: number, W: number, H: number) {
  const { w, h } = itemSize(it, H);
  if (it.flip) u = 1 - u;
  const a = it.rot * Math.PI / 180, dx = (u - 0.5) * w, dy = (v - 0.5) * h;
  return { x: it.x * W + dx * Math.cos(a) - dy * Math.sin(a), y: it.y * H + dx * Math.sin(a) + dy * Math.cos(a) };
}

/**
 * The topmost item under a point. `solid` says whether a point of an item's box (u, v in 0–1) is
 * part of it, so clicks between a flower's stems fall through to what's behind.
 */
export function itemAt(items: Item[], px: number, py: number, W: number, H: number, solid: (it: Item, u: number, v: number) => boolean) {
  // Locked pieces (a vase in place) only catch clicks that nothing else does.
  for (const locked of [false, true]) {
    for (let i = items.length - 1; i >= 0; i--) {
      if (!!items[i].locked !== locked) continue;
      const { u, v } = toItem(items[i], px, py, W, H);
      if (u >= 0 && u <= 1 && v >= 0 && v <= 1 && solid(items[i], u, v)) return items[i];
    }
  }
  return null;
}

/** The upright box around the item as drawn (after turning), in pixels of a W × H drawing. */
export function itemBounds(it: Item, W: number, H: number) {
  const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => fromItem(it, u, v, W, H));
  const xs = pts.map(p => p.x), ys = pts.map(p => p.y);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
  return { x0, x1, y0, y1, cx: it.x * W, cy: it.y * H };
}

export type Guides = { v: number[]; h: number[] };

/**
 * Snaps a moving item's edges or centre to the paper's edges and centre lines, and its centre to
 * other items' centres, when within `threshold` pixels. Returns the snapped centre (shares of the
 * paper) and the lines it snapped to, to draw as guides.
 */
export function snapMove(it: Item, others: Item[], W: number, H: number, threshold: number) {
  const b = itemBounds(it, W, H);
  const xs = [0, W / 2, W, ...others.map(o => o.x * W)], ys = [0, H / 2, H, ...others.map(o => o.y * H)];
  const pick = (features: number[], targets: number[], centreOnly: number[]) => {
    let best: { d: number; at: number } | null = null;
    features.forEach((f, fi) => targets.forEach((t, ti) => {
      // Other items line up centre to centre; the paper's edges and middle take any edge.
      if (ti >= 3 && !centreOnly.includes(fi)) return;
      const d = t - f;
      if (Math.abs(d) <= threshold && (!best || Math.abs(d) < Math.abs(best.d))) best = { d, at: t };
    }));
    return best as { d: number; at: number } | null;
  };
  const sx = pick([b.x0, b.cx, b.x1], xs, [1]), sy = pick([b.y0, b.cy, b.y1], ys, [1]);
  return {
    x: it.x + (sx?.d ?? 0) / W, y: it.y + (sy?.d ?? 0) / H,
    guides: { v: sx ? [sx.at] : [], h: sy ? [sy.at] : [] } as Guides,
  };
}

/** Puts the item drawn with its centre at the origin into `ctx`'s coordinates and calls `draw` with its size. */
export function withItem(ctx: CanvasRenderingContext2D, it: Item, W: number, H: number, draw: (w: number, h: number) => void) {
  const { w, h } = itemSize(it, H);
  ctx.save();
  ctx.translate(it.x * W, it.y * H);
  ctx.rotate(it.rot * Math.PI / 180);
  if (it.flip) ctx.scale(-1, 1);
  draw(w, h);
  ctx.restore();
}

export type Sources = {
  /** The cut-out of a Garden flower, or null while it loads or if it was deleted. */
  flower: (id: string, style: ItemStyle, color: string) => CanvasImageSource | null;
  /** The outline of a vase shape in a 100 × 100 box. */
  vase: (id: string) => Path2D;
  /** A vase pattern's image, or null while it loads. */
  pattern?: (id: string) => { img: CanvasImageSource; w: number; h: number } | null;
};

/** Where a pattern of iw × ih is drawn to cover a w × h vase centred on the origin, enlarged by `zoom` and moved by (px, py). */
export function patternRect(iw: number, ih: number, w: number, h: number, zoom = 1, px = 0, py = 0) {
  const k = Math.max(w / iw, h / ih) * Math.max(1, zoom), dw = iw * k, dh = ih * k;
  return { x: -dw / 2 - px * (dw - w) / 2, y: -dh / 2 - py * (dh - h) / 2, w: dw, h: dh };
}

/** Draws the whole bouquet on a W × H canvas. */
export function drawBouquet(ctx: CanvasRenderingContext2D, b: Bouquet, W: number, H: number, src: Sources, missing?: string) {
  ctx.fillStyle = b.background;
  ctx.fillRect(0, 0, W, H);
  ctx.imageSmoothingQuality = 'high';
  for (const it of b.items) {
    withItem(ctx, it, W, H, (w, h) => {
      if (it.kind === 'vase') {
        const outline = new Path2D();
        outline.addPath(src.vase(it.ref), new DOMMatrix().translate(-w / 2, -h / 2).scale(w / 100, h / 100));
        ctx.fillStyle = it.color;
        ctx.fill(outline);
        const pat = it.pattern ? src.pattern?.(it.pattern) : null;
        if (pat) {
          ctx.clip(outline);
          const r = patternRect(pat.w, pat.h, w, h, it.patternZoom, it.patternX, it.patternY);
          ctx.drawImage(pat.img, r.x, r.y, r.w, r.h);
        }
        return;
      }
      const img = src.flower(it.ref, it.style, it.color);
      if (img) ctx.drawImage(img, -w / 2, -h / 2, w, h);
      else if (missing) {
        ctx.strokeStyle = missing; ctx.setLineDash([6, 6]); ctx.lineWidth = 1.5;
        ctx.strokeRect(-w / 2, -h / 2, w, h);
      }
    });
  }
}

/** Paper (bright) and the deep Prussian blue of a full exposure, for the print preview. */
export const PAPER_RGB = [244, 241, 230] as const, BLUE_RGB = [22, 38, 112] as const;

/**
 * Turns a positive into a guess at the cyanotype: each pixel's brightness picks a colour between
 * deep blue (dark) and paper (light). A straight line, as if the negative were perfectly corrected.
 */
export function cyanotypeTone(rgba: Uint8ClampedArray) {
  const lut = new Uint8ClampedArray(256 * 3);
  for (let v = 0; v < 256; v++) for (let c = 0; c < 3; c++) lut[v * 3 + c] = BLUE_RGB[c] + (PAPER_RGB[c] - BLUE_RGB[c]) * v / 255;
  for (let i = 0; i < rgba.length; i += 4) {
    const g = Math.round(0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2]);
    rgba[i] = lut[g * 3]; rgba[i + 1] = lut[g * 3 + 1]; rgba[i + 2] = lut[g * 3 + 2];
  }
  return rgba;
}

/** The highest dpi (at most the chosen one) at which the paper fits the browser's canvas limits. */
export function fittingDpi(paper: Pick<Paper, 'w' | 'h'>, dpi: number, limit: { area: number; side: number }) {
  return Math.min(dpi, Math.floor(Math.sqrt(limit.area / (paper.w * paper.h))), Math.floor(limit.side / Math.max(paper.w, paper.h)));
}

export const fileName = (name: string) => (name.replace(/[\\/:*?"<>|]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Bouquet');

/** A copy of an item, a little down and to the right of it. */
export const duplicateOf = (it: Item, id: string): Item => ({ ...it, id, x: Math.min(0.97, it.x + 0.03), y: Math.min(0.97, it.y + 0.03) });
