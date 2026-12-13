// Browser-side image work for the Garden: opening scans, cutting flowers out (and apart), and what
// the arrangement needs to draw and pick them quickly.
import { openImage } from '@/lib/post-studio/render';
import {
  applyEdits, autoMask, cropFor, editsFromRgba, editsToRgba, findGroups, hasClearEdges, measurePaper, subjectBounds, unmixEdges,
  DEFAULT_CUT, type CutSettings, type Paper,
} from './cutout';
import { WORK_MAX, type Flower } from './garden-store';

/** An image at the size it is cut out at, with its pixels. `scaled` when it was made smaller than the file. */
export type Work = { w: number; h: number; rgba: Uint8ClampedArray; canvas: HTMLCanvasElement; scaled: boolean };

function canvasOf(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}
const ctx2d = (c: HTMLCanvasElement) => c.getContext('2d', { willReadFrequently: true })!;

async function toBlob(c: HTMLCanvasElement, type: string, quality?: number) {
  const b = await new Promise<Blob | null>(r => c.toBlob(r, type, quality));
  if (!b) throw new Error('This browser could not save the image.');
  return b;
}

const workOf = (c: HTMLCanvasElement, scaled: boolean): Work => ({ w: c.width, h: c.height, rgba: ctx2d(c).getImageData(0, 0, c.width, c.height).data, canvas: c, scaled });

/** Opens a scan or photo at no more than WORK_MAX on its long side, with its pixels. */
export async function openWork(file: Blob): Promise<Work> {
  const { src, w, h } = await openImage(file as File);
  const s = Math.min(1, WORK_MAX / Math.max(w, h)), c = canvasOf(Math.round(w * s), Math.round(h * s)), ctx = ctx2d(c);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, c.width, c.height);
  if ('close' in src) src.close();
  return workOf(c, s < 1);
}

function hasAlpha(rgba: Uint8ClampedArray) {
  for (let i = 3; i < rgba.length; i += 4 * 97) if (rgba[i] < 255) return true;
  return false;
}
/** The work image as a file to keep: the original file when nothing was changed, otherwise PNG (with transparency) or JPEG. */
async function keepable(work: Work, file?: File) {
  if (file && !work.scaled && /^image\/(jpeg|png|webp)$/.test(file.type)) return file;
  return hasAlpha(work.rgba) ? toBlob(work.canvas, 'image/png') : toBlob(work.canvas, 'image/jpeg', 0.93);
}

/** How much of each pixel is flower, with the paper model used (for taking the paper out of soft edges). */
export function analyze(work: Work, cut: CutSettings) {
  const paper = cut.on ? measurePaper(work.rgba, work.w, work.h) : null;
  return { paper, alpha: autoMask(work.rgba, work.w, work.h, cut, paper ?? undefined) };
}

/** The flower trimmed out of its work image as a PNG, or null when the mask leaves nothing. */
export async function cutoutOf(work: Work, alpha: Uint8ClampedArray, paper: Paper | null) {
  const box = subjectBounds(alpha, work.w, work.h);
  if (!box) return null;
  const rgba = new Uint8ClampedArray(work.rgba);
  if (paper) unmixEdges(rgba, alpha, work.w, work.h, paper);
  const px = new Uint8ClampedArray(box.w * box.h * 4);
  for (let y = 0; y < box.h; y++) {
    const from = ((box.y + y) * work.w + box.x) * 4;
    px.set(rgba.subarray(from, from + box.w * 4), y * box.w * 4);
    for (let x = 0; x < box.w; x++) {
      const a = alpha[(box.y + y) * work.w + box.x + x], i = (y * box.w + x) * 4 + 3;
      px[i] = Math.min(px[i], a);
    }
  }
  const c = canvasOf(box.w, box.h);
  ctx2d(c).putImageData(new ImageData(px, box.w, box.h), 0, 0);
  return { blob: await toBlob(c, 'image/png'), w: box.w, h: box.h };
}

export async function editsToBlob(edits: Uint8Array | null, w: number, h: number) {
  if (!edits || !edits.some(v => v)) return null;
  const c = canvasOf(w, h);
  ctx2d(c).putImageData(new ImageData(editsToRgba(edits), w, h), 0, 0);
  return toBlob(c, 'image/png');
}
export async function editsFromBlob(blob: Blob | null, w: number, h: number) {
  if (!blob) return null;
  const bmp = await createImageBitmap(blob, { premultiplyAlpha: 'none', colorSpaceConversion: 'none' });
  const c = canvasOf(w, h), ctx = ctx2d(c);
  ctx.imageSmoothingEnabled = false;
  ctx.drawImage(bmp, 0, 0, w, h);
  bmp.close();
  return editsFromRgba(ctx.getImageData(0, 0, w, h).data);
}

/** A flower ready to save: its name, scan, how it's cut, and the cut-out. */
export type Draft = { name: string; original: Blob; cut: CutSettings; cutout: Blob; w: number; h: number };

