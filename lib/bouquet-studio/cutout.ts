// Cutting flowers out of scans and photos. Pure functions on pixel arrays, so they run (and are
// tested) anywhere.
//
// 1. The paper: a scan's paper isn't one colour. It is shaded toward the corners, and a little
//    warmer or cooler in places. So its colour is measured on a coarse grid, from the brightest
//    pixels of each cell. Cells covered by flowers are found and filled in from the paper around them.
// 2. Each pixel is compared with the paper under it, in Lab colour. Colour counts more than lightness,
//    so a pale pink petal stands out from white paper while a soft grey shadow doesn't.
// 3. The background is what matches the paper and is connected to the edges. Optionally, enclosed
//    patches of paper go too (between a lupine's florets). Edges are soft.
// 4. Brush marks erase or keep by hand, on top.
//
// A scan holding several flowers is split into groups, one per flower (`findGroups`); each becomes
// its own crop, and `isolate` keeps just that flower in it.

export type Isolate = {
  /** The flower's own box in the crop, as shares of the crop's size: [x, y, w, h]. */
  box: [number, number, number, number];
  /** Sides of the crop that cut through the scan (top, right, bottom, left): anything touching them belongs to a neighbour. */
  cut: [boolean, boolean, boolean, boolean];
};

export type CutSettings = {
  /** Off for an image that is already cut out (a PNG with transparency) or should stay whole. */
  on: boolean;
  /** How different from the paper (in Lab units, colour weighted over lightness) a pixel must be to stay. */
  tolerance: number;
  /** Extra edge softness, in thousandths of the image's long side. */
  soften: number;
  /** Also clears enclosed patches of paper (between florets, leaves and stems). */
  holes: boolean;
  /** Set on a flower split out of a scan with several: keeps only it. */
  isolate?: Isolate | null;
};
export const DEFAULT_CUT: CutSettings = { on: true, tolerance: 9, soften: 0, holes: true, isolate: null };

/** Brush marks, one byte a pixel. */
export const EDIT_AUTO = 0, EDIT_ERASE = 1, EDIT_KEEP = 2;

// ---------- Colour ----------

const LIN = new Float32Array(256);
for (let i = 0; i < 256; i++) { const c = i / 255; LIN[i] = c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }
const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);

