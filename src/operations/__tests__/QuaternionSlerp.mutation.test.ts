import { describe, expect, it } from 'vitest';
import { Quaternion } from '../../main';

type V4 = [number, number, number, number];

const unit = (v: V4): V4 => {
  const n = Math.hypot(...v);

  return v.map((c) => c / n) as V4;
};
const dot = (a: V4, b: V4): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3];
const posW = (v: V4): V4 => (v[3] >= 0 ? v : (v.map((c) => -c) as V4));
const arr = (q: Quaternion): V4 => [q.x, q.y, q.z, q.w];
const mk = (v: V4): Quaternion => new Quaternion(v[0], v[1], v[2], v[3]);

/** Published slerp (Shoemake) on arrays, shortest arc, unit result with w >= 0. */
function slerpRef(a: V4, b0: V4, t: number): V4 {
  let b = b0;
  let d = dot(a, b);

  if (d < 0) {
    b = b.map((c) => -c) as V4;
    d = -d;
  }
  const th = Math.acos(Math.min(1, d));
  const s = Math.sin(th);
  const f1 = Math.sin((1 - t) * th) / s;
  const f2 = Math.sin(t * th) / s;

  return posW(unit(a.map((c, i) => f1 * c + f2 * b[i]) as V4));
}

/** Normalised linear interpolation. */
function nlerpRef(a: V4, b: V4, t: number): V4 {
  return posW(unit(a.map((c, i) => (1 - t) * c + t * b[i]) as V4));
}

function expectV(got: V4, want: V4, digits: number): void {
  got.forEach((c, i) => expect(c).toBeCloseTo(want[i], digits));
}

const q0 = unit([0.3, -0.5, 0.2, 0.8]);
const q1 = unit([-0.4, 0.1, 0.6, 0.5]);

describe('Quaternion lerp/slerp about a general axis', () => {
  it('slerp matches the published formula for every component', () => {
    for (const t of [0, 0.1, 0.25, 0.5, 0.9, 1]) {
      expectV(arr(mk(q0).slerp(mk(q1), t)), slerpRef(q0, q1, t), 12);
    }
  });

  it('slerp takes the short way round when the dot product is negative', () => {
    const neg = q1.map((c) => -c) as V4;

    expect(dot(q0, neg)).toBeLessThan(0);
    for (const t of [0.2, 0.5, 0.8]) {
      expectV(arr(mk(q0).slerp(mk(neg), t)), slerpRef(q0, q1, t), 12);
    }
  });

  it('slerp of orthogonal quaternions (dot exactly zero) interpolates toward q, not -q', () => {
    const a = new Quaternion(0, 0, 0, 1);
    const b = new Quaternion(1, 0, 0, 0);

    expect(a.dot(b)).toBe(0);
    expectV(arr(a.slerp(b, 0.5)), [Math.SQRT1_2, 0, 0, Math.SQRT1_2], 12);
    expectV(arr(a.slerp(b, 0.25)), [Math.sin(Math.PI / 8), 0, 0, Math.cos(Math.PI / 8)], 12);
  });

  it('uses true slerp at dot exactly 0.9995 and nlerp above it', () => {
    const w = 0.9995;
    const r = Math.sqrt(1 - w * w);
    const ax = unit([1, -2, 2, 0]);
    const a = new Quaternion(0, 0, 0, 1);
    const b: V4 = [r * ax[0], r * ax[1], r * ax[2], w];

    expect(a.dot(mk(b))).toBe(w);
    // at the threshold the exact formula applies (nlerp differs by ~3e-6 at t = 0.25)
    expectV(arr(a.slerp(mk(b), 0.25)), slerpRef([0, 0, 0, 1], b, 0.25), 11);
    expect(Math.abs(arr(a.slerp(mk(b), 0.25))[0] - nlerpRef([0, 0, 0, 1], b, 0.25)[0])).toBeGreaterThan(1e-7);

    // above the threshold the code uses normalised lerp
    const w2 = 0.9999;
    const r2 = Math.sqrt(1 - w2 * w2);
    const c: V4 = [r2 * ax[0], r2 * ax[1], r2 * ax[2], w2];

    expectV(arr(a.slerp(mk(c), 0.25)), nlerpRef([0, 0, 0, 1], c, 0.25), 13);
  });

  it('slerp with a non-identity start uses its w component (near threshold, general axis)', () => {
    const base = unit([0.2, 0.4, -0.3, 0.7]);
    const phi = 0.02; // dot = cos(0.02) = 0.9998 > 0.9995 -> nlerp
    // p orthogonal to base (Gram-Schmidt on a fixed vector)
    const v: V4 = [1, 0, 0, 0];
    const p = unit(v.map((c, i) => c - dot(v, base) * base[i]) as V4);
    const end = base.map((c, i) => Math.cos(phi) * c + Math.sin(phi) * p[i]) as V4;

    expectV(arr(mk(base).slerp(mk(end), 0.3)), nlerpRef(base, end, 0.3), 13);
    // below the threshold: true slerp
    const phi2 = 0.2;
    const end2 = base.map((c, i) => Math.cos(phi2) * c + Math.sin(phi2) * p[i]) as V4;

    expectV(arr(mk(base).slerp(mk(end2), 0.3)), slerpRef(base, end2, 0.3), 12);
  });

  it('lerp normalises and flips to w >= 0', () => {
    for (const t of [0, 0.3, 1]) {
      expectV(arr(mk(q0).lerp(mk(q1), t)), nlerpRef(q0, q1, t), 13);
    }
    const flipped = mk(q0).lerp(mk([-q0[0], -q0[1], -q0[2], -q0[3]]), 0.2);

    expect(flipped.w).toBeGreaterThanOrEqual(0);
  });
});
