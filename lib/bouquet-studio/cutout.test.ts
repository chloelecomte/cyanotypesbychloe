import { describe, expect, it } from 'vitest';
import {
  applyEdits, autoMask, cropFor, DEFAULT_CUT, EDIT_ERASE, EDIT_KEEP, editsFromRgba, editsToRgba, findGroups, hasClearEdges, lab, measurePaper,
  paintStroke, subjectBounds,
} from './cutout';

type RGB = [number, number, number];
/** A w × h scan: paper (optionally shaded darker toward the right), with `paint` drawing on it. */
function scan(w: number, h: number, paint: (set: (x: number, y: number, c: RGB) => void) => void, shade = 0, alpha = 255) {
  const d = new Uint8ClampedArray(w * h * 4);
  const set = (x: number, y: number, c: RGB) => d.set([...c, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const v = 250 - Math.round(shade * x / w);
    d.set([v, v, v - 2, alpha], (y * w + x) * 4);
  }
  paint(set);
  return d;
}
const rect = (set: (x: number, y: number, c: RGB) => void, x0: number, y0: number, x1: number, y1: number, c: RGB) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y, c);
};
const cut = { ...DEFAULT_CUT, soften: 0 };

describe('cutting out a flower', () => {
  it('converts to Lab', () => {
    const [L, a, b] = lab(255, 255, 255);
    expect(L).toBeCloseTo(100, 0);
    expect(Math.abs(a)).toBeLessThan(0.5);
    expect(Math.abs(b)).toBeLessThan(0.5);
    expect(lab(255, 0, 0)[1]).toBeGreaterThan(70);
  });

  it('removes the paper around it', () => {
    const d = scan(120, 120, set => rect(set, 40, 40, 80, 80, [200, 90, 120]));
    const m = autoMask(d, 120, 120, cut);
    expect(m[0]).toBe(0);
    expect(m[60 * 120 + 60]).toBe(255);
  });

  it('keeps a pale petal that is nearly as light as the paper', () => {
    const d = scan(120, 120, set => rect(set, 40, 40, 80, 80, [246, 222, 232]));
    expect(autoMask(d, 120, 120, cut)[60 * 120 + 60]).toBe(255);
  });

  it('removes paper that is shaded darker toward one side', () => {
    const d = scan(160, 100, set => rect(set, 60, 30, 100, 70, [180, 60, 90]), 40);
    const m = autoMask(d, 160, 100, cut);
    expect(m[50 * 160 + 155]).toBe(0); // the darkest paper
    expect(m[50 * 160 + 80]).toBe(255);
  });

  it('clears enclosed paper, but not a small pale streak in a petal', () => {
    const d = scan(200, 200, set => {
      rect(set, 40, 40, 160, 160, [120, 80, 160]);
      rect(set, 70, 70, 130, 130, [250, 250, 248]); // paper showing between florets
      rect(set, 50, 145, 52, 147, [250, 250, 248]); // a tiny highlight
    });
    const m = autoMask(d, 200, 200, cut);
    expect(m[100 * 200 + 100]).toBe(0);
    expect(m[146 * 200 + 51]).toBe(255);
    expect(autoMask(d, 200, 200, { ...cut, holes: false })[100 * 200 + 100]).toBe(255);
  });

  it('measures the paper colour under a flower from the paper around it', () => {
    const d = scan(200, 200, set => rect(set, 60, 60, 140, 140, [30, 30, 90]));
    const p = measurePaper(d, 200, 200), mid = Math.floor(p.gh / 2) * p.gw + Math.floor(p.gw / 2);
    expect(p.rgb[mid * 3]).toBeGreaterThan(240);
  });

  it('keeps the whole image when removal is off, with its own transparency', () => {
    const d = scan(60, 60, set => rect(set, 20, 20, 40, 40, [200, 90, 120]), 0, 0);
    const m = autoMask(d, 60, 60, { ...DEFAULT_CUT, on: false });
    expect(m[0]).toBe(0);
    expect(m[30 * 60 + 30]).toBe(255);
  });

  it('finds separate flowers on one scan, with a loose petal joining the nearest', () => {
    const d = scan(300, 200, set => {
      rect(set, 20, 40, 80, 160, [200, 90, 120]);
      rect(set, 84, 60, 87, 63, [200, 90, 120]); // a loose bit beside the first
      rect(set, 200, 30, 270, 170, [60, 120, 60]);
    });
    const m = autoMask(d, 300, 200, cut), g = findGroups(m, 300, 200);
    expect(g).toHaveLength(2);
    expect(g[0].x).toBe(20);
    expect(g[0].x + g[0].w).toBe(87);
    expect(g[1].x).toBe(200);
  });

  it('keeps flowers apart when their boxes overlap but they never come close', () => {
    // Two L shapes, one leaning over the other's foot, like a stem beside a neighbour's leaves.
    const d = scan(300, 200, set => {
      rect(set, 20, 20, 30, 180, [60, 120, 60]); rect(set, 20, 170, 150, 180, [60, 120, 60]);
      rect(set, 270, 20, 280, 140, [200, 90, 120]); rect(set, 120, 20, 280, 30, [200, 90, 120]);
    });
    expect(findGroups(autoMask(d, 300, 200, cut), 300, 200)).toHaveLength(2);
  });

  it('keeps a pale patch enclosed in a petal, while clearing paper showing through', () => {
    const d = scan(120, 120, set => {
      rect(set, 10, 10, 110, 110, [200, 90, 120]);
      rect(set, 25, 25, 45, 45, [233, 224, 212]); // pale, near the paper but not it
      rect(set, 70, 70, 90, 90, [250, 250, 248]); // the paper itself
    });
    const m = autoMask(d, 120, 120, cut);
    expect(m[35 * 120 + 35]).toBe(255);
    expect(m[80 * 120 + 80]).toBe(0);
  });

  it('keeps only its own flower in a crop', () => {
    const d = scan(300, 200, set => {
      rect(set, 5, 40, 65, 160, [200, 90, 120]);
      rect(set, 76, 30, 280, 170, [60, 120, 60]);
    });
    const m = autoMask(d, 300, 200, cut), [first] = findGroups(m, 300, 200);
    const c = cropFor(first, 300, 200);
    expect(c.isolate.cut).toEqual([true, true, true, false]);
    // The crop of the first flower reaches into the second; isolate drops it.
    const crop = new Uint8ClampedArray(c.w * c.h * 4);
    for (let y = 0; y < c.h; y++) crop.set(d.subarray(((c.y + y) * 300 + c.x) * 4, ((c.y + y) * 300 + c.x + c.w) * 4), y * c.w * 4);
    const own = autoMask(crop, c.w, c.h, { ...cut, isolate: c.isolate });
    expect(own[(100 - c.y) * c.w + (30 - c.x)]).toBe(255);
    expect(c.x + c.w).toBeGreaterThan(76);
    expect(own[(100 - c.y) * c.w + (c.w - 1)]).toBe(0);
  });

  it('keeps its flower when a neighbour reaching into the crop comes close to it', () => {
    // A crop of the second flower: a leaf of the first comes in from the cut left side, almost
    // touching the second's own leaf. Only the neighbour's leaf goes.
    const d = scan(200, 200, set => {
      rect(set, 100, 20, 150, 180, [90, 90, 200]); rect(set, 45, 150, 100, 160, [60, 140, 60]);
      rect(set, 0, 150, 43, 160, [60, 120, 60]);
    });
    const isolate = { box: [45 / 200, 20 / 200, 105 / 200, 160 / 200] as [number, number, number, number], cut: [false, false, false, true] as [boolean, boolean, boolean, boolean] };
    const own = autoMask(d, 200, 200, { ...cut, isolate });
    expect(own[100 * 200 + 125]).toBe(255); // the flower stays
    expect(own[155 * 200 + 60]).toBe(255); // with its leaf
    expect(own[155 * 200 + 20]).toBe(0); // the neighbour's leaf goes
  });

  it('applies brush marks over the automatic mask', () => {
    const auto = new Uint8ClampedArray([0, 255, 128, 128]);
    expect([...applyEdits(auto, new Uint8Array([EDIT_KEEP, EDIT_ERASE, 0, EDIT_ERASE]))]).toEqual([255, 0, 128, 0]);
    expect(applyEdits(auto, null)).toBe(auto);
  });

  it('paints a round stroke', () => {
    const e = new Uint8Array(20 * 20);
    paintStroke(e, 20, 20, 5, 10, 15, 10, 2, EDIT_ERASE);
    expect(e[10 * 20 + 10]).toBe(EDIT_ERASE);
    expect(e[12 * 20 + 15]).toBe(EDIT_ERASE);
    expect(e[13 * 20 + 10]).toBe(0);
  });

  it('trims to the flower, with a little room', () => {
    const a = new Uint8ClampedArray(100 * 100);
    for (let y = 30; y < 70; y++) for (let x = 40; x < 60; x++) a[y * 100 + x] = 255;
    expect(subjectBounds(a, 100, 100, 0)).toEqual({ x: 40, y: 30, w: 20, h: 40 });
    expect(subjectBounds(new Uint8ClampedArray(100), 10, 10)).toBeNull();
  });

  it('spots an image that is already cut out', () => {
    expect(hasClearEdges(scan(40, 40, () => {}, 0, 0), 40, 40)).toBe(true);
    expect(hasClearEdges(scan(40, 40, () => {}), 40, 40)).toBe(false);
  });

  it('round-trips brush marks through an image', () => {
    const e = new Uint8Array([0, 1, 2, 0, 2]);
    expect([...editsFromRgba(editsToRgba(e))]).toEqual([...e]);
  });
});
