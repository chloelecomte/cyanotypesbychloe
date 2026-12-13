import { describe, expect, it } from 'vitest';
import { patternRect, cyanotypeTone, duplicateOf, itemBounds, snapMove, fileName, fittingDpi, fromItem, itemAt, newBouquet, toItem, BLUE_RGB, PAPER_RGB, type Item } from './bouquet';
import { VASES, vasePath } from './vases';

const item = (p: Partial<Item> = {}): Item => ({
  id: 'a', kind: 'flower', ref: 'f', x: 0.5, y: 0.5, h: 0.2, aspect: 0.5, rot: 0, flip: false, style: 'photo', color: '#fff', ...p,
});

describe('placing items', () => {
  it('maps points into an item and back, through rotation and flipping', () => {
    for (const it of [item(), item({ rot: 30 }), item({ rot: -75, flip: true, x: 0.3, y: 0.7 })]) {
      const p = fromItem(it, 0.2, 0.9, 800, 1000);
      const q = toItem(it, p.x, p.y, 800, 1000);
      expect(q.u).toBeCloseTo(0.2);
      expect(q.v).toBeCloseTo(0.9);
    }
  });

  it('finds the centre and corners of an unrotated item', () => {
    const it = item();
    expect(toItem(it, 400, 500, 800, 1000)).toEqual({ u: 0.5, v: 0.5 });
    // 200 px tall, 100 px wide, centred at (400, 500).
    const c = toItem(it, 350, 400, 800, 1000);
    expect(c.u).toBeCloseTo(0);
    expect(c.v).toBeCloseTo(0);
  });

  it('picks the topmost solid item', () => {
    const items = [item({ id: 'back' }), item({ id: 'front' })];
    expect(itemAt(items, 400, 500, 800, 1000, () => true)?.id).toBe('front');
    expect(itemAt(items, 400, 500, 800, 1000, it => it.id === 'back')?.id).toBe('back');
    expect(itemAt(items, 10, 10, 800, 1000, () => true)).toBeNull();
  });

  it('lets clicks pass a locked piece for what is behind it', () => {
    const items = [item({ id: 'back' }), item({ id: 'vase', locked: true })];
    expect(itemAt(items, 400, 500, 800, 1000, () => true)?.id).toBe('back');
    expect(itemAt([item({ id: 'vase', locked: true })], 400, 500, 800, 1000, () => true)?.id).toBe('vase');
  });

  it('bounds a turned item', () => {
    const b = itemBounds(item({ rot: 90 }), 800, 1000); // 100 × 200 turned on its side
    expect(b.x0).toBeCloseTo(300);
    expect(b.x1).toBeCloseTo(500);
    expect(b.y0).toBeCloseTo(450);
  });

  it('snaps to the middle of the paper and to its bottom edge', () => {
    // 100 px wide, centre at 405: snaps 5 px left to the middle.
    const s = snapMove(item({ x: 405 / 800, y: 0.5 }), [], 800, 1000, 8);
    expect(s.x * 800).toBeCloseTo(400);
    expect(s.guides.v).toEqual([400]);
    // Bottom at 995: snaps down onto the bottom edge.
    const b = snapMove(item({ x: 0.3, y: 895 / 1000 }), [], 800, 1000, 8);
    expect(b.y * 1000).toBeCloseTo(900);
    expect(b.guides.h).toEqual([1000]);
    expect(b.guides.v).toEqual([]);
  });

  it('lines up centres with other pieces, not their edges', () => {
    const vase = item({ id: 'v', x: 0.3 });
    expect(snapMove(item({ x: 0.3 + 4 / 800, y: 0.2 }), [vase], 800, 1000, 8).x).toBeCloseTo(0.3);
    expect(snapMove(item({ x: 0.3 + 50 / 800, y: 0.2 }), [vase], 800, 1000, 8).guides.v).toEqual([]);
  });

  it('duplicates an item next to the original, inside the paper', () => {
    const d = duplicateOf(item({ x: 0.99 }), 'b');
    expect(d.id).toBe('b');
    expect(d.x).toBe(0.97);
    expect(d.y).toBeCloseTo(0.53);
  });

  it('starts an empty bouquet on black', () => {
    const b = newBouquet('Poppies', 'x');
    expect(b).toMatchObject({ id: 'x', name: 'Poppies', background: '#000000', items: [] });
    expect(b.paper.h).toBeGreaterThan(b.paper.w);
  });
});

describe('vases', () => {
  it('draws closed outlines inside their box', () => {
    for (const v of VASES) {
      const d = vasePath(v);
      expect(d.startsWith('M ')).toBe(true);
      expect(d.endsWith('Z')).toBe(true);
      const nums = d.match(/-?\d+(\.\d+)?/g)!.map(Number);
      expect(Math.min(...nums)).toBeGreaterThanOrEqual(0);
      expect(Math.max(...nums)).toBeLessThanOrEqual(100);
    }
  });

  it('closes a round bottom at the middle of the base', () => {
    const d = vasePath({ profile: [[0, 30], [60, 50], [100, 0]] });
    expect(d).toContain('L 50 100');
  });

  it('is symmetric', () => {
    const d = vasePath({ profile: [[0, 30], [50, 50], [100, 20]] });
    expect(d).toMatch(/^M 20 0 L 80 0 /);
    expect(d).toContain('L 30 100');
  });
});

describe('vase patterns', () => {
  it('cover the vase, centred, and move only as far as they reach past it', () => {
    // A square pattern on a 100 × 200 vase: scaled to 200 × 200, centred.
    expect(patternRect(50, 50, 100, 200)).toEqual({ x: -100, y: -100, w: 200, h: 200 });
    // Moved all the way left: its right edge meets the vase's.
    const r = patternRect(50, 50, 100, 200, 1, 1, 0);
    expect(r.x + r.w).toBe(50);
    expect(patternRect(50, 50, 100, 200, 2).w).toBe(400);
  });
});

describe('output', () => {
  it('previews dark as deep blue and light as paper', () => {
    const px = cyanotypeTone(new Uint8ClampedArray([0, 0, 0, 255, 255, 255, 255, 255]));
    expect([...px.slice(0, 3)]).toEqual([...BLUE_RGB]);
    expect([...px.slice(4, 7)]).toEqual([...PAPER_RGB]);
    expect(px[3]).toBe(255);
  });

  it('lowers the dpi to fit the canvas limit', () => {
    expect(fittingDpi({ w: 12, h: 18 }, 300, { area: 268_435_456, side: 32_767 })).toBe(300);
    expect(fittingDpi({ w: 12, h: 18 }, 300, { area: 16_777_216, side: 16_384 })).toBe(278);
  });

  it('makes safe file names', () => {
    expect(fileName('Poppies / June')).toBe('Poppies June');
    expect(fileName('  ')).toBe('Bouquet');
  });
});