/** sRGB (0–255, may be fractional) to CIE Lab, D65. */
export function lab(r: number, g: number, b: number): [number, number, number] {
  const lr = r % 1 || g % 1 || b % 1 ? linF(r) : LIN[r], lg = r % 1 || g % 1 || b % 1 ? linF(g) : LIN[g], lb = r % 1 || g % 1 || b % 1 ? linF(b) : LIN[b];
  const x = f((0.4124 * lr + 0.3576 * lg + 0.1805 * lb) / 0.95047);
  const y = f(0.2126 * lr + 0.7152 * lg + 0.0722 * lb);
  const z = f((0.0193 * lr + 0.1192 * lg + 0.9505 * lb) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function linF(v: number) { const c = Math.min(255, Math.max(0, v)) / 255; return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4; }

/** Lightness counts this much compared with colour, so shading and shadows matter less than hue. */
const L_WEIGHT = 0.6;

// ---------- The paper ----------

export type Paper = { cell: number; gw: number; gh: number; rgb: Float32Array; lab: Float32Array };

/**
 * The paper's colour across the image, on a grid of `cell`-pixel squares. Each cell is measured
 * from its brightest quarter of pixels; cells that are mostly flower (much darker or more colourful
 * than the paper around them) are filled in from their neighbours.
 */
export function measurePaper(rgba: Uint8ClampedArray, w: number, h: number): Paper {
  const cell = Math.max(4, Math.round(Math.max(w, h) / 40)), gw = Math.ceil(w / cell), gh = Math.ceil(h / cell), n = gw * gh;
  const rgb = new Float32Array(n * 3);
  const hist = new Uint32Array(256);
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const x0 = gx * cell, y0 = gy * cell, x1 = Math.min(w, x0 + cell), y1 = Math.min(h, y0 + cell);
    hist.fill(0);
    let count = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const j = (y * w + x) * 4;
      hist[(rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8]++; count++;
    }
    // The brightest quarter.
    let cut = 255, acc = 0;
    while (cut > 0 && (acc += hist[cut]) < count / 4) cut--;
    let r = 0, g = 0, b = 0, k = 0;
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const j = (y * w + x) * 4;
      if (((rgba[j] * 77 + rgba[j + 1] * 150 + rgba[j + 2] * 29) >> 8) >= cut) { r += rgba[j]; g += rgba[j + 1]; b += rgba[j + 2]; k++; }
    }
    const i = gy * gw + gx;
    rgb[i * 3] = r / k; rgb[i * 3 + 1] = g / k; rgb[i * 3 + 2] = b / k;
  }

  // Which cells are paper. The sheet's paper colour is that of its brightest cells; a cell is paper
  // when its colour matches that (a pale pink petal doesn't) and it's about as bright as the brightest
  // cells around it (shading toward the corners is allowed for; a grey leaf isn't).
  const cellLab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) cellLab.set(lab(rgb[i * 3], rgb[i * 3 + 1], rgb[i * 3 + 2]), i * 3);
  const order = Array.from({ length: n }, (_, i) => i).sort((a, b) => cellLab[b * 3] - cellLab[a * 3]).slice(0, Math.max(1, Math.round(n * 0.2)));
  const med = (c: number) => order.map(i => cellLab[i * 3 + c]).sort((a, b) => a - b)[order.length >> 1];
  const pa = med(1), pb = med(2);
  const paper = new Uint8Array(n), R = 8;
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    const Ls: number[] = [];
    for (let y = Math.max(0, gy - R); y <= Math.min(gh - 1, gy + R); y++) for (let x = Math.max(0, gx - R); x <= Math.min(gw - 1, gx + R); x++) Ls.push(cellLab[(y * gw + x) * 3]);
    Ls.sort((a, b) => b - a);
    const ref = Ls[Math.floor(Ls.length * 0.15)], i = gy * gw + gx;
    paper[i] = cellLab[i * 3] >= ref - 3.5 && Math.hypot(cellLab[i * 3 + 1] - pa, cellLab[i * 3 + 2] - pb) < 4 ? 1 : 0;
  }
  // A colourful paper (cream, kraft): if almost nothing passed, trust the brightness alone.
  if (paper.reduce((a, v) => a + v, 0) < n * 0.1) {
    const Ls = Array.from({ length: n }, (_, i) => cellLab[i * 3]).sort((a, b) => b - a), ref = Ls[Math.floor(n * 0.2)];
    for (let i = 0; i < n; i++) paper[i] = cellLab[i * 3] >= ref - 4 ? 1 : 0;
  }
  // Fill the flower cells from the paper cells around them, growing inward.
  let todo = n - paper.reduce((a, v) => a + v, 0);
  const known = paper.slice();
  while (todo > 0) {
    const next = known.slice();
    let filled = 0;
    for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
      const i = gy * gw + gx;
      if (known[i]) continue;
      let r = 0, g = 0, b = 0, k = 0;
      for (let y = Math.max(0, gy - 1); y <= Math.min(gh - 1, gy + 1); y++) for (let x = Math.max(0, gx - 1); x <= Math.min(gw - 1, gx + 1); x++) {
        const q = y * gw + x;
        if (known[q]) { r += rgb[q * 3]; g += rgb[q * 3 + 1]; b += rgb[q * 3 + 2]; k++; }
      }
      if (k) { rgb[i * 3] = r / k; rgb[i * 3 + 1] = g / k; rgb[i * 3 + 2] = b / k; next[i] = 1; filled++; }
    }
    if (!filled) break; // no paper at all: leave the cells as measured
    known.set(next);
    todo -= filled;
  }
  // Smooth out the grid's steps.
  const out = rgb.slice();
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    for (let c = 0; c < 3; c++) {
      let s = 0, k = 0;
      for (let y = Math.max(0, gy - 1); y <= Math.min(gh - 1, gy + 1); y++) for (let x = Math.max(0, gx - 1); x <= Math.min(gw - 1, gx + 1); x++) { s += rgb[(y * gw + x) * 3 + c]; k++; }
      out[(gy * gw + gx) * 3 + c] = s / k;
    }
  }
  const outLab = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) outLab.set(lab(out[i * 3], out[i * 3 + 1], out[i * 3 + 2]), i * 3);
  return { cell, gw, gh, rgb: out, lab: outLab };
}

