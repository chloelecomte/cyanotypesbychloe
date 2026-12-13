// Simple vase shapes, like a paper cut-out laid on the sheet. Each is a profile: the half-width of
// the vase at heights from its lip (0) to its foot (100), out of a full width of 100. The outline
// is smoothed through those points and mirrored, so every vase is symmetric.

export type Vase = {
  id: string; name: string;
  /** Width over height, as first placed. */
  aspect: number;
  /** [height, half-width] pairs, top to bottom; heights 0–100, half-widths 0–50. */
  profile: [number, number][];
};

export const VASES: Vase[] = [
  { id: 'bottle', name: 'Bottle', aspect: 0.62, profile: [[0, 44], [3, 44], [9, 29], [20, 19], [45, 20], [62, 31], [77, 46], [90, 50], [100, 46]] },
  { id: 'bud', name: 'Bud vase', aspect: 0.4, profile: [[0, 20], [3, 20], [10, 13], [40, 13], [65, 34], [82, 50], [94, 46], [100, 38]] },
  { id: 'cylinder', name: 'Cylinder', aspect: 0.55, profile: [[0, 50], [100, 50]] },
  { id: 'ginger', name: 'Ginger jar', aspect: 0.85, profile: [[0, 26], [7, 26], [12, 35], [28, 50], [60, 47], [88, 38], [100, 34]] },
  { id: 'amphora', name: 'Amphora', aspect: 0.6, profile: [[0, 30], [4, 30], [12, 21], [26, 26], [42, 50], [70, 40], [92, 20], [100, 24]] },
  { id: 'trumpet', name: 'Trumpet', aspect: 0.6, profile: [[0, 50], [30, 30], [62, 15], [85, 17], [94, 28], [100, 32]] },
  { id: 'bowl', name: 'Bowl', aspect: 1.9, profile: [[0, 50], [40, 46], [75, 37], [100, 24]] },
  { id: 'jug', name: 'Jug', aspect: 0.7, profile: [[0, 34], [4, 34], [14, 30], [35, 48], [72, 50], [92, 44], [100, 40]] },
  // Round bottoms: the outline curves all the way in to the middle of the base.
  { id: 'moon', name: 'Moon jar', aspect: 0.92, profile: [[0, 24], [4, 24], [8, 25.5], [12, 27.6], [20, 37.3], [30, 44.4], [52, 50], [70, 46.4], [82, 39], [90, 30.5], [95, 22.2], [98, 14.3], [99.4, 7.9], [100, 0]] },
  { id: 'flask', name: 'Flask', aspect: 0.55, profile: [[0, 13], [3, 13], [7, 10], [30, 10], [38, 13], [42, 18], [48, 34], [56, 44.2], [70, 50], [82, 45.8], [90, 37.3], [95, 27.6], [98, 18], [99.4, 9.9], [100, 0]] },
  { id: 'globe', name: 'Globe', aspect: 0.95, profile: [[0, 17], [4, 17], [8, 13], [12, 15], [16, 20.8], [22, 31.7], [30, 40.3], [40, 46.6], [56, 50], [70, 47.4], [80, 41.9], [88, 34.3], [93, 27.1], [96.5, 19.5], [98.6, 12.5], [99.6, 6.7], [100, 0]] },
  { id: 'teardrop', name: 'Teardrop', aspect: 0.6, profile: [[0, 14], [3, 14], [9, 12], [24, 18], [40, 30], [55, 43], [66, 49.6], [70, 50], [80, 47.1], [88, 40], [93, 32.1], [96.5, 23.4], [98.6, 15.1], [99.6, 8.1], [100, 0]] },
];

export const vase = (id: string) => VASES.find(v => v.id === id) ?? VASES[0];

const r = (v: number) => +v.toFixed(2);

/**
 * The vase's outline as SVG path data in a 100 × 100 box (stretched to the vase's size when drawn).
 * The sides are a Catmull-Rom spline through the profile, so they curve smoothly without corners.
 */
export function vasePath(v: Pick<Vase, 'profile'>) {
  const pts = v.profile.map(([y, hw]) => [50 + Math.min(50, Math.max(0, hw)), y] as const);
  const side: string[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const p0 = pts[Math.max(0, i - 1)], p1 = pts[i], p2 = pts[i + 1], p3 = pts[Math.min(pts.length - 1, i + 2)];
    // Control points can't stick out past the vase's widest point.
    const cx = (x: number) => Math.min(100, Math.max(50, x));
    const c1 = [cx(p1[0] + (p2[0] - p0[0]) / 6), p1[1] + (p2[1] - p0[1]) / 6];
    const c2 = [cx(p2[0] - (p3[0] - p1[0]) / 6), p2[1] - (p3[1] - p1[1]) / 6];
    side.push(`C ${r(c1[0])} ${r(c1[1])} ${r(c2[0])} ${r(c2[1])} ${r(p2[0])} ${r(p2[1])}`);
  }
  // The left side is the right side mirrored and walked back up.
  const mirror = (s: string) => s.replace(/C (.*)/, (_, nums: string) => {
    const n = nums.split(' ').map(Number);
    return `C ${r(100 - n[0])} ${n[1]} ${r(100 - n[2])} ${n[3]} ${r(100 - n[4])} ${n[5]}`;
  });
  const left: string[] = [];
  for (let i = pts.length - 2; i >= 0; i--) {
    // Walk segment i backwards: swap its control points and end at its start.
    const n = side[i].slice(2).split(' ').map(Number), start = pts[i];
    left.push(mirror(`C ${n[2]} ${n[3]} ${n[0]} ${n[1]} ${start[0]} ${start[1]}`));
  }
  const top = pts[0], bottom = pts[pts.length - 1];
  return [`M ${r(100 - top[0])} ${top[1]}`, `L ${r(top[0])} ${top[1]}`, ...side, `L ${r(100 - bottom[0])} ${bottom[1]}`, ...left, 'Z'].join(' ');
}
