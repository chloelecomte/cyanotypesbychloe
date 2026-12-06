// Squaring up a phone photo of a print: finding the paper's corners, working out the print's true
// shape, and a perspective warp that turns the tilted paper back into a flat rectangle.
// Everything works on plain pixel arrays, so it runs (and is tested) without a canvas.
import { FULL_CROP, type Crop } from './crop';

export type Pt = { x: number; y: number };
/** The paper's corners, clockwise on screen: top-left, top-right, bottom-right, bottom-left. */
export type Quad = [Pt, Pt, Pt, Pt];
export type Pixels = { data: Uint8ClampedArray; width: number; height: number };

/** Paper sizes offered for the output shape, as width : height in portrait. */
export const PAPER_RATIOS = [
  { id: 'auto', label: 'As measured', w: 0, h: 0 },
  { id: '4x6', label: '4 × 6 in', w: 4, h: 6 },
  { id: '5x7', label: '5 × 7 in', w: 5, h: 7 },
  { id: '8x10', label: '8 × 10 in', w: 8, h: 10 },
  { id: '9x12', label: '9 × 12 in', w: 9, h: 12 },
  { id: '11x14', label: '11 × 14 in', w: 11, h: 14 },
  { id: 'letter', label: 'Letter', w: 8.5, h: 11 },
  { id: 'a5', label: 'A5', w: 148, h: 210 },
  { id: 'a4', label: 'A4', w: 210, h: 297 },
  { id: 'a3', label: 'A3', w: 297, h: 420 },
  { id: 'square', label: 'Square', w: 1, h: 1 },
] as const;
export type RatioId = (typeof PAPER_RATIOS)[number]['id'];

export const wholeImage = (w: number, h: number): Quad => [{ x: 0, y: 0 }, { x: w, y: 0 }, { x: w, y: h }, { x: 0, y: h }];
const dist = (a: Pt, b: Pt) => Math.hypot(a.x - b.x, a.y - b.y);

/** Puts four points in Quad order (clockwise from the top-left). */
export function orderQuad(pts: Pt[]): Quad {
  const cx = pts.reduce((s, p) => s + p.x, 0) / 4, cy = pts.reduce((s, p) => s + p.y, 0) / 4;
  const byAngle = [...pts].sort((a, b) => Math.atan2(a.y - cy, a.x - cx) - Math.atan2(b.y - cy, b.x - cx));
  let first = 0;
  byAngle.forEach((p, i) => { if (p.x + p.y < byAngle[first].x + byAngle[first].y) first = i; });
  return [0, 1, 2, 3].map(i => byAngle[(first + i) % 4]) as Quad;
}

/** Turns the output a quarter turn clockwise: the corner that was bottom-left becomes the top-left. */
export const turnQuad = (q: Quad): Quad => [q[3], q[0], q[1], q[2]];

/**
 * Finds the paper in a photo, expected small (about 500 px across). Candidates come two ways: the
 * biggest region that differs from the table around it, and every four-sided shape made from the
 * photo's long straight edges. Each is scored by how much of its outline really has an edge along
 * it, so a vase or a hand over part of one side, or paper whose picture looks like the table, still
 * works. Returns null if nothing paper-shaped stands out.
 */
export function detectQuad(img: Pixels): Quad | null {
  const { width: w, height: h } = img, n = w * h;
  const edges = edgeMap(img);
  const cands = lineQuads(edges);
  const region = regionQuad(img);
  if (region) cands.push(region);
  let best: Quad | null = null, bestScore = -Infinity;
  for (const q of cands) {
    const area = quadArea(q) / n;
    if (!(area > 0.06 && area < 0.995) || !convex(q)) continue;
    const s = scoreQuad(edges, q);
    if (s.min < MIN_SIDE || s.mean < MIN_MEAN) continue;
    // The length of outline backed by an edge, less a penalty for the length that isn't. So the whole
    // paper beats a band of its picture (more edge found), and beats a shape that runs on past it onto
    // the table (edge missing there).
    const score = s.found - MISSING * s.missing;
    if (score > bestScore) { bestScore = score; best = q; }
  }
  return best;
}

/** The least share of any one side, and of all four together, that must have an edge along it. */
const MIN_SIDE = 0.45, MIN_MEAN = 0.7, MISSING = 1.5;

