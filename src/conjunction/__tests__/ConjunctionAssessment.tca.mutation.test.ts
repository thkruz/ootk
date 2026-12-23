/**
 * @file ConjunctionAssessment TCA search on synthetic one-dimensional encounters
 * @description The secondary moves along the x axis relative to a nearly stationary primary, so the
 * range is exactly |g(t)| and its rate is g'(t). The expected TCA of every scenario is known
 * analytically. The propagation counts check that the Lipschitz pruning of the default search
 * (branch and bound) does its job; they are exact because the scenarios are piecewise linear.
 */

/* eslint-disable max-classes-per-file */
import {
  ConjunctionAssessment,
  CovarianceFrame,
  StateCovariance,
  EpochUTC,
  ForceModel,
  J2000,
  Kilometers,
  KilometersPerSecond,
  Propagator,
  Seconds,
  Tle,
  Vector3D,
} from '../../main';

const t0 = EpochUTC.fromDateTimeString('2025-01-19T12:00:00.000Z');

/** Primary: fixed position, tiny velocity (only its direction matters for the RIC frame). */
class StillPropagator extends Propagator {
  calls = 0;

  propagate(epoch: EpochUTC): J2000 {
    this.calls++;

    return new J2000(epoch, new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers), new Vector3D(0 as KilometersPerSecond, 0.001 as KilometersPerSecond, 0 as KilometersPerSecond));
  }

  reset(): void { /* stateless */ }
  checkpoint(): number {
    return 0;
  }
  restore(): void { /* stateless */ }
  clearCheckpoints(): void { /* stateless */ }
  get state(): J2000 {
    return this.propagate(t0);
  }
}

/** Secondary: x offset g(t) from the primary with velocity g'(t) (t in seconds from t0). */
class OffsetXPropagator extends Propagator {
  times: number[] = [];

  constructor(private readonly g_: (t: number) => number, private readonly dg_: (t: number) => number) {
    super();
  }

  propagate(epoch: EpochUTC): J2000 {
    const t = epoch.posix - t0.posix;

    this.times.push(t);

    return new J2000(
      epoch,
      new Vector3D((7000 + this.g_(t)) as Kilometers, 0 as Kilometers, 0 as Kilometers),
      new Vector3D(this.dg_(t) as KilometersPerSecond, 0.001 as KilometersPerSecond, 0 as KilometersPerSecond),
    );
  }

  reset(): void { /* stateless */ }
  checkpoint(): number {
    return 0;
  }
  restore(): void { /* stateless */ }
  clearCheckpoints(): void { /* stateless */ }
  get state(): J2000 {
    return this.propagate(t0);
  }
}

const run = (
  g: (t: number) => number,
  dg: (t: number) => number,
  span: number,
  step: number,
  mode?: 'coarse-to-fine',
  extra: { tolerance?: number; coarseStepCap?: number; refineTca?: boolean } = {},
) => {
  const pp = new StillPropagator();
  const sp = new OffsetXPropagator(g, dg);
  const ev = new ConjunctionAssessment(
    { propagator: pp, state: pp.propagate(t0) },
    { propagator: sp, state: sp.propagate(t0) },
  ).assess({
    startTime: t0,
    endTime: t0.roll(span as Seconds),
    searchStepSize: step as Seconds,
    // Isolate the search algorithm for exact propagation counts. The default
    // refinement tests pass the option through, including undefined.
    refineTca: 'refineTca' in extra ? extra.refineTca : false,
    ...(mode ? { tcaSearchMode: mode } : {}),
    ...(extra.tolerance ? { tcaTolerance: extra.tolerance as Seconds } : {}),
    ...(extra.coarseStepCap ? { coarseStepCap: extra.coarseStepCap as Seconds } : {}),
  });

  sp.times.splice(0, 1); // the construction call above

  return { tca: ev.tca.posix - t0.posix, miss: ev.missDistance, times: sp.times, sp };
};

const V = (c: number, base: number) => ({ g: (t: number) => base + Math.abs(t - c), dg: (t: number) => Math.sign(t - c) });