/** The paper's value at a pixel, from the grid (bilinear), for a grid of 3 values a cell. */
function sample(grid: Float32Array, p: Paper, x: number, y: number, out: Float32Array) {
  const fx = Math.min(p.gw - 1, Math.max(0, (x + 0.5) / p.cell - 0.5)), fy = Math.min(p.gh - 1, Math.max(0, (y + 0.5) / p.cell - 0.5));
  const x0 = Math.floor(fx), y0 = Math.floor(fy), x1 = Math.min(p.gw - 1, x0 + 1), y1 = Math.min(p.gh - 1, y0 + 1), tx = fx - x0, ty = fy - y0;
  for (let c = 0; c < 3; c++) {
    const a = grid[(y0 * p.gw + x0) * 3 + c], b = grid[(y0 * p.gw + x1) * 3 + c], d = grid[(y1 * p.gw + x0) * 3 + c], e = grid[(y1 * p.gw + x1) * 3 + c];
    out[c] = (a * (1 - tx) + b * tx) * (1 - ty) + (d * (1 - tx) + e * tx) * ty;
  }
  return out;
}
export const paperRgbAt = (p: Paper, x: number, y: number, out = new Float32Array(3)) => sample(p.rgb, p, x, y, out);

/** How different each pixel is from the paper under it, in Lab units with lightness down-weighted. */
export function paperDistance(rgba: Uint8ClampedArray, w: number, h: number, p: Paper) {
  const d = new Float32Array(w * h), pl = new Float32Array(3);
  // Lab of every possible pixel would be 16M entries; per pixel is fast enough at a few megapixels.
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      if ((x & 3) === 0) sample(p.lab, p, x + 2, y, pl);
      const j = (y * w + x) * 4, [L, a, b] = lab(rgba[j], rgba[j + 1], rgba[j + 2]);
      // Lighter than the paper hardly counts (a bright spot on the scan glass), darker counts in full.
      const dL = L < pl[0] ? pl[0] - L : (L - pl[0]) * 0.3;
      d[y * w + x] = Math.sqrt((L_WEIGHT * dL) ** 2 + (a - pl[1]) ** 2 + (b - pl[2]) ** 2);
    }
  }
  return d;
}

// ---------- The mask ----------