/** The region way of finding the paper: what the table, reachable from the photo's edges, doesn't cover. */
function regionQuad(img: Pixels): Quad | null {
  const { data, width: w, height: h } = img, n = w * h;
  // The background: the median colour of a thin ring around the edge of the photo.
  const ring = Math.max(2, Math.round(Math.min(w, h) * 0.02));
  const rs: number[] = [], gs: number[] = [], bs: number[] = [];
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    if (x >= ring && x < w - ring && y >= ring && y < h - ring) continue;
    const i = (y * w + x) * 4; rs.push(data[i]); gs.push(data[i + 1]); bs.push(data[i + 2]);
  }
  const med = (a: number[]) => a.sort((p, q) => p - q)[a.length >> 1];
  const bg = [med(rs), med(gs), med(bs)];

  // How far each pixel is from the background, split into paper / not paper by Otsu's threshold.
  // Colour counts for more than brightness: a mid-blue in a print can be as bright as a grey table,
  // but the table is never that blue.
  const opp = (r: number, g: number, b: number) => [0.3 * r + 0.59 * g + 0.11 * b, r - g, (r + g) / 2 - b];
  const ob = opp(bg[0], bg[1], bg[2]);
  const d = new Uint8Array(n), hist = new Float64Array(256);
  for (let i = 0; i < n; i++) {
    const o = opp(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]);
    const v = Math.min(255, Math.round(Math.sqrt((o[0] - ob[0]) ** 2 + 2.5 * ((o[1] - ob[1]) ** 2 + (o[2] - ob[2]) ** 2)) * 0.75));
    d[i] = v; hist[v]++;
  }
  const t = Math.max(18, otsu(hist, n));
  let mask = new Uint8Array(n);
  for (let i = 0; i < n; i++) mask[i] = d[i] > t ? 1 : 0;
  // An opening wipes out thin things like veins in a countertop or the grain of a table.
  const r = Math.max(1, Math.round(Math.min(w, h) / 250));
  mask = dilate(erode(mask, w, h, r), w, h, r);
  // The table is whatever background is reachable from the photo's edges; anything it can't reach
  // (the paper, and every tone inside it, however table-like) is paper.
  const table = new Uint8Array(n), stack = new Int32Array(n);
  let top = 0;
  const seed = (i: number) => { if (!mask[i] && !table[i]) { table[i] = 1; stack[top++] = i; } };
  for (let x = 0; x < w; x++) { seed(x); seed((h - 1) * w + x); }
  for (let y = 0; y < h; y++) { seed(y * w); seed(y * w + w - 1); }
  while (top) {
    const i = stack[--top], x = i % w;
    if (x > 0) seed(i - 1);
    if (x < w - 1) seed(i + 1);
    if (i >= w) seed(i - w);
    if (i < n - w) seed(i + w);
  }
  for (let i = 0; i < n; i++) mask[i] = table[i] ? 0 : 1;

  const comp = largestComponent(mask, w, h);
  if (!comp || comp.size < n * 0.08 || comp.size > n * 0.97) return null;

  // The region's outline: every pixel of it with a neighbour outside. Using all of them (not just
  // the outermost) keeps the paper's real edges even where something touching it sticks out.
  const outline: Pt[] = [], m = comp.mask;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!m[i]) continue;
    if (x === 0 || x === w - 1 || y === 0 || y === h - 1 || !m[i - 1] || !m[i + 1] || !m[i - w] || !m[i + w]) outline.push({ x: x + 0.5, y: y + 0.5 });
  }
  const hull = convexHull(outline);
  if (hull.length < 4) return null;
  return refine(orderQuad(reduceTo4(hull)), outline, Math.max(w, h));
}

type EdgeMap = { mag: Float32Array; dir: Float32Array; edge: Uint8Array; w: number; h: number };

/**
 * The photo's edges: how strong the change in colour is at each pixel, its direction (the normal,
 * 0–π), and the thinned-out pixels that sit on an edge. Colour counts as well as brightness, so pale
 * paper on a pale table of another tint still shows.
 */