// Smooth range with two unequal minima inside one coarse grid interval (both grid ends fall on the same phase)
const W = (t: number): number => 200 + 0.01 * t + 20 * Math.cos((2 * Math.PI * (t + 10)) / 150);
const dW = (t: number): number => 0.01 - 20 * ((2 * Math.PI) / 150) * Math.sin((2 * Math.PI * (t + 10)) / 150);

/** Brute-force minimum of g on [0, span] at 1 ms resolution (independent of the search under test). */
const bruteMin = (g: (t: number) => number, span: number): { t: number; r: number } => {
  let best = { t: 0, r: Infinity };

  for (let k = 0; k <= span * 1000; k++) {
    const r = Math.abs(g(k / 1000));

    if (r < best.r) {
      best = { t: k / 1000, r };
    }
  }

  return best;
};

describe('default TCA refinement', () => {
  for (const mode of [undefined, 'coarse-to-fine'] as const) {
    it(`refines a fast crossing after ${mode ?? 'branch-and-bound'} by default`, () => {
      const center = 12.345678;
      const search = (refineTca?: boolean) => run((t) => 4 * (t - center), () => 4, 30, 10, mode, { refineTca });
      const coarse = search(false);
      const refined = search();

      expect(search(true).times).toEqual(refined.times);
      expect(refined.tca).toBe(t0.posix + center - t0.posix);
      expect(refined.miss).toBeLessThan(5e-7);
      expect(refined.miss).toBeLessThan(coarse.miss);
      expect(refined.times[refined.times.length - 1]).toBe(refined.tca);
    });
  }

  it('respects the search bounds and handles zero relative speed', () => {
    const edge = run((t) => 35 - t, () => -1, 30, 10, undefined, { refineTca: true });
    const flat = run(() => 2, () => 0, 30, 10, 'coarse-to-fine', { refineTca: true });

    expect(edge.tca).toBe(30);
    expect(Math.max(...edge.times)).toBe(30);
    expect(flat.miss).toBe(2);
    expect(flat.times.every(Number.isFinite)).toBe(true);
  });
});

describe('TCA below timestamp resolution', () => {
  for (const mode of [undefined, 'coarse-to-fine'] as const) {
    it(`terminates and selects the closest representable epoch in ${mode ?? 'branch-and-bound'}`, () => {
      const center = 12.345678;
      let calls = 0;
      const offset = (t: number) => {
        if (++calls > 500) {
          throw new Error('TCA refinement stopped making progress');
        }

        return 4 * (t - center);
      };
      const result = run(offset, () => 4, 30, 10, mode, { tolerance: 1e-9 });

      expect(result.tca).toBe(t0.posix + center - t0.posix);
      expect(result.miss).toBeLessThan(5e-7);
    });
  }
});

describe('ConjunctionAssessment default TCA search (synthetic)', () => {
  it('finds a V-shaped minimum between grid samples with a pruned number of propagations', () => {
    const { g, dg } = V(317, 100);
    const r = run(g, dg, 600, 60);

    expect(r.tca).toBeCloseTo(317, 2);
    expect(r.miss).toBeCloseTo(100, 2);
    expect(r.times.length).toBe(60);
  });

  it('returns a minimum on a grid sample without refining further than needed', () => {
    const { g, dg } = V(360, 100);
    const r = run(g, dg, 600, 60);

    expect(r.tca).toBeCloseTo(360, 4);
    expect(r.times.length).toBe(57);
  });

  it('returns the window end when the range falls all the way to it', () => {
    const { g, dg } = V(900, 100);
    const r = run(g, dg, 600, 60);

    expect(r.tca).toBe(600);
    expect(r.miss).toBe(400);
    expect(r.times.length).toBe(49);
  });

  it('returns the window start when the range only rises', () => {
    const { g, dg } = V(-300, 100);
    const r = run(g, dg, 600, 60);

    expect(r.tca).toBe(0);
    expect(r.miss).toBe(400);
    expect(r.times.length).toBe(49);
  });

  it('a zero-length window is a single sample: the start, no search', () => {
    const { g, dg } = V(0, 100);
    const r = run(g, dg, 0, 60);

    expect(r.tca).toBe(0);
    expect(r.times).toEqual([0, 0]); // the one range sample, then the propagation to TCA
  });

  it('samples a window whose length is a whole number of steps at every step, ends once', () => {
    const { g, dg } = V(900, 100);
    const r = run(g, dg, 180, 60);

    // coarse samples at 0, 60, 120, 180 (180 once), then the refinement and the TCA propagation
    expect(r.times.slice(0, 4)).toEqual([0, 60, 120, 180]);
    expect(r.times.filter((t) => t === 180).length).toBeLessThanOrEqual(3);
    expect(r.tca).toBe(180);
  });

  it('finds the deeper of two minima inside one grid interval', () => {
    const ref = bruteMin(W, 300);
    const r = run(W, dW, 300, 60);

    expect(r.tca).toBeCloseTo(ref.t, 2);
    expect(r.miss).toBeCloseTo(ref.r, 4);
  });

  it('does not evaluate more than a pruned search needs on a smooth minimum', () => {
    const r = run((t) => 50 + 0.0005 * (t - 243.7) ** 2, (t) => 0.001 * (t - 243.7), 600, 60);

    expect(r.tca).toBeCloseTo(243.7, 2);
    expect(r.miss).toBeCloseTo(50, 6);
    expect(r.times.length).toBeLessThanOrEqual(150);
  });
});