/** How much of each pixel is flower (0–255), before brush marks. */
export function autoMask(rgba: Uint8ClampedArray, w: number, h: number, cut: CutSettings, paper?: Paper) {
  const n = w * h;
  if (!cut.on) {
    // Keep the image's own transparency, if it has any.
    const a = new Uint8ClampedArray(n);
    for (let i = 0; i < n; i++) a[i] = rgba[i * 4 + 3];
    return a;
  }
  const dist = paperDistance(rgba, w, h, paper ?? measurePaper(rgba, w, h)), t = cut.tolerance;
  // 1 where the pixel matches the paper.
  const near = new Uint8Array(n);
  for (let i = 0; i < n; i++) near[i] = dist[i] < t || rgba[i * 4 + 3] < 128 ? 1 : 0;

  // The background: paper-coloured and connected to the edges.
  const bg = new Uint8Array(n), queue = new Int32Array(n);
  let qt = 0;
  const push = (i: number) => { if (near[i] && !bg[i]) { bg[i] = 1; queue[qt++] = i; } };
  for (let x = 0; x < w; x++) { push(x); push((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { push(y * w); push(y * w + w - 1); }
  for (let qh = 0; qh < qt; qh++) {
    const i = queue[qh], x = i % w;
    if (x > 0) push(i - 1);
    if (x < w - 1) push(i + 1);
    if (i >= w) push(i - w);
    if (i < n - w) push(i + w);
  }
  // Enclosed paper: patches big enough to be paper showing through, not a pale streak in a petal.
  // Paper showing through matches the paper as closely as the paper around the flower does; a pale
  // patch of petal only comes near it.
  if (cut.holes) {
    const minHole = Math.max(6, Math.round((Math.max(w, h) * 0.006) ** 2)), seen = new Uint8Array(n);
    for (let s = 0; s < n; s++) {
      if (!near[s] || bg[s] || seen[s]) continue;
      let end = 0; queue[end++] = s; seen[s] = 1;
      for (let q = 0; q < end; q++) {
        const i = queue[q], x = i % w;
        const visit = (k: number) => { if (near[k] && !bg[k] && !seen[k]) { seen[k] = 1; queue[end++] = k; } };
        if (x > 0) visit(i - 1);
        if (x < w - 1) visit(i + 1);
        if (i >= w) visit(i - w);
        if (i < n - w) visit(i + w);
      }
      if (end < minHole) continue;
      let close = 0;
      for (let q = 0; q < end; q++) if (dist[queue[q]] < t * 0.5) close++;
      if (close >= end * 0.5) for (let q = 0; q < end; q++) bg[queue[q]] = 1;
    }
  }

  // Soft edges: along the border between flower and background, alpha follows how far from the
  // paper the colour is; everywhere else it's all or nothing.
  const alpha = new Uint8ClampedArray(n);
  const lo = t * 0.55, hi = t * 1.6;
  for (let i = 0; i < n; i++) {
    if (bg[i]) {
      alpha[i] = dist[i] <= lo ? 0 : Math.round(255 * Math.min(0.5, (dist[i] - lo) / (hi - lo)));
    } else {
      const x = i % w;
      const edge = (x > 0 && bg[i - 1]) || (x < w - 1 && bg[i + 1]) || (i >= w && bg[i - w]) || (i < n - w && bg[i + w]);
      alpha[i] = edge ? Math.round(255 * Math.max(0.5, Math.min(1, (dist[i] - lo) / (hi - lo)))) : 255;
    }
    if (rgba[i * 4 + 3] < alpha[i]) alpha[i] = rgba[i * 4 + 3];
  }
  dropSpecks(alpha, w, h, Math.max(6, Math.round(n * 4e-5)));
  if (cut.isolate) isolate(alpha, w, h, cut.isolate);
  trimFringe(alpha, w, h, 3);
  const r = Math.round(cut.soften * Math.max(w, h) / 1000);
  if (r > 0) boxBlur(alpha, w, h, r);
  return alpha;
}

/**
 * Clears faint pixels (a soft edge, a shadow) more than `r` pixels from anything solid: what's left of
 * a removed neighbour's edge, which would otherwise print as a ghost of it.
 */
function trimFringe(alpha: Uint8ClampedArray, w: number, h: number, r: number) {
  const near = new Uint8Array(w * h), row = new Uint8Array(w * h);
  // Solid pixels, spread r pixels along rows, then along columns.
  for (let y = 0; y < h; y++) {
    let last = -Infinity;
    for (let x = 0; x < w; x++) { if (alpha[y * w + x] >= 64) last = x; if (x - last <= r) row[y * w + x] = 1; }
    last = Infinity;
    for (let x = w - 1; x >= 0; x--) { if (alpha[y * w + x] >= 64) last = x; if (last - x <= r) row[y * w + x] = 1; }
  }
  for (let x = 0; x < w; x++) {
    let last = -Infinity;
    for (let y = 0; y < h; y++) { if (row[y * w + x]) last = y; if (y - last <= r) near[y * w + x] = 1; }
    last = Infinity;
    for (let y = h - 1; y >= 0; y--) { if (row[y * w + x]) last = y; if (last - y <= r) near[y * w + x] = 1; }
  }
  for (let i = 0; i < w * h; i++) if (!near[i]) alpha[i] = 0;
}

/** Clears islands of flower smaller than `minArea` pixels: dust and paper fibres. */
function dropSpecks(alpha: Uint8ClampedArray, w: number, h: number, minArea: number) {
  for (const c of components(alpha, w, h)) if (c.area < minArea) for (const i of c.pixels) alpha[i] = 0;
}

type Component = { area: number; x0: number; y0: number; x1: number; y1: number; pixels: Int32Array };

/** The separate pieces of flower (alpha ≥ 64), touching diagonally counts, so a thin stem stays one piece. */
function components(alpha: Uint8ClampedArray, w: number, h: number): Component[] {
  const n = w * h, seen = new Uint8Array(n), queue = new Int32Array(n), out: Component[] = [];
  for (let s = 0; s < n; s++) {
    if (alpha[s] < 64 || seen[s]) continue;
    let end = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
    queue[end++] = s; seen[s] = 1;
    for (let q = 0; q < end; q++) {
      const i = queue[q], x = i % w, y = (i - x) / w;
      if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const k = ny * w + nx;
        if (alpha[k] >= 64 && !seen[k]) { seen[k] = 1; queue[end++] = k; }
      }
    }
    out.push({ area: end, x0, y0, x1, y1, pixels: queue.slice(0, end) });
  }
  return out;
}

export type Group = { x: number; y: number; w: number; h: number; area: number };

/**
 * Pieces of flower grouped into flowers: pieces that come close (by their pixels, not their boxes,
 * so a stem leaning over a neighbour's leaves doesn't join them) are one flower, and small pieces
 * (a broken stem, a loose petal) join the nearest.
 */
function groupPieces(alpha: Uint8ClampedArray, w: number, h: number) {
  const pieces = components(alpha, w, h).sort((a, b) => b.area - a.area);
  // Closeness is measured on a grid of cells half the gap across: neighbouring cells are near.
  const cell = Math.max(2, Math.round(Math.max(w, h) * 0.01)), gw = Math.ceil(w / cell);
  const cellsOf = (p: Component) => {
    const out = new Set<number>();
    for (const i of p.pixels) { const x = i % w; out.add(((i - x) / w / cell | 0) * gw + (x / cell | 0)); }
    return out;
  };
  /** How many cells apart (diagonals count as one) the nearest cells of a and b are. */
  const apart = (a: Set<number>, b: Set<number>, within = Infinity) => {
    let best = Infinity;
    for (const c of a) {
      const cx = c % gw, cy = (c - cx) / gw;
      if (within <= 1) {
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) if (b.has((cy + dy) * gw + cx + dx) && cx + dx >= 0 && cx + dx < gw) return 1;
        continue;
      }
      for (const d of b) {
        const dx = d % gw, dist = Math.max(Math.abs(dx - cx), Math.abs((d - dx) / gw - cy));
        if (dist < best) { best = dist; if (best <= 1) return best; }
      }
    }
    return best;
  };
  const groups: (Group & { cells: Set<number>; pieces: Component[] })[] = [];
  for (const p of pieces) {
    const cells = cellsOf(p), big = !groups.length || p.area >= groups[0].area * 0.03;
    let home: (typeof groups)[number] | undefined;
    if (big) home = groups.find(g => apart(cells, g.cells, 1) <= 1);
    else {
      // A small piece far from everything still belongs to the nearest flower.
      let best = Infinity;
      for (const g of groups) { const d = apart(cells, g.cells); if (d < best) { best = d; home = g; } }
    }
    if (home) {
      const x1 = Math.max(home.x + home.w - 1, p.x1), y1 = Math.max(home.y + home.h - 1, p.y1);
      home.x = Math.min(home.x, p.x0); home.y = Math.min(home.y, p.y0); home.w = x1 - home.x + 1; home.h = y1 - home.y + 1;
      home.area += p.area; home.pieces.push(p);
      for (const c of cells) home.cells.add(c);
    } else groups.push({ x: p.x0, y: p.y0, w: p.x1 - p.x0 + 1, h: p.y1 - p.y0 + 1, area: p.area, cells, pieces: [p] });
  }
  return groups;
}

/** The flowers in a mask, left to right: each one's box and area. A scan with one flower gives one. */
export function findGroups(alpha: Uint8ClampedArray, w: number, h: number): Group[] {
  const groups = groupPieces(alpha, w, h);
  const largest = Math.max(0, ...groups.map(g => g.area));
  return groups.filter(g => g.area >= largest * 0.03).map(({ x, y, w, h, area }) => ({ x, y, w, h, area })).sort((a, b) => a.x + a.w / 2 - (b.x + b.w / 2));
}

/** Where to crop a flower out of a scan of w × h: its box with room around it, and what `isolate` needs to keep only it. */
export function cropFor(g: Group, w: number, h: number) {
  const pad = Math.round(Math.max(w, h) * 0.06);
  const x0 = Math.max(0, g.x - pad), y0 = Math.max(0, g.y - pad), x1 = Math.min(w, g.x + g.w + pad), y1 = Math.min(h, g.y + g.h + pad);
  const cw = x1 - x0, ch = y1 - y0;
  const iso: Isolate = {
    box: [(g.x - x0) / cw, (g.y - y0) / ch, g.w / cw, g.h / ch],
    cut: [y0 > 0, x1 < w, y1 < h, x0 > 0],
  };
  return { x: x0, y: y0, w: cw, h: ch, isolate: iso };
}

/**
 * Keeps only the flower `iso` describes. Pieces cut off by a side of the crop belong to neighbours
 * and go first, so they can't drag this flower out with them; then of what's left, the flowers
 * centred in its box stay.
 */
function isolate(alpha: Uint8ClampedArray, w: number, h: number, iso: Isolate) {
  const [bx, by, bw, bh] = iso.box, [top, right, bottom, left] = iso.cut;
  for (const p of components(alpha, w, h)) {
    if ((top && p.y0 === 0) || (left && p.x0 === 0) || (bottom && p.y1 === h - 1) || (right && p.x1 === w - 1)) for (const i of p.pixels) alpha[i] = 0;
  }
  const groups = groupPieces(alpha, w, h);
  const inBox = (g: Group) => {
    const cx = (g.x + g.w / 2) / w, cy = (g.y + g.h / 2) / h;
    return cx >= bx && cx <= bx + bw && cy >= by && cy <= by + bh;
  };
  // Nothing centred in the box (the flower changed shape with new settings): keep the biggest.
  const keep = groups.some(inBox) ? groups.filter(inBox) : groups.slice(0, 1);
  for (const g of groups) if (!keep.includes(g)) for (const p of g.pieces) for (const i of p.pixels) alpha[i] = 0;
}

/** Blurs `a` in place with a (2r+1)-wide box, rows then columns, twice. Edges repeat the last pixel. */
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
  for (let t = 0; t < 2; t++) { pass(w, h, (y, x) => y * w + x); pass(h, w, (x, y) => y * w + x); }
}