function edgeMap(img: Pixels): EdgeMap {
  const { data, width: w, height: h } = img, n = w * h;
  // Brightness and two colour axes, softened a little so the grain of a table or the paper's
  // texture doesn't make edges of its own.
  const ch = [new Float32Array(n), new Float32Array(n), new Float32Array(n)];
  for (let i = 0; i < n; i++) {
    const r = data[i * 4], g = data[i * 4 + 1], b = data[i * 4 + 2];
    ch[0][i] = 0.3 * r + 0.59 * g + 0.11 * b; ch[1][i] = 1.3 * (r - g); ch[2][i] = 1.3 * ((r + g) / 2 - b);
  }
  const blurred = ch.map(c => boxBlur(boxBlur(c, w, h), w, h));
  const mag = new Float32Array(n), dir = new Float32Array(n);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    // Di Zenzo's colour gradient: the direction in which the three channels change most together.
    let xx = 0, yy = 0, xy = 0;
    for (const c of blurred) {
      const gx = (c[i - w + 1] + 2 * c[i + 1] + c[i + w + 1] - c[i - w - 1] - 2 * c[i - 1] - c[i + w - 1]) / 4;
      const gy = (c[i + w - 1] + 2 * c[i + w] + c[i + w + 1] - c[i - w - 1] - 2 * c[i - w] - c[i - w + 1]) / 4;
      xx += gx * gx; yy += gy * gy; xy += gx * gy;
    }
    const a = Math.atan2(2 * xy, xx - yy) / 2;
    const l = (xx + yy) / 2 + Math.sqrt(((xx - yy) / 2) ** 2 + xy * xy);
    mag[i] = Math.sqrt(l);
    dir[i] = a < 0 ? a + Math.PI : a;
  }
  // Thin each edge to its crest, and drop the faint ones.
  const edge = new Uint8Array(n);
  for (let y = 2; y < h - 2; y++) for (let x = 2; x < w - 2; x++) {
    const i = y * w + x, m = mag[i];
    if (m < EDGE_MIN) continue;
    const dx = Math.round(Math.cos(dir[i])), dy = Math.round(Math.sin(dir[i]));
    if (m >= mag[i + dy * w + dx] && m >= mag[i - dy * w - dx]) edge[i] = 1;
  }
  return { mag, dir, edge, w, h };
}

/** The faintest step, in brightness levels, still counted as an edge. */
const EDGE_MIN = 5;

function boxBlur(src: Float32Array, w: number, h: number): Float32Array {
  const a = new Float32Array(src.length), b = new Float32Array(src.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    a[i] = (src[x > 0 ? i - 1 : i] + src[i] + src[x < w - 1 ? i + 1 : i]) / 3;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    b[i] = (a[y > 0 ? i - w : i] + a[i] + a[y < h - 1 ? i + w : i]) / 3;
  }
  return b;
}

type Line = { theta: number; rho: number; votes: number };

/**
 * Four-sided shapes made from the photo's long straight edges: a Hough transform finds the lines,
 * then every pair of roughly horizontal ones is crossed with every pair of roughly vertical ones.
 */
function lineQuads(e: EdgeMap): Quad[] {
  const { w, h, edge, dir } = e;
  const T = 180, diag = Math.ceil(Math.hypot(w, h)), R = 2 * diag + 1;
  const cos = new Float32Array(T), sin = new Float32Array(T);
  for (let t = 0; t < T; t++) { cos[t] = Math.cos((t * Math.PI) / T); sin[t] = Math.sin((t * Math.PI) / T); }
  // Each edge pixel votes only for lines running along it (its normal, give or take 2°), which keeps
  // the texture of a table from adding up to lines that aren't there.
  const acc = new Float32Array(T * R);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = y * w + x;
    if (!edge[i]) continue;
    const t0 = Math.round((dir[i] / Math.PI) * T);
    for (let k = -2; k <= 2; k++) {
      const t = (t0 + k + T) % T, r = Math.round(x * cos[t] + y * sin[t]) + diag;
      acc[t * R + r]++;
    }
  }
  // The strongest lines, each clearly apart from the others.
  const minVotes = Math.min(w, h) * 0.12, lines: Line[] = [];
  const order: number[] = [];
  for (let i = 0; i < acc.length; i++) if (acc[i] >= minVotes) order.push(i);
  order.sort((a, b) => acc[b] - acc[a]);
  for (const i of order) {
    if (lines.length >= 28) break;
    const t = Math.floor(i / R), rho = (i % R) - diag, theta = (t * Math.PI) / T;
    const near = lines.some(l => {
      let dt = Math.abs(l.theta - theta), dr = Math.abs(l.rho - rho);
      if (dt > Math.PI / 2) { dt = Math.PI - dt; dr = Math.abs(l.rho + rho); } // the same line from the other side
      return dt < (4 * Math.PI) / 180 && dr < Math.min(w, h) * 0.02;
    });
    if (!near) lines.push({ theta, rho, votes: acc[i] });
  }
  // The accumulator's steps are coarse, so fit each line exactly to the edge pixels along it.
  for (const l of lines) Object.assign(l, fitToEdges(e, l));
  // Roughly horizontal lines have their normal pointing up or down.
  const across = lines.filter(l => Math.abs(l.theta - Math.PI / 2) < Math.PI / 4);
  const down = lines.filter(l => Math.abs(l.theta - Math.PI / 2) >= Math.PI / 4);
  const pairs = (ls: Line[], horizontal: boolean) => {
    const out: [Line, Line][] = [], span = horizontal ? h : w;
    for (let a = 0; a < ls.length; a++) for (let b = a + 1; b < ls.length; b++) {
      let dt = Math.abs(ls[a].theta - ls[b].theta);
      if (dt > Math.PI / 2) dt = Math.PI - dt;
      if (dt > (30 * Math.PI) / 180) continue; // sides of a print photographed at a slant still nearly agree
      // Far enough apart where they cross the middle of the photo.
      const at = (l: Line) => horizontal
        ? (l.rho - (w / 2) * Math.cos(l.theta)) / Math.sin(l.theta)
        : (l.rho - (h / 2) * Math.sin(l.theta)) / Math.cos(l.theta);
      if (Math.abs(at(ls[a]) - at(ls[b])) > span * 0.15) out.push([ls[a], ls[b]]);
    }
    return out;
  };
  const toLine = (l: Line) => ({ x: l.rho * Math.cos(l.theta), y: l.rho * Math.sin(l.theta), dx: -Math.sin(l.theta), dy: Math.cos(l.theta) });
  const quads: Quad[] = [], slack = Math.max(w, h) * 0.01;
  for (const [h1, h2] of pairs(across, true)) for (const [v1, v2] of pairs(down, false)) {
    const pts: Pt[] = [];
    for (const a of [h1, h2]) for (const b of [v1, v2]) {
      const p = intersect(toLine(a), toLine(b));
      if (p && p.x > -slack && p.y > -slack && p.x < w + slack && p.y < h + slack) pts.push(p);
    }
    if (pts.length === 4) quads.push(orderQuad(pts));
  }
  return quads;
}

