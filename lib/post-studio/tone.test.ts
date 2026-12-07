import { describe, expect, it } from 'vitest';
import { applyEdit, blueWeight, NO_EDIT } from './tone';

const one = (r: number, g: number, b: number, patch: Partial<typeof NO_EDIT>) => {
  const out = applyEdit({ data: new Uint8ClampedArray([r, g, b, 255]), width: 1, height: 1 }, { ...NO_EDIT, ...patch }).data;
  return [out[0], out[1], out[2]];
};

describe('blues', () => {
  it('counts cyanotype blues and not paper or warm tones', () => {
    expect(blueWeight(40 / 255, 80 / 255, 170 / 255)).toBeGreaterThan(0.9);
    expect(blueWeight(246 / 255, 246 / 255, 244 / 255)).toBe(0);
    expect(blueWeight(240 / 255, 238 / 255, 250 / 255)).toBe(0);
    expect(blueWeight(200 / 255, 120 / 255, 60 / 255)).toBe(0);
  });

  it('turns a purple-ish blue towards turquoise without touching the paper', () => {
    const [r, g, b] = one(60, 70, 180, { blueHue: 1 });
    expect(g).toBeGreaterThan(70 + 8);
    expect(r).toBeLessThan(60);
    expect(b).toBeGreaterThan(150);
    expect(one(246, 246, 244, { blueHue: 1, blueSat: 1, blueLight: -1 })).toEqual([246, 246, 244]);
  });

  it('turns towards violet the other way', () => {
    const [r, , ] = one(40, 90, 180, { blueHue: -1 });
    expect(r).toBeGreaterThan(40 + 8);
  });

  it('deepens and lightens the blues', () => {
    expect(one(40, 80, 170, { blueLight: -1 })[2]).toBeLessThan(170);
    expect(one(40, 80, 170, { blueLight: 1 })[0]).toBeGreaterThan(40);
  });
});