/**
 * Takes the paper out of the colour of see-through edge pixels, so a petal's edge doesn't keep a
 * pale fringe on a dark background: pixel = alpha·flower + (1 − alpha)·paper, solved for flower.
 */
export function unmixEdges(rgba: Uint8ClampedArray, alpha: Uint8ClampedArray, w: number, h: number, p: Paper) {
  const out = new Float32Array(3);
  for (let i = 0; i < alpha.length; i++) {
    const a = alpha[i] / 255;
    if (a <= 0.02 || a >= 0.98) continue;
    const x = i % w, y = (i - x) / w;
    paperRgbAt(p, x, y, out);
    for (let c = 0; c < 3; c++) rgba[i * 4 + c] = (rgba[i * 4 + c] - (1 - a) * out[c]) / a;
  }
  return rgba;
}

// ---------- Brush and trimming ----------

/** The mask with brush marks applied: erased pixels are clear, kept ones solid. */
export function applyEdits(auto: Uint8ClampedArray, edits: Uint8Array | null) {
  if (!edits) return auto;
  const out = new Uint8ClampedArray(auto);
  for (let i = 0; i < out.length; i++) {
    if (edits[i] === EDIT_ERASE) out[i] = 0;
    else if (edits[i] === EDIT_KEEP) out[i] = 255;
  }
  return out;
}

