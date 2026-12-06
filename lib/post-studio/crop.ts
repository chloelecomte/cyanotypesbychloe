// Cropping the straightened photo: a rectangle in fractions of the image, moved and resized by its
// handles, optionally held to a fixed shape. Plain numbers only, so it runs (and is tested) without a canvas.

/** The part kept, as fractions of the image's width (x, w) and height (y, h). */
export type Crop = { x: number; y: number; w: number; h: number };
export const FULL_CROP: Crop = { x: 0, y: 0, w: 1, h: 1 };

export type Handle = 'n' | 's' | 'e' | 'w' | 'ne' | 'nw' | 'se' | 'sw' | 'move';

/** Shapes offered for the crop, as width : height in portrait. 'free' has none; 'original' is the photo's own. */
export const CROP_SHAPES = ['1:1', '4:5', '3:4', '2:3', '5:7', '9:16'] as const;
export type CropAspect = 'free' | 'original' | `${number}:${number}`;

/** Width : height in pixels for a crop shape on an image of shape `imgRatio`, or null for a free crop. */
export function aspectValue(a: CropAspect, imgRatio: number): number | null {
  if (a === 'free') return null;
  if (a === 'original') return imgRatio;
  const [w, h] = a.split(':').map(Number);
  return w > 0 && h > 0 ? w / h : null;
}

/** The same shape turned on its side ('4:5' ↔ '5:4'). */
export const flipAspect = (a: CropAspect): CropAspect => (a === 'free' || a === 'original' ? a : (a.split(':').reverse().join(':') as CropAspect));

const clamp = (v: number, lo: number, hi: number) => Math.min(Math.max(v, lo), Math.max(lo, hi));
const isFull = (c: Crop) => c.x <= 1e-6 && c.y <= 1e-6 && c.w >= 1 - 1e-6 && c.h >= 1 - 1e-6;

/** A crop that keeps everything is no crop at all. */
export const tidyCrop = (c: Crop | null | undefined): Crop | null => (!c || isFull(c) ? null : c);

/** Width : height of the crop in pixels, on an image of shape `imgRatio`. */
export const cropRatio = (c: Crop, imgRatio: number) => (c.w * imgRatio) / c.h;

/**
 * Drags a handle of the crop by (dx, dy), in fractions of the image. `imgRatio` is the image's width :
 * height; `aspect` holds the crop to that width : height in pixels (null for free); no side gets
 * shorter than `min` of the image's shorter side.
 */
export function dragCrop(c: Crop, handle: Handle, dx: number, dy: number, imgRatio: number, aspect: number | null, min = 0.05): Crop {
  // Work in units where the image is imgRatio wide and 1 tall, so shapes are true.
  const R = imgRatio, m = min * Math.min(R, 1);
  let L = c.x * R, T = c.y, Rt = (c.x + c.w) * R, B = c.y + c.h;
  const DX = dx * R, DY = dy;
  const out = () => ({ x: L / R, y: T, w: (Rt - L) / R, h: B - T });

  if (handle === 'move') {
    const w = Rt - L, h = B - T;
    L = clamp(L + DX, 0, R - w); T = clamp(T + DY, 0, 1 - h);
    Rt = L + w; B = T + h;
    return out();
  }
  const W = handle.includes('w'), E = handle.includes('e'), N = handle.includes('n'), S = handle.includes('s');

  if (aspect == null) {
    if (W) L = clamp(L + DX, 0, Rt - m);
    if (E) Rt = clamp(Rt + DX, L + m, R);
    if (N) T = clamp(T + DY, 0, B - m);
    if (S) B = clamp(B + DY, T + m, 1);
    return out();
  }

  const a = aspect, minW = Math.max(m, m * a);
  if ((W || E) && (N || S)) {
    // A corner: the opposite corner stays put, and whichever way you pulled further wins.
    const ax = W ? Rt : L, ay = N ? B : T;
    const pw = W ? Rt - (L + DX) : Rt + DX - L, ph = N ? B - (T + DY) : B + DY - T;
    const maxW = W ? ax : R - ax, maxH = N ? ay : 1 - ay;
    const w = clamp(Math.max(pw, ph * a), minW, Math.min(maxW, maxH * a)), h = w / a;
    L = W ? ax - w : ax; Rt = L + w;
    T = N ? ay - h : ay; B = T + h;
  } else if (W || E) {
    // A side: the opposite side stays put, and the crop grows evenly up and down.
    const ax = W ? Rt : L, cy = (T + B) / 2;
    const pw = W ? Rt - (L + DX) : Rt + DX - L;
    const w = clamp(pw, minW, Math.min(W ? ax : R - ax, 2 * Math.min(cy, 1 - cy) * a)), h = w / a;
    L = W ? ax - w : ax; Rt = L + w; T = cy - h / 2; B = cy + h / 2;
  } else {
    const ay = N ? B : T, cx = (L + Rt) / 2;
    const ph = N ? B - (T + DY) : B + DY - T;
    const h = clamp(ph, minW / a, Math.min(N ? ay : 1 - ay, (2 * Math.min(cx, R - cx)) / a)), w = h * a;
    T = N ? ay - h : ay; B = T + h; L = cx - w / 2; Rt = cx + w / 2;
  }
  return out();
}

/** The biggest crop of width : height `aspect` that fits the image, centred where `c` was. */
export function fitAspect(c: Crop, imgRatio: number, aspect: number | null): Crop {
  if (aspect == null) return c;
  const R = imgRatio, w = Math.min(R, aspect), h = w / aspect;
  const cx = (c.x + c.w / 2) * R, cy = c.y + c.h / 2;
  const L = clamp(cx - w / 2, 0, R - w), T = clamp(cy - h / 2, 0, 1 - h);
  return { x: L / R, y: T, w: w / R, h };
}

/** The crop after the photo is turned a quarter turn clockwise (as `turnQuad` turns it). */
export const turnCrop = (c: Crop): Crop => ({ x: 1 - (c.y + c.h), y: c.x, w: c.h, h: c.w });
