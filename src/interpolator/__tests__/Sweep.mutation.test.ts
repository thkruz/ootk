import { describe, expect, it } from 'vitest';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '../../main';
import { LagrangeInterpolator } from '../LagrangeInterpolator';
import { VerletBlendInterpolator } from '../VerletBlendInterpolator';

/** Deterministic LCG so the sweep is reproducible. */
function rng(seed: number): () => number {
  let s = seed >>> 0;

  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;

    return s / 4294967296;
  };
}

/** Newton divided-difference polynomial through (xs, ys), independent of the Lagrange basis code. */
function newton(xs: number[], ys: number[], x: number): number {
  const n = xs.length;
  const c = [...ys];

  for (let level = 1; level < n; level++) {
    for (let i = n - 1; i >= level; i--) {
      c[i] = (c[i] - c[i - 1]) / (xs[i] - xs[i - level]);
    }
  }
  let p = c[n - 1];

  for (let k = n - 2; k >= 0; k--) {
    p = p * (x - xs[k]) + c[k];
  }

  return p;
}

/** Nearest sample index; ties go to the later sample; clamped at both ends. */
function nearestIndex(ts: number[], p: number): number {
  const n = ts.length;

  if (p <= ts[0]) {
    return 0;
  }
  if (p >= ts[n - 1]) {
    return n - 1;
  }
  let k = 0;

  while (ts[k + 1] <= p) {
    k++;
  }
  if (ts[k] === p) {
    return k;
  }

  return p - ts[k] >= ts[k + 1] - p ? k + 1 : k;
}

function makeGrid(rand: () => number, n: number): number[] {
  const ts = [Math.round(rand() * 100)];

  for (let i = 1; i < n; i++) {
    // integer gaps 1..9 so exact midpoints and ties are exactly representable
    ts.push(ts[i - 1] + 1 + Math.floor(rand() * 9));
  }

  return ts;
}

function queries(ts: number[], rand: () => number): number[] {
  const q = [ts[0] - 0, ts[ts.length - 1], ts[0] + 0.25, ts[ts.length - 1] - 0.25];

  for (let i = 0; i < ts.length - 1; i++) {
    q.push(ts[i], (ts[i] + ts[i + 1]) / 2, ts[i] + 0.1 * (ts[i + 1] - ts[i]), ts[i] + 0.9 * (ts[i + 1] - ts[i]));
  }
  for (let i = 0; i < 6; i++) {
    q.push(ts[0] + rand() * (ts[ts.length - 1] - ts[0]));
  }

  return q;
}

describe('LagrangeInterpolator window selection sweep', () => {
  const f = (t: number): number => 7000 * Math.sin(t / 6.3) + 40 * Math.cos(t / 1.7);

  for (let seed = 1; seed <= 12; seed++) {
    const rand = rng(seed * 7919);
    const n = 6 + Math.floor(rand() * 30);
    const order = 2 + Math.floor(rand() * 7);
    const ts = makeGrid(rand, n);

    it(`seed ${seed}: n=${n}, order=${order} uses the samples bracketing each interval`, () => {
      const interp = new LagrangeInterpolator(
        Float64Array.from(ts),
        Float64Array.from(ts, f),
        Float64Array.from(ts, (t) => 2 * f(t)),
        Float64Array.from(ts, (t) => -t),
        order,
      );

      for (const p of queries(ts, rand)) {
        const interval = ts.filter((time) => time <= p).length - 1;
        const left = Math.max(0, Math.min(ts.length - order, interval - Math.floor((order - 1) / 2)));
        const wx = ts.slice(left, left + order);
        const j = interp.interpolate(new EpochUTC(p as Seconds))!;
        const want = newton(wx, wx.map(f), p);

        expect(j.position.x).toBeCloseTo(want, 4);
        expect(j.position.y).toBeCloseTo(2 * want, 4);
        expect(j.position.z).toBeCloseTo(-p, 6);
      }
    });
  }

  it('handles the smallest legal grids: order equal to the sample count, and two samples', () => {
    const ts = [0, 4, 9];
    const full = new LagrangeInterpolator(Float64Array.from(ts), Float64Array.from(ts, f), new Float64Array(3), new Float64Array(3), 3);
    const two = new LagrangeInterpolator(Float64Array.from([2, 8]), Float64Array.from([10, 40]), new Float64Array(2), new Float64Array(2), 2);

    for (const p of [0, 1, 4, 6.5, 9]) {
      expect(full.interpolate(new EpochUTC(p as Seconds))!.position.x).toBeCloseTo(newton(ts, ts.map(f), p), 6);
    }
    expect(two.interpolate(new EpochUTC(5 as Seconds))!.position.x).toBeCloseTo(25, 10);
    expect(two.interpolate(new EpochUTC(5 as Seconds))!.velocity.x).toBeCloseTo(5, 10);
  });
});

describe('VerletBlendInterpolator nearest-sample sweep', () => {
  for (let seed = 1; seed <= 12; seed++) {
    const rand = rng(seed * 104729);
    const n = 2 + Math.floor(rand() * 40);
    const ts = makeGrid(rand, n);

    it(`seed ${seed}: n=${n} getCachedState returns the nearest sample, ties to the later one`, () => {
      const eph = ts.map(
        (t, i) => new J2000(
          new EpochUTC(t as Seconds),
          new Vector3D((7000 + i) as Kilometers, 0 as Kilometers, 0 as Kilometers),
          new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond),
        ),
      );
      const v = new VerletBlendInterpolator(eph);

      for (const p of queries(ts, rand)) {
        const got = v.getCachedState(new EpochUTC(p as Seconds))!;

        expect(got.position.x).toBe(7000 + nearestIndex(ts, p));
      }
    });
  }
});