/** How closely an edge pixel must face the same way as a line to count as part of it. */
const FACING = (14 * Math.PI) / 180;

/** A Hough line moved to the least-squares fit of the edge pixels within a couple of pixels of it, facing its way. */
function fitToEdges(e: EdgeMap, l: Line): Line {
  const { w, h, edge, dir } = e, c = Math.cos(l.theta), s = Math.sin(l.theta), pts: Pt[] = [];
  // Walk along the line rather than over the whole photo.
  const along = Math.abs(s) > Math.abs(c);
  for (let a = 0; a < (along ? w : h); a++) {
    const b0 = along ? (l.rho - a * c) / s : (l.rho - a * s) / c;
    for (let d = -2; d <= 2; d++) {
      const x = along ? a : Math.round(b0 + d), y = along ? Math.round(b0 + d) : a;
      if (x < 0 || y < 0 || x >= w || y >= h) continue;
      const i = y * w + x;
      if (!edge[i]) continue;
      let dd = Math.abs(dir[i] - l.theta);
      if (dd > Math.PI / 2) dd = Math.PI - dd;
      if (dd < FACING) pts.push({ x, y });
    }
  }
  if (pts.length < 10) return l;
  const f = fitLine(pts);
  // Back to normal form: the normal is the fitted direction turned a quarter, kept on l's side.
  let theta = Math.atan2(f.dx, -f.dy);
  if (theta < 0) theta += Math.PI;
  if (theta >= Math.PI) theta -= Math.PI;
  const rho = f.x * Math.cos(theta) + f.y * Math.sin(theta);
  let dt = Math.abs(theta - l.theta);
  if (dt > Math.PI / 2) dt = Math.PI - dt;
  return dt < (3 * Math.PI) / 180 ? { ...l, theta, rho } : l;
}

function convex(q: Quad) {
  let sign = 0;
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4], c = q[(k + 2) % 4];
    const z = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(z) < 1e-9) return false;
    if (sign && Math.sign(z) !== sign) return false;
    sign = Math.sign(z);
  }
  return true;
}

/**
 * How much of each side of `q` has an edge running along it (an edge pixel within a couple of pixels,
 * facing the same way), from 0 to 1. A side that runs on past the paper's corner loses its overhang,
 * and the stretch nearest each corner counts double, so a corner has to be a real one.
 */