describe('ConjunctionAssessment coarse-to-fine TCA search (synthetic)', () => {
  const c2f = (g: (t: number) => number, dg: (t: number) => number, span: number, step: number, extra = {}) =>
    run(g, dg, span, step, 'coarse-to-fine', extra);

  it('refines a smooth minimum to the tolerance with few propagations', () => {
    const r = c2f((t) => 50 + 0.0005 * (t - 243.7) ** 2, (t) => 0.001 * (t - 243.7), 600, 60);

    expect(r.tca).toBeCloseTo(243.7, 3);
    expect(r.times.length).toBeLessThanOrEqual(26);
  });

  it('finds a V-shaped minimum off the grid', () => {
    const { g, dg } = V(317, 100);
    const r = c2f(g, dg, 600, 60);

    expect(r.tca).toBeCloseTo(317, 2);
    expect(r.times.length).toBeLessThanOrEqual(27);
  });

  it('returns the window end or start when the range is monotonic, with only the coarse samples', () => {
    const end = c2f(V(900, 100).g, V(900, 100).dg, 600, 60);
    const start0 = c2f(V(-300, 100).g, V(-300, 100).dg, 600, 60);

    expect(end.tca).toBe(600);
    expect(end.times.length).toBe(5);
    expect(start0.tca).toBe(0);
    expect(start0.times.length).toBe(5);
  });

  it('an empty or reversed window returns the start after a single range sample', () => {
    const { g, dg } = V(0, 100);

    for (const span of [0, -50]) {
      const r = c2f(g, dg, span, 60);

      expect(r.tca).toBe(0);
      expect(r.times.length).toBe(1);
    }
  });

  it('finds the deeper of two minima hidden inside one coarse interval (Hermite resampling)', () => {
    const ref = bruteMin(W, 300);
    const r = c2f(W, dW, 300, 60, { coarseStepCap: 300 });

    expect(r.tca).toBeCloseTo(ref.t, 2);
    expect(r.miss).toBeCloseTo(ref.r, 4);
    expect(r.times.length).toBeLessThanOrEqual(22);
  });

  it('handles an exact zero range (passing through the same point)', () => {
    const r = c2f((t) => t - 300, () => 1, 600, 60);

    expect(r.tca).toBeCloseTo(300, 3);
    expect(r.miss).toBeLessThan(1e-2);
    expect(r.times.length).toBeLessThanOrEqual(26);
  });
});

