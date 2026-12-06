import { describe, expect, it } from 'vitest';
import { aspectValue, cropRatio, dragCrop, fitAspect, flipAspect, FULL_CROP, tidyCrop, turnCrop, type Crop } from './crop';
import { outputSize, turnQuad, warp, wholeImage, type Pixels } from './straighten';

const close = (a: Crop, b: Crop) => (['x', 'y', 'w', 'h'] as const).forEach(k => expect(a[k]).toBeCloseTo(b[k], 6));
const inside = (c: Crop) => {
  expect(c.x).toBeGreaterThanOrEqual(-1e-9); expect(c.y).toBeGreaterThanOrEqual(-1e-9);
  expect(c.x + c.w).toBeLessThanOrEqual(1 + 1e-9); expect(c.y + c.h).toBeLessThanOrEqual(1 + 1e-9);
};

describe('crop shapes', () => {
  it('reads and flips shapes', () => {
    expect(aspectValue('free', 1.5)).toBeNull();
    expect(aspectValue('original', 1.5)).toBe(1.5);
    expect(aspectValue('4:5', 1.5)).toBeCloseTo(0.8);
    expect(flipAspect('4:5')).toBe('5:4');
    expect(flipAspect('original')).toBe('original');
  });

  it('fits the biggest crop of a shape, centred where it was', () => {
    const c = fitAspect(FULL_CROP, 1.5, 1); // a square on a 3:2 image
    close(c, { x: 1 / 6, y: 0, w: 2 / 3, h: 1 });
    expect(cropRatio(c, 1.5)).toBeCloseTo(1);
    const left = fitAspect({ x: 0, y: 0, w: 0.2, h: 0.2 }, 1.5, 1);
    expect(left.x).toBe(0); // pushed back inside the image
  });

  it('drops a crop that keeps everything', () => {
    expect(tidyCrop(FULL_CROP)).toBeNull();
    expect(tidyCrop({ x: 0.1, y: 0, w: 0.9, h: 1 })).not.toBeNull();
  });
});

describe('dragCrop', () => {
  it('moves without leaving the image', () => {
    const c = dragCrop({ x: 0.2, y: 0.2, w: 0.5, h: 0.5 }, 'move', 0.6, -0.5, 1.5, null);
    close(c, { x: 0.5, y: 0, w: 0.5, h: 0.5 });
  });

  it('drags free edges and corners, keeping a minimum size', () => {
    close(dragCrop(FULL_CROP, 'se', -0.25, -0.5, 1.5, null), { x: 0, y: 0, w: 0.75, h: 0.5 });
    close(dragCrop(FULL_CROP, 'w', 0.3, 0.9, 1.5, null), { x: 0.3, y: 0, w: 0.7, h: 1 });
    const tiny = dragCrop(FULL_CROP, 'e', -5, 0, 1, null);
    expect(tiny.w).toBeCloseTo(0.05);
  });

  it('holds a shape from every handle and stays inside', () => {
    const R = 1.5, a = 0.8, start = fitAspect({ x: 0.3, y: 0.3, w: 0.3, h: 0.3 }, R, a);
    for (const h of ['n', 's', 'e', 'w', 'ne', 'nw', 'se', 'sw'] as const) {
      for (const [dx, dy] of [[0.1, 0.05], [-0.2, 0.3], [2, 2], [-2, -2]]) {
        const c = dragCrop(start, h, dx, dy, R, a);
        expect(cropRatio(c, R)).toBeCloseTo(a, 6);
        inside(c);
      }
    }
  });

  it('keeps the opposite corner still', () => {
    const start = { x: 0.2, y: 0.2, w: 0.4, h: 0.4 }, c = dragCrop(start, 'nw', -0.1, -0.05, 1, 1);
    expect(c.x + c.w).toBeCloseTo(0.6); expect(c.y + c.h).toBeCloseTo(0.6);
    expect(c.w).toBeCloseTo(0.5); // the further pull wins
  });
});

describe('cropping in the warp', () => {
  // Four flat quarters: red, green / blue, white.
  function quarters(n: number): Pixels {
    const data = new Uint8ClampedArray(n * n * 4);
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const c = y < n / 2 ? (x < n / 2 ? [255, 0, 0] : [0, 255, 0]) : (x < n / 2 ? [0, 0, 255] : [255, 255, 255]);
      data.set([...c, 255], (y * n + x) * 4);
    }
    return { data, width: n, height: n };
  }
  const centre = (p: Pixels) => Array.from(p.data.slice(((p.height >> 1) * p.width + (p.width >> 1)) * 4, ((p.height >> 1) * p.width + (p.width >> 1)) * 4 + 3));

  it('keeps just the cropped part, at full sharpness', () => {
    const img = quarters(80), q = wholeImage(80, 80), crop = { x: 0.5, y: 0, w: 0.5, h: 0.5 };
    const size = outputSize(q, 1, 0, 4096, crop);
    expect(size).toEqual({ w: 40, h: 40 });
    expect(centre(warp(img, q, size.w, size.h, 0, crop))).toEqual([0, 255, 0]);
  });

  it('turns the crop with the photo', () => {
    const img = quarters(80), q = wholeImage(80, 80), crop = { x: 0.5, y: 0, w: 0.5, h: 0.5 }; // the green quarter
    const turned = warp(img, turnQuad(q), 40, 40, 0, turnCrop(crop));
    expect(centre(turned)).toEqual([0, 255, 0]);
    close(turnCrop(turnCrop(turnCrop(turnCrop(crop)))), crop);
  });
});