/** Cuts a work image as one flower. */
async function draftOf(work: Work, cut: CutSettings, name: string, original: Blob): Promise<Draft | null> {
  const { alpha, paper } = analyze(work, cut), out = await cutoutOf(work, alpha, paper);
  return out && { name, original, cut, cutout: out.blob, w: out.w, h: out.h };
}

/**
 * The flowers on a scan: one draft each, each with its own crop of the scan, when there are
 * several; the whole scan as one flower otherwise.
 */
export async function splitScan(work: Work, cut: CutSettings, name: string, file?: File): Promise<Draft[]> {
  const { alpha } = analyze(work, cut), groups = cut.on ? findGroups(alpha, work.w, work.h) : [];
  if (groups.length < 2) {
    const one = await draftOf(work, cut, name, await keepable(work, file));
    return one ? [one] : [];
  }
  const drafts: Draft[] = [];
  for (const [i, g] of groups.entries()) {
    const c = cropFor(g, work.w, work.h), canvas = canvasOf(c.w, c.h);
    ctx2d(canvas).drawImage(work.canvas, c.x, c.y, c.w, c.h, 0, 0, c.w, c.h);
    const crop = workOf(canvas, true);
    const d = await draftOf(crop, { ...cut, isolate: c.isolate }, `${name} ${i + 1}`, await keepable(crop));
    if (d) drafts.push(d);
  }
  return drafts;
}

/** The flowers in a newly added scan or photo. An image that is already cut out stays as it is. */
export async function newDrafts(file: File): Promise<Draft[]> {
  const work = await openWork(file);
  const cut: CutSettings = { ...DEFAULT_CUT, on: !hasClearEdges(work.rgba, work.w, work.h) };
  let drafts = await splitScan(work, cut, flowerName(file), file);
  // Nothing found (a photo all of one colour): keep it whole, to be cut by hand.
  if (!drafts.length) drafts = await splitScan(work, { ...cut, on: false }, flowerName(file), file);
  if (!drafts.length) throw new Error(`${file.name || 'That image'} is empty.`);
  return drafts;
}

/** Remakes a flower's cut-out with new settings and brush marks. */
export async function recut(work: Work, cut: CutSettings, edits: Uint8Array | null) {
  const { alpha, paper } = analyze(work, cut);
  const out = await cutoutOf(work, applyEdits(alpha, edits), paper);
  return out && { ...out, edits: await editsToBlob(edits, work.w, work.h) };
}

export const flowerName = (file: File) =>
  (file.name || '').replace(/\.[^.]+$/, '').replace(/[_-]+/g, ' ').replace(/\s+/g, ' ').trim() || 'Flower';

/** A flower ready to draw: its cut-out decoded, and a small alpha map for picking it with the mouse. */
export type Loaded = { bitmap: ImageBitmap; url: string; hit: { w: number; h: number; a: Uint8ClampedArray } };

const HIT = 160;
export async function loadFlower(f: Pick<Flower, 'w' | 'h'>, cutout: Blob): Promise<Loaded> {
  const bitmap = await createImageBitmap(cutout);
  const s = Math.min(1, HIT / Math.max(f.w, f.h)), w = Math.max(1, Math.round(f.w * s)), h = Math.max(1, Math.round(f.h * s));
  const c = canvasOf(w, h), ctx = ctx2d(c);
  ctx.drawImage(bitmap, 0, 0, w, h);
  const rgba = ctx.getImageData(0, 0, w, h).data, a = new Uint8ClampedArray(w * h);
  for (let i = 0; i < a.length; i++) a[i] = rgba[i * 4 + 3];
  return { bitmap, url: URL.createObjectURL(cutout), hit: { w, h, a } };
}

/** Whether (u, v) in 0–1 lands on the flower rather than between its petals and stems (with a little slack). */
export function solidAt(hit: Loaded['hit'], u: number, v: number) {
  const cx = Math.floor(u * hit.w), cy = Math.floor(v * hit.h);
  for (let y = cy - 1; y <= cy + 1; y++) for (let x = cx - 1; x <= cx + 1; x++) {
    if (x >= 0 && y >= 0 && x < hit.w && y < hit.h && hit.a[y * hit.w + x] > 12) return true;
  }
  return false;
}

/** The flower as a solid shape of one colour, like an opaque flower laid on the paper. */
export function silhouetteOf(img: ImageBitmap, color: string, max = 2000) {
  const s = Math.min(1, max / Math.max(img.width, img.height));
  const c = canvasOf(Math.round(img.width * s), Math.round(img.height * s)), ctx = c.getContext('2d')!;
  ctx.drawImage(img, 0, 0, c.width, c.height);
  ctx.globalCompositeOperation = 'source-in';
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, c.width, c.height);
  return c;
}

/** A pattern image to keep: at most WORK_MAX on its long side, as a JPEG. */
export async function preparePattern(file: File) {
  const work = await openWork(file);
  return { blob: await keepable(work, file), w: work.w, h: work.h };
}
