import { describe, expect, it } from 'vitest';
import { backgroundMask, edgeColor } from './background';

/** A w × h RGBA image filled with `bg`, with `paint` drawing on it. */
function image(w: number, h: number, bg: number[], paint: (set: (x: number, y: number, c: number[]) => void) => void) {
  const d = new Uint8ClampedArray(w * h * 4);
  const set = (x: number, y: number, c: number[]) => d.set([...c, 255], (y * w + x) * 4);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) set(x, y, bg);
  paint(set);
  return d;
}
const WHITE = [252, 252, 252], PETAL = [220, 150, 120];
const rect = (set: (x: number, y: number, c: number[]) => void, x0: number, y0: number, x1: number, y1: number, c: number[]) => {
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(x, y, c);
};

describe('background removal', () => {
  it('reads the background colour from the edges', () => {
    const d = image(50, 50, WHITE, set => rect(set, 10, 10, 40, 40, PETAL));
    expect(edgeColor(d, 50, 50)).toEqual(WHITE);
  });

  it('removes the background around the subject, but keeps light areas inside it', () => {
    const d = image(100, 100, WHITE, set => {
      rect(set, 20, 20, 80, 80, PETAL);
      rect(set, 45, 45, 55, 55, WHITE); // a light centre, enclosed by petal
    });
    const m = backgroundMask(d, 100, 100, { tolerance: 45, soften: 0 });
    const at = (x: number, y: number) => m[y * 100 + x];
    expect(at(5, 5)).toBe(0);
    expect(at(95, 50)).toBe(0);
    expect(at(30, 30)).toBe(255);
    expect(at(50, 50)).toBe(255);
  });

  it('removes enclosed gaps when asked: big ones, and small ones of the background colour, but not small highlights', () => {
    const GRAY = [228, 228, 228];
    const d = image(100, 100, WHITE, set => {
      rect(set, 10, 10, 90, 90, PETAL);
      rect(set, 20, 20, 50, 50, GRAY); // a gap between stems: enclosed, slightly gray
      rect(set, 70, 70, 72, 72, [235, 225, 215]); // a small highlight, close to the background but not it
      rect(set, 60, 25, 65, 30, WHITE); // a small gap of the background colour itself
    });
    const off = backgroundMask(d, 100, 100, { tolerance: 45, soften: 0 });
    expect(off[35 * 100 + 35]).toBe(255);
    const on = backgroundMask(d, 100, 100, { tolerance: 45, gaps: true, soften: 0 });
    const at = (x: number, y: number) => on[y * 100 + x];
    expect(at(35, 35)).toBe(0);
    expect(at(71, 71)).toBe(255);
    expect(at(62, 27)).toBe(0);
    expect(at(60, 60)).toBe(255);
    expect(at(5, 5)).toBe(0);
  });

  it('drops dust specks on the background', () => {
    const d = image(100, 100, WHITE, set => {
      rect(set, 20, 20, 80, 80, PETAL);
      rect(set, 5, 90, 6, 91, [60, 60, 60]);
    });
    const m = backgroundMask(d, 100, 100, { tolerance: 45, soften: 0 });
    expect(m[90 * 100 + 5]).toBe(0);
  });

  it('softens the edge', () => {
    const d = image(100, 100, WHITE, set => rect(set, 20, 20, 80, 80, PETAL));
    const m = backgroundMask(d, 100, 100, { tolerance: 45, soften: 30 });
    const edge = m[50 * 100 + 20];
    expect(edge).toBeGreaterThan(0);
    expect(edge).toBeLessThan(255);
    expect(m[50 * 100 + 50]).toBe(255);
    expect(m[2 * 100 + 2]).toBe(0);
  });
});
