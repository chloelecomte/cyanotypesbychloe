// Background removal: finds the plain background around a subject (a scanned flower on white
// paper…) so it can print as clear film (full blue) whatever its tone in the photo.
// Pure functions on RGBA pixels, so they run (and are tested) anywhere.
import type { RGB } from './math';

export type Background = {
  on: boolean;
  /** How far a colour may be from the background's and still count as background (0–255, RGB distance). */
  tolerance: number;
  /**
   * Also remove gaps: background-coloured areas enclosed by the subject (between crossing stems
   * and leaves…), which the flood in from the edges can't reach. Small ones (highlights) stay.
   */
  gaps: boolean;
  /** Edge softness, in thousandths of the image's long side. */
  soften: number;
};
export const DEFAULT_BACKGROUND: Background = { on: false, tolerance: 45, gaps: false, soften: 1 };

/** The background colour: the median of the pixels along the image's edges. */
export function edgeColor(rgba: Uint8ClampedArray, w: number, h: number): RGB {
  const ring = Math.max(1, Math.round(Math.min(w, h) * 0.01));
  const hist = [new Uint32Array(256), new Uint32Array(256), new Uint32Array(256)];
  let count = 0;
  const add = (i: number) => { const j = i * 4; hist[0][rgba[j]]++; hist[1][rgba[j + 1]]++; hist[2][rgba[j + 2]]++; count++; };
  for (let y = 0; y < h; y++) {
    if (y < ring || y >= h - ring) for (let x = 0; x < w; x++) add(y * w + x);
    else for (let k = 0; k < ring && k < w - ring; k++) { add(y * w + k); add(y * w + w - 1 - k); }
  }
  return hist.map(hc => {
    let run = 0, v = 0;
    while (v < 255 && (run += hc[v]) < count / 2) v++;
    return v;
  }) as RGB;
}

/**
 * How much of each pixel is subject: 255 = subject, 0 = background. The background is everything
 * close in colour to the edges' colour *and* connected to the edges, so light areas inside the
 * subject stay — unless `gaps` is on, when enclosed background-coloured areas of some size go too.
 * Small specks (dust on a scan) are dropped, and the edge is softened.
 */
export function backgroundMask(
  rgba: Uint8ClampedArray, w: number, h: number, bg: Pick<Background, 'tolerance' | 'soften'> & { gaps?: boolean },
) {
  const n = w * h, [kr, kg, kb] = edgeColor(rgba, w, h);
  // Each pixel's distance from the background colour (RMS over the channels), and whether it's within tolerance.
  const dist = new Uint8Array(n), near = new Uint8Array(n);
  for (let i = 0, j = 0; i < n; i++, j += 4) {
    const dr = rgba[j] - kr, dg = rgba[j + 1] - kg, db = rgba[j + 2] - kb;
    dist[i] = Math.min(255, Math.round(Math.sqrt((dr * dr + dg * dg + db * db) / 3)));
    near[i] = dist[i] <= bg.tolerance ? 1 : 0;
  }
  const alpha = new Uint8ClampedArray(n).fill(255), queue = new Int32Array(n);
  // Flood the background in from every edge pixel that matches.
  let qt = 0;
  const push = (i: number) => { if (near[i] && alpha[i]) { alpha[i] = 0; queue[qt++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let qh = 0; qh < qt; qh++) {
    const i = queue[qh], x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  // Gaps: enclosed areas within tolerance of the background colour. One that is, on average, the
  // background colour itself (a gap between stems on a flat backdrop) goes whatever its size; one
  // that is only close to it (a highlight, a pale petal) goes only if it's big.
  if (bg.gaps) {
    const minGap = Math.max(16, Math.round(n * 1e-3)), minSpeck = Math.max(4, Math.round(n * 2e-5));
    const plain = bg.tolerance / 3;
    for (let s = 0; s < n; s++) {
      if (!near[s] || !alpha[s]) continue;
      let end = 0, sum = 0; queue[end++] = s; alpha[s] = 0;
      for (let q = 0; q < end; q++) {
        const i = queue[q], x = i % w;
        sum += dist[i];
        const visit = (k: number) => { if (near[k] && alpha[k]) { alpha[k] = 0; queue[end++] = k; } };
        if (x > 0) visit(i - 1);
        if (x < w - 1) visit(i + 1);
        if (i >= w) visit(i - w);
        if (i < n - w) visit(i + w);
      }
      const gap = end >= minGap || (end >= minSpeck && sum / end <= plain);
      if (!gap) for (let q = 0; q < end; q++) alpha[queue[q]] = 255;
    }
  }
  // Specks: islands of "subject" too small to be part of it.
  const minArea = Math.max(4, Math.round(n * 2e-4)), seen = new Uint8Array(n);
  for (let s = 0; s < n; s++) {
    if (!alpha[s] || seen[s]) continue;
    let end = 0; queue[end++] = s; seen[s] = 1;
    for (let q = 0; q < end; q++) {
      const i = queue[q], x = i % w;
      const visit = (k: number) => { if (alpha[k] && !seen[k]) { seen[k] = 1; queue[end++] = k; } };
      if (x > 0) visit(i - 1);
      if (x < w - 1) visit(i + 1);
      if (i >= w) visit(i - w);
      if (i < n - w) visit(i + w);
    }
    if (end < minArea) for (let q = 0; q < end; q++) alpha[queue[q]] = 0;
  }
  const r = Math.round(bg.soften * Math.max(w, h) / 1000);
  if (r > 0) { boxBlur(alpha, w, h, r); boxBlur(alpha, w, h, r); }
  return alpha;
}

/** Blurs `a` in place with a (2r+1)-wide box, rows then columns. Edges repeat the last pixel. */
function boxBlur(a: Uint8ClampedArray, w: number, h: number, r: number) {
  const line = new Float32Array(Math.max(w, h)), k = 1 / (2 * r + 1);
  const pass = (len: number, count: number, at: (line: number, i: number) => number) => {
    for (let l = 0; l < count; l++) {
      for (let i = 0; i < len; i++) line[i] = a[at(l, i)];
      let sum = 0;
      for (let i = -r; i <= r; i++) sum += line[Math.min(len - 1, Math.max(0, i))];
      for (let i = 0; i < len; i++) {
        a[at(l, i)] = sum * k + 0.5;
        sum += line[Math.min(len - 1, i + r + 1)] - line[Math.max(0, i - r)];
      }
    }
  };
  pass(w, h, (y, x) => y * w + x);
  pass(h, w, (x, y) => y * w + x);
}