function scoreQuad(e: EdgeMap, q: Quad): { min: number; mean: number; found: number; missing: number } {
  const { w, h, edge, dir } = e, N = 60, reach = 2, tol = FACING;
  let min = 1, sum = 0, found = 0, missing = 0;
  for (let k = 0; k < 4; k++) {
    const a = q[k], b = q[(k + 1) % 4], len = dist(a, b);
    const ux = (b.x - a.x) / len, uy = (b.y - a.y) / len, nx = -uy, ny = ux;
    let normal = Math.atan2(ny, nx);
    if (normal < 0) normal += Math.PI;
    if (normal >= Math.PI) normal -= Math.PI;
    let got = 0, of = 0;
    for (let s = 0; s < N; s++) {
      const t = 0.02 + (0.96 * s) / (N - 1), weight = t < 0.15 || t > 0.85 ? 2 : 1;
      const px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t;
      let hit = false;
      for (let d = -reach; d <= reach && !hit; d++) {
        const x = Math.round(px + nx * d), y = Math.round(py + ny * d);
        if (x < 0 || y < 0 || x >= w || y >= h) continue;
        const i = y * w + x;
        if (!edge[i]) continue;
        let dd = Math.abs(dir[i] - normal);
        if (dd > Math.PI / 2) dd = Math.PI - dd;
        hit = dd < tol;
      }
      of += weight;
      if (hit) got += weight;
    }
    const c = got / of;
    min = Math.min(min, c); sum += c;
    found += c * len; missing += (1 - c) * len;
  }
  return { min, mean: sum / 4, found, missing };
}

function otsu(hist: Float64Array, total: number) {
  let sum = 0;
  for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, at = 0;
  for (let i = 0; i < 256; i++) {
    wB += hist[i]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += i * hist[i];
    const mB = sumB / wB, mF = (sum - sumB) / wF, between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; at = i; }
  }
  return at;
}

/** A square erosion, done as a row pass then a column pass. */
function erode(m: Uint8Array, w: number, h: number, r: number) { return morph(m, w, h, r, 0); }
function dilate(m: Uint8Array, w: number, h: number, r: number) { return morph(m, w, h, r, 1); }
function morph(m: Uint8Array, w: number, h: number, r: number, want: 0 | 1) {
  const a = new Uint8Array(m.length), b = new Uint8Array(m.length);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 1 - want;
    for (let k = Math.max(0, x - r); k <= Math.min(w - 1, x + r); k++) if (m[y * w + k] === want) { v = want; break; }
    a[y * w + x] = v;
  }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    let v = 1 - want;
    for (let k = Math.max(0, y - r); k <= Math.min(h - 1, y + r); k++) if (a[k * w + x] === want) { v = want; break; }
    b[y * w + x] = v;
  }
  return b;
}

function largestComponent(m: Uint8Array, w: number, h: number) {
  const label = new Int32Array(m.length), stack = new Int32Array(m.length);
  let best = 0, bestSize = 0, next = 0;
  for (let s = 0; s < m.length; s++) {
    if (!m[s] || label[s]) continue;
    next++; let top = 0, size = 0;
    stack[top++] = s; label[s] = next;
    while (top) {
      const i = stack[--top]; size++;
      const x = i % w, y = (i - x) / w;
      if (x > 0 && m[i - 1] && !label[i - 1]) { label[i - 1] = next; stack[top++] = i - 1; }
      if (x < w - 1 && m[i + 1] && !label[i + 1]) { label[i + 1] = next; stack[top++] = i + 1; }
      if (y > 0 && m[i - w] && !label[i - w]) { label[i - w] = next; stack[top++] = i - w; }
      if (y < h - 1 && m[i + w] && !label[i + w]) { label[i + w] = next; stack[top++] = i + w; }
    }
    if (size > bestSize) { bestSize = size; best = next; }
  }
  if (!best) return null;
  const out = new Uint8Array(m.length);
  for (let i = 0; i < m.length; i++) out[i] = label[i] === best ? 1 : 0;
  return { mask: out, size: bestSize };
}

function convexHull(pts: Pt[]): Pt[] {
  const p = [...pts].sort((a, b) => a.x - b.x || a.y - b.y);
  const cross = (o: Pt, a: Pt, b: Pt) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Pt[] = [], upper: Pt[] = [];
  for (const q of p) { while (lower.length >= 2 && cross(lower[lower.length - 2], lower[lower.length - 1], q) <= 0) lower.pop(); lower.push(q); }
  for (let i = p.length - 1; i >= 0; i--) { const q = p[i]; while (upper.length >= 2 && cross(upper[upper.length - 2], upper[upper.length - 1], q) <= 0) upper.pop(); upper.push(q); }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)];
}