describe('ConjunctionAssessment internals: boundaries and caller-supplied force models', () => {
  type Priv2 = {
    period_: (s: unknown) => number;
    hermiteHasInteriorMin_: (a: { t: number; r: number; rdot: number }, b: { t: number; r: number; rdot: number }) => boolean;
  };
  const priv2 = ConjunctionAssessment as unknown as Priv2;
  const mk = (t: number, r: number, rdot: number) => ({ t, r, rdot });

  it('period_ of a parabolic state (zero energy) is Infinity, not NaN', () => {
    const mu = 398600.4415;
    const r = mu / 2;
    const state = { position: { magnitude: () => r }, velocity: { magnitude: () => 2 } }; // v^2/2 = 2 = mu / r

    expect(priv2.period_(state)).toBe(Infinity);
  });

  it('hermiteHasInteriorMin_ does not depend on the interval start time', () => {
    // r = (s-1)^2 on [10, 13]: minimum 1 s into the interval
    expect(priv2.hermiteHasInteriorMin_(mk(10, 1, -2), mk(13, 4, 4))).toBe(true);
    // r = (s+1)^2 on [10, 13]: minimum before the interval
    expect(priv2.hermiteHasInteriorMin_(mk(10, 1, 2), mk(13, 16, 8))).toBe(false);
  });

  it('hermiteHasInteriorMin_ ignores a minimum exactly at an interval end or an inflection', () => {
    expect(priv2.hermiteHasInteriorMin_(mk(0, 0, 0), mk(3, 9, 6))).toBe(false); // r = s^2, minimum at the start
    expect(priv2.hermiteHasInteriorMin_(mk(0, 9, -6), mk(3, 0, 0))).toBe(false); // r = (s-3)^2, minimum at the end
    expect(priv2.hermiteHasInteriorMin_(mk(0, -1, 3), mk(3, 8, 12))).toBe(false); // r = (s-1)^3, stationary inflection
  });

  type Priv3 = { createPropagator: (o: unknown, hf: boolean, fm?: unknown, seed?: EpochUTC) => Propagator };
  const make3 = (): Priv3 => new ConjunctionAssessment({ state: sp0 }, { state: sp0 }) as unknown as Priv3;
  const sp0 = new J2000(
    t0,
    new Vector3D(7000 as Kilometers, 0 as Kilometers, 0 as Kilometers),
    new Vector3D(0 as KilometersPerSecond, 7.5 as KilometersPerSecond, 0 as KilometersPerSecond),
  );

  it('high fidelity from a state uses the supplied force model: with no forces the object drifts in a straight line', () => {
    const prop = make3().createPropagator({ state: sp0 }, true, new ForceModel());
    const p = prop.propagate(t0.roll(600 as Seconds)).position;

    expect(p.x).toBeCloseTo(7000, 3);
    expect(p.y).toBeCloseTo(7.5 * 600, 3);
    expect(p.z).toBeCloseTo(0, 6);
    // the default (gravity) model curves the path: 600 s at 7.5 km/s is 4500 km, far from a straight line
    const q = make3().createPropagator({ state: sp0 }, true).propagate(t0.roll(600 as Seconds)).position;

    expect(Math.abs(q.x - 7000)).toBeGreaterThan(100);
  });

  it('high fidelity from a TLE uses the supplied force model', () => {
    const tle = new Tle(
      '1 25544U 98067A   25019.50000000  .00016717  00000-0  10270-3 0  9009',
      '2 25544  51.6400 339.8000 0002571  90.5000 269.6000 15.50000000000004',
    );
    const seed = EpochUTC.fromDateTimeString('2025-01-19T12:00:00.000Z');
    const s0 = tle.propagate(seed).toJ2000();
    const prop = (new ConjunctionAssessment({ tle }, { tle }) as unknown as Priv3).createPropagator({ tle }, true, new ForceModel(), seed);
    const p = prop.propagate(seed.roll(300 as Seconds)).position;

    expect(p.x).toBeCloseTo(s0.position.x + 300 * s0.velocity.x, 3);
    expect(p.y).toBeCloseTo(s0.position.y + 300 * s0.velocity.y, 3);
    expect(p.z).toBeCloseTo(s0.position.z + 300 * s0.velocity.z, 3);
  });
});