/** Paints a round brush stroke from (x0, y0) to (x1, y1), in pixels, into `edits`. */
export function paintStroke(edits: Uint8Array, w: number, h: number, x0: number, y0: number, x1: number, y1: number, r: number, value: number) {
  const steps = Math.max(1, Math.ceil(Math.hypot(x1 - x0, y1 - y0) / Math.max(1, r / 3)));
  const r2 = r * r;
  for (let s = 0; s <= steps; s++) {
    const cx = x0 + (x1 - x0) * s / steps, cy = y0 + (y1 - y0) * s / steps;
    const ya = Math.max(0, Math.floor(cy - r)), yb = Math.min(h - 1, Math.ceil(cy + r));
    const xa = Math.max(0, Math.floor(cx - r)), xb = Math.min(w - 1, Math.ceil(cx + r));
    for (let y = ya; y <= yb; y++) for (let x = xa; x <= xb; x++) {
      const dx = x - cx, dy = y - cy;
      if (dx * dx + dy * dy <= r2) edits[y * w + x] = value;
    }
  }
}

export type Box = { x: number; y: number; w: number; h: number };

/**
 * The smallest box around everything that is visibly flower, grown by `pad` (a share of its long
 * side) and kept inside the image. Null when nothing is left.
 */
export function subjectBounds(alpha: Uint8ClampedArray, w: number, h: number, pad = 0.02): Box | null {
  let x0 = w, y0 = h, x1 = -1, y1 = -1;
  for (let y = 0; y < h; y++) {
    const row = y * w;
    for (let x = 0; x < w; x++) {
      if (alpha[row + x] > 8) {
        if (x < x0) x0 = x;
        if (x > x1) x1 = x;
        if (y < y0) y0 = y;
        y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const p = Math.round(Math.max(x1 - x0 + 1, y1 - y0 + 1) * pad);
  x0 = Math.max(0, x0 - p); y0 = Math.max(0, y0 - p);
  x1 = Math.min(w - 1, x1 + p); y1 = Math.min(h - 1, y1 + p);
  return { x: x0, y: y0, w: x1 - x0 + 1, h: y1 - y0 + 1 };
}

/** Whether an image already has a transparent background: most of its edge pixels are clear. */
export function hasClearEdges(rgba: Uint8ClampedArray, w: number, h: number) {
  let clear = 0, count = 0;
  const at = (x: number, y: number) => { count++; if (rgba[(y * w + x) * 4 + 3] < 16) clear++; };
  for (let x = 0; x < w; x++) { at(x, 0); at(x, h - 1); }
  for (let y = 1; y < h - 1; y++) { at(0, y); at(w - 1, y); }
  return clear > count * 0.6;
}

/** Brush marks as one byte a pixel, packed into the red channel of an RGBA image so they can be saved as a PNG. */
export function editsToRgba(edits: Uint8Array) {
  const out = new Uint8ClampedArray(edits.length * 4);
  for (let i = 0; i < edits.length; i++) { out[i * 4] = edits[i] * 100; out[i * 4 + 3] = 255; }
  return out;
}
export function editsFromRgba(rgba: Uint8ClampedArray) {
  const out = new Uint8Array(rgba.length / 4);
  for (let i = 0; i < out.length; i++) out[i] = Math.round(rgba[i * 4] / 100);
  return out;
}