/** Drops hull points one at a time, always the one whose loss shrinks the shape least, until four are left. */
function reduceTo4(hull: Pt[]): Pt[] {
  const p = [...hull];
  const tri = (a: Pt, b: Pt, c: Pt) => Math.abs((b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x)) / 2;
  while (p.length > 4) {
    let at = 0, least = Infinity;
    for (let i = 0; i < p.length; i++) {
      const loss = tri(p[(i + p.length - 1) % p.length], p[i], p[(i + 1) % p.length]);
      if (loss < least) { least = loss; at = i; }
    }
    p.splice(at, 1);
  }
  return p;
}

export function quadArea(q: Quad) {
  let a = 0;
  for (let i = 0; i < 4; i++) { const p = q[i], r = q[(i + 1) % 4]; a += p.x * r.y - r.x * p.y; }
  return Math.abs(a) / 2;
}

/**
 * Fits a straight line through the outline points along each side (ignoring the ends, where a
 * bent or torn corner would pull it off) and puts the corners where those lines cross.
 */
function refine(q: Quad, outline: Pt[], size: number): Quad {
  const tol = size * 0.012;
  const lines = q.map((a, k) => {
    const b = q[(k + 1) % 4], len = dist(a, b), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    const near = outline.filter(p => {
      const t = ((p.x - a.x) * ux + (p.y - a.y) * uy) / len;
      return t > 0.12 && t < 0.88 && Math.abs((p.x - a.x) * uy - (p.y - a.y) * ux) < tol;
    });
    return near.length >= 8 ? fitLine(near) : null;
  });
  const out = q.map((corner, k) => {
    const l1 = lines[(k + 3) % 4], l2 = lines[k];
    const x = l1 && l2 && intersect(l1, l2);
    return x && dist(x, corner) < size * 0.05 ? x : corner;
  });
  return out as Quad;
}

/** A total-least-squares line: a point on it and its direction. */
function fitLine(pts: Pt[]) {
  let mx = 0, my = 0;
  for (const p of pts) { mx += p.x; my += p.y; }
  mx /= pts.length; my /= pts.length;
  let sxx = 0, sxy = 0, syy = 0;
  for (const p of pts) { const dx = p.x - mx, dy = p.y - my; sxx += dx * dx; sxy += dx * dy; syy += dy * dy; }
  const angle = Math.atan2(2 * sxy, sxx - syy) / 2;
  return { x: mx, y: my, dx: Math.cos(angle), dy: Math.sin(angle) };
}

function intersect(a: ReturnType<typeof fitLine>, b: ReturnType<typeof fitLine>): Pt | null {
  const den = a.dx * b.dy - a.dy * b.dx;
  if (Math.abs(den) < 1e-6) return null;
  const t = ((b.x - a.x) * b.dy - (b.y - a.y) * b.dx) / den;
  return { x: a.x + t * a.dx, y: a.y + t * a.dy };
}

/**
 * The print's true width : height, worked out from how its corners are foreshortened (Zhang & He's
 * whiteboard method, which also recovers the camera's focal length). A photo taken almost straight on
 * doesn't pin down the focal length, so a typical phone lens is assumed then, which matters little.
 */
export function measureRatio(q: Quad, imgW: number, imgH: number): number {
  const naive = (dist(q[0], q[1]) + dist(q[3], q[2])) / (dist(q[0], q[3]) + dist(q[1], q[2]));
  const cx = imgW / 2, cy = imgH / 2;
  const m = (p: Pt) => [p.x - cx, p.y - cy, 1];
  const [m1, m2, m4, m3] = q.map(m); // m1 top-left, m2 top-right, m3 bottom-left, m4 bottom-right
  const k2 = dot(cross3(m1, m4), m3) / dot(cross3(m2, m4), m3);
  const k3 = dot(cross3(m1, m4), m2) / dot(cross3(m3, m4), m2);
  const n2 = m2.map((v, i) => k2 * v - m1[i]), n3 = m3.map((v, i) => k3 * v - m1[i]);
  const diag = Math.hypot(imgW, imgH);
  let f2 = -(n2[0] * n3[0] + n2[1] * n3[1]) / (n2[2] * n3[2]);
  if (!(f2 > (0.3 * diag) ** 2 && f2 < (4 * diag) ** 2)) f2 = (0.8 * diag) ** 2;
  const r = Math.sqrt((n2[0] ** 2 + n2[1] ** 2 + f2 * n2[2] ** 2) / (n3[0] ** 2 + n3[1] ** 2 + f2 * n3[2] ** 2));
  return isFinite(r) && r > naive / 1.6 && r < naive * 1.6 ? r : naive;
}
const cross3 = (a: number[], b: number[]) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Width : height of the output: a paper size (turned to match the measured shape) or the measured ratio. */
export function outputRatio(id: RatioId, measured: number) {
  const p = PAPER_RATIOS.find(r => r.id === id);
  if (!p || p.id === 'auto') return measured;
  const portrait = p.w / p.h;
  return measured > 1 ? 1 / portrait : portrait;
}