describe('ConjunctionAssessment 6x6 covariance rotation and covariance sampling', () => {
  type M3 = number[][];
  const mul = (a: M3, b: M3): M3 => a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));
  const tr = (a: M3): M3 => a[0].map((_, j) => a.map((row) => row[j]));
  const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: number[]): number[] => a.map((v) => v / Math.hypot(a[0], a[1], a[2]));
  const rows = (s: J2000): M3 => {
    const r = [s.position.x, s.position.y, s.position.z];
    const v = [s.velocity.x, s.velocity.y, s.velocity.z];
    const rHat = unit(r);
    const cHat = unit(cross(r, v));

    return [rHat, cross(cHat, rHat), cHat];
  };
  const diag = (a: number, b: number, c: number): M3 => [[a * a, 0, 0], [0, b * b, 0], [0, 0, c * c]];
  const block = (cov: { matrix: { elements: number[][] } }, r0: number, c0: number): M3 =>
    [0, 1, 2].map((i) => [0, 1, 2].map((j) => cov.matrix.elements[r0 + i][c0 + j]));
  const add = (a: M3, b: M3): M3 => a.map((row, i) => row.map((v, j) => v + b[i][j]));
  const expectClose = (got: M3, want: M3): void => {
    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        expect(got[i][j]).toBeCloseTo(want[i][j], 12);
      }
    }
  };

  const tleA = new Tle(
    '1 25544U 98067A   25019.50000000  .00016717  00000-0  10270-3 0  9009',
    '2 25544  51.6400 339.8000 0002571  90.5000 269.6000 15.50000000000004',
  );
  const tleB = new Tle(
    '1 99999U 98067B   25019.50000000  .00016717  00000-0  10270-3 0  9004',
    '2 99999  51.6400  19.8000 0002571  90.5000 244.1933 15.50000000000007',
  );
  const R = 0.01 as Kilometers;
  const win = { startTime: t0, endTime: t0.roll(1800 as Seconds) };
  const vp = [3e-4, 1e-4, 2e-4];
  const vs = [1e-4, 4e-4, 2e-4];

  it('rotates the velocity block of ECI covariances with the same RIC rotation, and keeps the blocks decoupled', () => {
    const cp = StateCovariance.fromSigmas([2, 0.1, 0.4, ...vp], CovarianceFrame.ECI);
    const cs = StateCovariance.fromSigmas([0.2, 1.5, 0.3, ...vs], CovarianceFrame.ECI);
    const ev = new ConjunctionAssessment({ tle: tleA, radius: R, covariance: cp }, { tle: tleB, radius: R, covariance: cs }).assess(win);
    const q = rows(ev.primaryState);
    const want = add(mul(mul(q, diag(...(vp as [number, number, number]))), tr(q)), mul(mul(q, diag(...(vs as [number, number, number]))), tr(q)));

    expectClose(block(ev.combinedCovariance!, 3, 3), want);
    expectClose(block(ev.combinedCovariance!, 0, 3), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
    expectClose(block(ev.combinedCovariance!, 3, 0), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  });

  it('rotates the velocity block of a secondary RIC covariance into the primary RIC frame', () => {
    const cp = StateCovariance.fromSigmas([0.3, 1.2, 0.1, ...vp], CovarianceFrame.RIC);
    const cs = StateCovariance.fromSigmas([1.1, 0.2, 0.6, ...vs], CovarianceFrame.RIC);
    const ev = new ConjunctionAssessment({ tle: tleA, radius: R, covariance: cp }, { tle: tleB, radius: R, covariance: cs }).assess(win);
    const m = mul(rows(ev.primaryState), tr(rows(ev.secondaryState)));
    const want = add(diag(vp[0], vp[1], vp[2]), mul(mul(m, diag(vs[0], vs[1], vs[2])), tr(m)));

    expectClose(block(ev.combinedCovariance!, 3, 3), want);
    expectClose(block(ev.combinedCovariance!, 0, 3), [[0, 0, 0], [0, 0, 0], [0, 0, 0]]);
  });

  const stateA = tleA.propagate(t0).toJ2000();
  const stateB = tleB.propagate(t0).toJ2000();

  it('a state-only secondary without a covariance gives no sampled covariance and no Pc when covariance is propagated', () => {
    const cp = StateCovariance.fromSigmas([0.2, 0.5, 0.2, 1e-4, 1e-4, 1e-4], CovarianceFrame.RIC);
    const ev = new ConjunctionAssessment({ state: stateA, radius: R, covariance: cp }, { state: stateB, radius: R }).assess({ ...win, propagateCovariance: true });

    expect(ev.probabilityOfCollision).toBeUndefined();
    expect(ev.combinedCovariance).toBeUndefined();
    expect(ev.secondaryCovariance).toBeUndefined();
  });

  it('the sampled covariances are propagated with the supplied force model', () => {
    const cp = StateCovariance.fromSigmas([0.2, 0.5, 0.2, 1e-3, 1e-3, 1e-3], CovarianceFrame.RIC);
    const cs = StateCovariance.fromSigmas([0.3, 0.4, 0.3, 1e-3, 1e-3, 1e-3], CovarianceFrame.RIC);
    const mk = (): ConjunctionAssessment =>
      new ConjunctionAssessment({ tle: tleA, radius: R, covariance: cp }, { tle: tleB, radius: R, covariance: cs });
    const dflt = mk().assess({ ...win, propagateCovariance: true });
    const free = mk().assess({ ...win, propagateCovariance: true, forceModel: new ForceModel() });
    const a = dflt.primaryCovariance!.matrix.elements;
    const b = free.primaryCovariance!.matrix.elements;
    let diff = 0;

    for (let i = 0; i < 6; i++) {
      for (let j = 0; j < 6; j++) {
        diff = Math.max(diff, Math.abs(a[i][j] - b[i][j]));
      }
    }
    expect(diff).toBeGreaterThan(1e-6);
  });
});