/** The paper sizes within 2.5% of a measured shape, closest first. */
export function nearestPaper(measured: number): (typeof PAPER_RATIOS)[number][] {
  const r = measured > 1 ? 1 / measured : measured, err = (p: (typeof PAPER_RATIOS)[number]) => Math.abs(Math.log(r / (p.w / p.h)));
  return PAPER_RATIOS.filter(p => p.id !== 'auto' && err(p) < 0.025).sort((a, b) => err(a) - err(b));
}

/**
 * Output size in pixels: about as sharp as the paper is in the photo, at the given shape (of the whole
 * straightened paper), keeping just the `crop` of it, no bigger than `max`.
 */
export function outputSize(q: Quad, ratio: number, trim: number, max: number, crop: Crop = FULL_CROP) {
  const across = Math.max(dist(q[0], q[1]), dist(q[3], q[2])), down = Math.max(dist(q[0], q[3]), dist(q[1], q[2]));
  const long = Math.max(across, down) * (1 - 2 * trim);
  const w = (ratio >= 1 ? long : long * ratio) * crop.w, h = (ratio >= 1 ? long / ratio : long) * crop.h;
  const s = Math.min(1, max / Math.max(w, h));
  return { w: Math.max(1, Math.round(w * s)), h: Math.max(1, Math.round(h * s)) };
}

/** The 3×3 projective map (row-major) taking the unit square's corners (0,0),(1,0),(1,1),(0,1) to the quad. */
export function squareToQuad(q: Quad): number[] {
  const [p0, p1, p2, p3] = q;
  const dx1 = p1.x - p2.x, dx2 = p3.x - p2.x, dy1 = p1.y - p2.y, dy2 = p3.y - p2.y;
  const sx = p0.x - p1.x + p2.x - p3.x, sy = p0.y - p1.y + p2.y - p3.y;
  let g = 0, h = 0;
  if (Math.abs(sx) > 1e-9 || Math.abs(sy) > 1e-9) {
    const den = dx1 * dy2 - dx2 * dy1;
    g = (sx * dy2 - dx2 * sy) / den;
    h = (dx1 * sy - sx * dy1) / den;
  }
  return [
    p1.x - p0.x + g * p1.x, p3.x - p0.x + h * p3.x, p0.x,
    p1.y - p0.y + g * p1.y, p3.y - p0.y + h * p3.y, p0.y,
    g, h, 1,
  ];
}

/**
 * Warps the paper inside `q` (in `src` pixels) to a flat outW × outH image, cutting `trim` (a share of
 * each side) off every edge and then keeping just the `crop` of what's left. Sampling is bilinear.
 */
export function warp(src: Pixels, q: Quad, outW: number, outH: number, trim = 0, crop: Crop = FULL_CROP): Pixels {
  const m = squareToQuad(q), out = new Uint8ClampedArray(outW * outH * 4);
  const { data, width: sw, height: shh } = src, span = 1 - 2 * trim;
  for (let y = 0; y < outH; y++) {
    const v = trim + span * (crop.y + crop.h * (y + 0.5) / outH);
    for (let x = 0; x < outW; x++) {
      const u = trim + span * (crop.x + crop.w * (x + 0.5) / outW);
      const z = m[6] * u + m[7] * v + 1;
      const fx = (m[0] * u + m[1] * v + m[2]) / z - 0.5, fy = (m[3] * u + m[4] * v + m[5]) / z - 0.5;
      const x0 = Math.max(0, Math.min(sw - 1, Math.floor(fx))), y0 = Math.max(0, Math.min(shh - 1, Math.floor(fy)));
      const x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(shh - 1, y0 + 1);
      const ax = Math.max(0, Math.min(1, fx - x0)), ay = Math.max(0, Math.min(1, fy - y0));
      const i00 = (y0 * sw + x0) * 4, i10 = (y0 * sw + x1) * 4, i01 = (y1 * sw + x0) * 4, i11 = (y1 * sw + x1) * 4;
      const o = (y * outW + x) * 4;
      for (let c = 0; c < 3; c++) {
        const top = data[i00 + c] + (data[i10 + c] - data[i00 + c]) * ax;
        const bot = data[i01 + c] + (data[i11 + c] - data[i01 + c]) * ax;
        out[o + c] = top + (bot - top) * ay;
      }
      out[o + 3] = 255;
    }
  }
  return { data: out, width: outW, height: outH };
}