describe('ConjunctionAssessment TCA search: asymmetric and multi-minimum encounters', () => {
  // Counts are exact: V8's Math.cos/exp are its own fdlibm port, so they do not vary by platform.
  const Q = (t: number): number => 50 + 1e-8 * (t - 250) ** 4;
  const dQ = (t: number): number => 4e-8 * (t - 250) ** 3;
  const E = (t: number): number => 100 + Math.exp(-(t - 200) / 40) + (t - 200) / 200;
  const dE = (t: number): number => -Math.exp(-(t - 200) / 40) / 40 + 1 / 200;
  // deeper second minimum
  const W3 = (t: number): number => 200 - 0.1 * t + 20 * Math.cos((2 * Math.PI * (t + 10)) / 150);
  const dW3 = (t: number): number => -0.1 - 20 * ((2 * Math.PI) / 150) * Math.sin((2 * Math.PI * (t + 10)) / 150);

  it('branch and bound: flat quartic minimum at 250 s', () => {
    const r = run(Q, dQ, 600, 60);

    expect(Math.abs(r.tca - 250)).toBeLessThan(0.2);
    expect(r.miss).toBeCloseTo(50, 6);
    expect(r.times.length).toBe(344);
  });

  it('branch and bound: two minima in one window, pruned and polished', () => {
    const r = run(W, dW, 300, 60);

    expect(r.tca).toBeCloseTo(bruteMin(W, 300).t, 3);
    expect(r.times.length).toBe(80);
  });

  it('branch and bound: the deeper, later minimum wins', () => {
    const ref = bruteMin(W3, 300);
    const r = run(W3, dW3, 300, 60);

    expect(r.tca).toBeCloseTo(ref.t, 3);
    expect(ref.t).toBeGreaterThan(150);
    expect(r.times.length).toBe(75);
  });

  it('coarse to fine: flat quartic minimum (false position stalls on one side, bisection steps in)', () => {
    const r = run(Q, dQ, 600, 60, 'coarse-to-fine');

    expect(Math.abs(r.tca - 250)).toBeLessThan(0.2);
    expect(r.miss).toBeCloseTo(50, 6);
    expect(r.times.length).toBe(32);
  });

  it('coarse to fine: exponential wall (strongly asymmetric range-rate) with the root at 200 + 40 ln 5', () => {
    const r = run(E, dE, 600, 60, 'coarse-to-fine');

    expect(r.tca).toBeCloseTo(200 + 40 * Math.log(5), 3);
    expect(r.times.length).toBe(28);
  });

  it('coarse to fine: with two minima the deeper later one is chosen and the shallow one is pruned', () => {
    const ref = bruteMin(W3, 300);
    const r = run(W3, dW3, 300, 60, 'coarse-to-fine', { coarseStepCap: 300 });

    expect(r.tca).toBeCloseTo(ref.t, 3);
    expect(r.times.length).toBe(24);
  });
});