/**
 * Sharpens corners found on a small image using a bigger one (`q` in `img`'s pixels): along each
 * side it looks across the edge at many points for the sharpest step between paper and table, fits a
 * line through those, and puts the corners where the lines cross. Sides it can't place stay as they were.
 */
export function snapEdges(img: Pixels, q: Quad): Quad {
  const { data, width: w, height: h } = img, size = Math.max(w, h), reach = Math.max(4, size * 0.012);
  const lum = (x: number, y: number) => {
    const x0 = Math.max(0, Math.min(w - 2, Math.floor(x))), y0 = Math.max(0, Math.min(h - 2, Math.floor(y)));
    const ax = Math.max(0, Math.min(1, x - x0)), ay = Math.max(0, Math.min(1, y - y0));
    const at = (xx: number, yy: number) => { const i = (yy * w + xx) * 4; return data[i] * 0.3 + data[i + 1] * 0.59 + data[i + 2] * 0.11; };
    const top = at(x0, y0) + (at(x0 + 1, y0) - at(x0, y0)) * ax, bot = at(x0, y0 + 1) + (at(x0 + 1, y0 + 1) - at(x0, y0 + 1)) * ax;
    return top + (bot - top) * ay;
  };
  const cx = q.reduce((s, p) => s + p.x, 0) / 4, cy = q.reduce((s, p) => s + p.y, 0) / 4;
  const lines = q.map((a, k) => {
    const b = q[(k + 1) % 4], len = dist(a, b), ux = (b.x - a.x) / len, uy = (b.y - a.y) / len;
    // The normal, pointing out of the paper.
    let nx = uy, ny = -ux;
    if ((a.x - cx) * nx + (a.y - cy) * ny < 0) { nx = -nx; ny = -ny; }
    const hits: { p: Pt; g: number }[] = [];
    for (let i = 0; i < 48; i++) {
      const t = 0.08 + (0.84 * i) / 47, px = a.x + (b.x - a.x) * t, py = a.y + (b.y - a.y) * t;
      // A profile across the edge, a little smoothed, from inside the paper to outside.
      const steps = Math.ceil(reach * 4), prof: number[] = [];
      for (let s = 0; s <= steps; s++) {
        const d = -reach + (2 * reach * s) / steps;
        let v = 0;
        for (const o of [-1, 0, 1]) v += lum(px + nx * d + ux * o, py + ny * d + uy * o);
        prof.push(v / 3);
      }
      let best = 0, at = -1;
      for (let s = 2; s < prof.length - 2; s++) {
        const g = prof[s + 2] + prof[s + 1] - prof[s - 1] - prof[s - 2];
        if (Math.abs(g) > Math.abs(best)) { best = g; at = s; }
      }
      if (at < 0 || Math.abs(best) < 24) continue;
      // Sub-step accuracy from a parabola through the neighbouring gradients.
      const g = (s: number) => Math.abs(prof[Math.min(prof.length - 1, s + 1)] - prof[Math.max(0, s - 1)]);
      const l = g(at - 1), c = g(at), r = g(at + 1), off = l - 2 * c + r !== 0 ? Math.max(-0.5, Math.min(0.5, (l - r) / (2 * (l - 2 * c + r)))) : 0;
      const d = -reach + (2 * reach * (at + off)) / steps;
      hits.push({ p: { x: px + nx * d, y: py + ny * d }, g: best });
    }
    // Keep the steps that go the usual way (paper lighter than the table, or darker) and lie on a line.
    const sign = Math.sign(hits.reduce((s, x) => s + Math.sign(x.g), 0)) || 1;
    let pts = hits.filter(x => Math.sign(x.g) === sign).map(x => x.p);
    if (pts.length < 12) return null;
    for (let pass = 0; pass < 2; pass++) {
      const l = fitLine(pts), off = pts.map(p => Math.abs((p.x - l.x) * l.dy - (p.y - l.y) * l.dx));
      const mad = [...off].sort((m, n) => m - n)[off.length >> 1] || 0.5;
      const keep = pts.filter((_, i) => off[i] <= Math.max(1, 3 * mad));
      if (keep.length < 12) break;
      pts = keep;
    }
    return fitLine(pts);
  });
  return q.map((corner, k) => {
    const l1 = lines[(k + 3) % 4], l2 = lines[k];
    const x = l1 && l2 && intersect(l1, l2);
    return x && dist(x, corner) < size * 0.03 ? x : corner;
  }) as Quad;
}
