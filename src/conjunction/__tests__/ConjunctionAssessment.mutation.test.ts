import {
  ConjunctionAssessment,
  CovarianceFrame,
  EpochUTC,
  Kilometers,
  Seconds,
  Sgp4Propagator,
  StateCovariance,
  Tle,
} from '../../main';

const primaryTle = new Tle(
  '1 25544U 98067A   25019.50000000  .00016717  00000-0  10270-3 0  9009',
  '2 25544  51.6400 339.8000 0002571  90.5000 269.6000 15.50000000000004',
);
const secondaryTle = new Tle(
  '1 99999U 98067B   25019.50000000  .00016717  00000-0  10270-3 0  9004',
  '2 99999  51.6400  19.8000 0002571  90.5000 244.1933 15.50000000000007',
);
const start = EpochUTC.fromDateTimeString('2025-01-19T12:00:00.000Z');
const R = 0.01 as Kilometers;

describe('ConjunctionAssessment constructor and covariance selection', () => {
  it('rejects an object with neither TLE nor state', () => {
    expect(() => new ConjunctionAssessment({}, { tle: secondaryTle })).toThrow('Space object must have either a TLE or state vector');
    expect(() => new ConjunctionAssessment({ tle: primaryTle }, {})).toThrow('Space object must have either a TLE or state vector');
  });

  it('uses the supplied covariances as given (not propagated) unless propagateCovariance is set', () => {
    const covP = StateCovariance.fromSigmas([0.2, 0.5, 0.2, 1e-4, 1e-4, 1e-4], CovarianceFrame.RIC);
    const covS = StateCovariance.fromSigmas([0.3, 0.4, 0.3, 1e-4, 1e-4, 1e-4], CovarianceFrame.RIC);
    const a = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: covP }, { tle: secondaryTle, radius: R, covariance: covS });
    const ev = a.assess({ startTime: start, endTime: start.roll(3600 as Seconds) });

    expect(ev.primaryCovariance).toBe(covP);
    expect(ev.secondaryCovariance).toBe(covS);
    expect(ev.probabilityOfCollision).toBeDefined();
    expect(ev.combinedCovariance).toBeDefined();
  });

  it('propagates the covariance samples to TCA when asked: the in-track variance grows from its initial value', () => {
    const sig = 0.5;
    const covP = StateCovariance.fromSigmas([sig, sig, sig, 1e-3, 1e-3, 1e-3], CovarianceFrame.RIC);
    const covS = StateCovariance.fromSigmas([sig, sig, sig, 1e-3, 1e-3, 1e-3], CovarianceFrame.RIC);
    const a = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: covP }, { tle: secondaryTle, radius: R, covariance: covS });
    const ev = a.assess({ startTime: start, endTime: start.roll((6 * 3600) as Seconds), propagateCovariance: true });

    expect(ev.tca.posix - start.posix).toBeGreaterThan(600); // the closest approach is well after the covariance epoch
    expect(ev.primaryCovariance).not.toBe(covP);
    // velocity sigma 1e-3 km/s over >= 10 min adds >= 0.6 km along track: var(in-track) > sig^2
    expect(ev.primaryCovariance!.matrix.elements[1][1]).toBeGreaterThan(sig * sig * 1.2);
    expect(ev.secondaryCovariance!.matrix.elements[1][1]).toBeGreaterThan(sig * sig * 1.2);
  });

  it('with propagateCovariance and a state-only primary without covariance: no Pc and no failure', () => {
    const state = primaryTle.propagate(start).toJ2000();
    const a = new ConjunctionAssessment({ state, radius: R }, { tle: secondaryTle, radius: R });
    const ev = a.assess({ startTime: start, endTime: start.roll(1800 as Seconds), propagateCovariance: true });

    expect(ev.probabilityOfCollision).toBeUndefined();
    expect(ev.combinedCovariance).toBeUndefined();
  });

  it('needs both covariances and both radii for a Pc from supplied covariances', () => {
    const cov = StateCovariance.fromSigmas([0.2, 0.5, 0.2, 1e-4, 1e-4, 1e-4], CovarianceFrame.RIC);
    const w = { startTime: start, endTime: start.roll(1800 as Seconds) };

    const onlyPrimary = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: cov }, { tle: secondaryTle, radius: R }).assess(w);
    const onlySecondary = new ConjunctionAssessment({ tle: primaryTle, radius: R }, { tle: secondaryTle, radius: R, covariance: cov }).assess(w);
    const noRadius = new ConjunctionAssessment({ tle: primaryTle, covariance: cov }, { tle: secondaryTle, radius: R, covariance: cov }).assess(w);
    const noRadius2 = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: cov }, { tle: secondaryTle, covariance: cov }).assess(w);

    for (const ev of [onlyPrimary, onlySecondary, noRadius, noRadius2]) {
      expect(ev.probabilityOfCollision).toBeUndefined();
      expect(ev.combinedCovariance).toBeUndefined();
    }
  });
});

describe('ConjunctionAssessment TCA search mode selection', () => {
  const countCalls = (mode?: 'branch-and-bound' | 'coarse-to-fine'): { calls: number; tca: number } => {
    const sp = new Sgp4Propagator(primaryTle);
    const original = sp.propagate.bind(sp);
    let calls = 0;

    sp.propagate = (epoch: EpochUTC) => {
      calls++;

      return original(epoch);
    };
    const ev = new ConjunctionAssessment({ propagator: sp, tle: primaryTle }, { tle: secondaryTle }).assess({
      startTime: start,
      endTime: start.roll(7200 as Seconds),
      searchStepSize: 240 as Seconds,
      ...(mode ? { tcaSearchMode: mode } : {}),
    });

    return { calls, tca: ev.tca.posix };
  };

  it('defaults to branch and bound; coarse-to-fine reaches the same TCA with far fewer propagations', () => {
    const dflt = countCalls();
    const bnb = countCalls('branch-and-bound');
    const c2f = countCalls('coarse-to-fine');

    expect(dflt.calls).toBe(bnb.calls);
    expect(dflt.tca).toBe(bnb.tca);
    expect(c2f.calls).toBeLessThan(bnb.calls / 2);
    expect(Math.abs(c2f.tca - bnb.tca)).toBeLessThan(1e-3);
  });
});

describe('ConjunctionAssessment designators from TLEs', () => {
  const w = { startTime: start, endTime: start.roll(900 as Seconds) };

  it('falls back to the TLE catalog number and COSPAR id when none is given', () => {
    const ev = new ConjunctionAssessment({ tle: primaryTle }, { tle: secondaryTle }).assess(w);

    expect(ev.primaryDesignator).toBe('25544');
    expect(ev.secondaryDesignator).toBe('99999');
    expect(ev.primaryInternationalDesignator).toBe('1998-067A');
    expect(ev.secondaryInternationalDesignator).toBe('1998-067B');
  });

  it('keeps explicit designators over the TLE values', () => {
    const ev = new ConjunctionAssessment(
      { tle: primaryTle, designator: 'ABC', internationalDesignator: '2000-001A' },
      { tle: secondaryTle, designator: 'DEF', internationalDesignator: '2001-002B' },
    ).assess(w);

    expect(ev.primaryDesignator).toBe('ABC');
    expect(ev.secondaryDesignator).toBe('DEF');
    expect(ev.primaryInternationalDesignator).toBe('2000-001A');
    expect(ev.secondaryInternationalDesignator).toBe('2001-002B');
  });

  it('leaves the designators undefined for state-only objects', () => {
    const a = primaryTle.propagate(start).toJ2000();
    const b = secondaryTle.propagate(start).toJ2000();
    const ev = new ConjunctionAssessment({ state: a }, { state: b }).assess(w);

    expect(ev.primaryDesignator).toBeUndefined();
    expect(ev.secondaryDesignator).toBeUndefined();
    expect(ev.primaryInternationalDesignator).toBeUndefined();
    expect(ev.secondaryInternationalDesignator).toBeUndefined();
  });
});

describe('ConjunctionAssessment supplied covariance frames (RIC conversion)', () => {
  type M3 = number[][];
  const mul = (a: M3, b: M3): M3 => a.map((row) => b[0].map((_, j) => row.reduce((s, v, k) => s + v * b[k][j], 0)));
  const tr = (a: M3): M3 => a[0].map((_, j) => a.map((row) => row[j]));
  const cross = (a: number[], b: number[]): number[] => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const unit = (a: number[]): number[] => {
    const m = Math.hypot(a[0], a[1], a[2]);

    return a.map((v) => v / m);
  };
  // rows: radial, in-track, cross-track unit vectors of the state's RIC frame
  const ricRows = (s: { position: { x: number; y: number; z: number }; velocity: { x: number; y: number; z: number } }): M3 => {
    const r = [s.position.x, s.position.y, s.position.z];
    const v = [s.velocity.x, s.velocity.y, s.velocity.z];
    const rHat = unit(r);
    const cHat = unit(cross(r, v));
    const iHat = cross(cHat, rHat);

    return [rHat, iHat, cHat];
  };
  const diag3 = (a: number, b: number, c: number): M3 => [[a * a, 0, 0], [0, b * b, 0], [0, 0, c * c]];
  const posBlock = (cov: StateCovariance): M3 => [0, 1, 2].map((i) => [0, 1, 2].map((j) => cov.matrix.elements[i][j]));
  const add = (a: M3, b: M3): M3 => a.map((row, i) => row.map((v, j) => v + b[i][j]));
  const vSig = [1e-4, 1e-4, 1e-4];
  const w = { startTime: start, endTime: start.roll(1800 as Seconds) };

  it('rotates ECI covariances of both objects into the primary RIC frame before summing', () => {
    const cp = StateCovariance.fromSigmas([2, 0.1, 0.4, ...vSig], CovarianceFrame.ECI);
    const cs = StateCovariance.fromSigmas([0.2, 1.5, 0.3, ...vSig], CovarianceFrame.ECI);
    const ev = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: cp }, { tle: secondaryTle, radius: R, covariance: cs }).assess(w);
    const q = ricRows(ev.primaryState);
    const expected = add(mul(mul(q, diag3(2, 0.1, 0.4)), tr(q)), mul(mul(q, diag3(0.2, 1.5, 0.3)), tr(q)));
    const got = posBlock(ev.combinedCovariance!);

    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        expect(got[i][j]).toBeCloseTo(expected[i][j], 8);
      }
    }
  });

  it('keeps a primary RIC covariance as is and rotates a secondary RIC covariance via the two RIC frames', () => {
    const cp = StateCovariance.fromSigmas([0.3, 1.2, 0.1, ...vSig], CovarianceFrame.RIC);
    const cs = StateCovariance.fromSigmas([1.1, 0.2, 0.6, ...vSig], CovarianceFrame.RIC);
    const ev = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: cp }, { tle: secondaryTle, radius: R, covariance: cs }).assess(w);
    const qp = ricRows(ev.primaryState);
    const qs = ricRows(ev.secondaryState);
    const m = mul(qp, tr(qs));
    const expected = add(diag3(0.3, 1.2, 0.1), mul(mul(m, diag3(1.1, 0.2, 0.6)), tr(m)));
    const got = posBlock(ev.combinedCovariance!);

    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        expect(got[i][j]).toBeCloseTo(expected[i][j], 8);
      }
    }
  });

  it('mixes an ECI primary with a RIC secondary', () => {
    const cp = StateCovariance.fromSigmas([2, 0.1, 0.4, ...vSig], CovarianceFrame.ECI);
    const cs = StateCovariance.fromSigmas([1.1, 0.2, 0.6, ...vSig], CovarianceFrame.RIC);
    const ev = new ConjunctionAssessment({ tle: primaryTle, radius: R, covariance: cp }, { tle: secondaryTle, radius: R, covariance: cs }).assess(w);
    const qp = ricRows(ev.primaryState);
    const qs = ricRows(ev.secondaryState);
    const m = mul(qp, tr(qs));
    const expected = add(mul(mul(qp, diag3(2, 0.1, 0.4)), tr(qp)), mul(mul(m, diag3(1.1, 0.2, 0.6)), tr(m)));
    const got = posBlock(ev.combinedCovariance!);

    for (let i = 0; i < 3; i++) {
      for (let j = 0; j < 3; j++) {
        expect(got[i][j]).toBeCloseTo(expected[i][j], 8);
      }
    }
  });
});

// Private helpers are exercised directly with independently computed references.
type Priv = {
  period_: (s: unknown) => number;
  grid_: <S extends { t: number }>(t0: number, t1: number, step: number, f: (t: number) => S, first?: S, last?: S) => S[];
  hermiteHasInteriorMin_: (a: { t: number; r: number; rdot: number }, b: { t: number; r: number; rdot: number }) => boolean;
};
const priv = ConjunctionAssessment as unknown as Priv;
const MU = 398600.4415; // km^3/s^2, the library's Earth gravitational parameter

describe('ConjunctionAssessment.period_', () => {
  const state = (r: number, v: number): unknown => ({
    position: { magnitude: () => r },
    velocity: { magnitude: () => v },
  });

  it('matches the Kepler period 2 pi sqrt(a^3/mu) from vis-viva', () => {
    const r = 7000;
    const vc = Math.sqrt(MU / r);

    expect(priv.period_(state(r, vc))).toBeCloseTo(2 * Math.PI * Math.sqrt((r * r * r) / MU), 6);
    // elliptic: v = 1.1 vc at r gives a = 1 / (2/r - v^2/mu)
    const v = 1.1 * vc;
    const a = 1 / (2 / r - (v * v) / MU);

    expect(priv.period_(state(r, v))).toBeCloseTo(2 * Math.PI * Math.sqrt((a * a * a) / MU), 6);
  });

  it('is Infinity for unbound orbits', () => {
    const r = 7000;

    expect(priv.period_(state(r, 1.5 * Math.sqrt(MU / r)))).toBe(Infinity);
    expect(priv.period_(state(r, 12))).toBe(Infinity);
  });
});

describe('ConjunctionAssessment.grid_', () => {
  it('samples both ends and equal sub-steps no larger than the step', () => {
    const calls: number[] = [];
    const out = priv.grid_(0, 10, 3, (t) => {
      calls.push(t);

      return { t };
    });

    expect(out.map((s) => s.t)).toEqual([0, 2.5, 5, 7.5, 10]);
    expect(calls).toEqual([0, 2.5, 5, 7.5, 10]);
  });

  it('reuses supplied end samples without sampling them again', () => {
    const calls: number[] = [];
    const first = { t: 100, tag: 'f' };
    const last = { t: 110, tag: 'l' };
    const out = priv.grid_(100, 110, 4, (t) => {
      calls.push(t);

      return { t };
    }, first, last);

    expect(out[0]).toBe(first);
    expect(out[out.length - 1]).toBe(last);
    expect(calls).toEqual([100 + 10 / 3, 100 + 20 / 3]);
  });

  it('uses a single interval when the step is larger than the span', () => {
    const out = priv.grid_(5, 8, 50, (t) => ({ t }));

    expect(out.map((s) => s.t)).toEqual([5, 8]);
  });

  it('splits an exact multiple into exactly that many intervals', () => {
    const out = priv.grid_(0, 9, 3, (t) => ({ t }));

    expect(out.map((s) => s.t)).toEqual([0, 3, 6, 9]);
  });
});

describe('ConjunctionAssessment.hermiteHasInteriorMin_', () => {
  const mk = (t: number, r: number, rdot: number) => ({ t, r, rdot });

  it('quadratic ranges: minimum inside, outside, and a maximum', () => {
    // r = (s-1)^2 on [0,3]
    expect(priv.hermiteHasInteriorMin_(mk(0, 1, -2), mk(3, 4, 4))).toBe(true);
    // r = (s+1)^2 on [0,3] (minimum at s=-1)
    expect(priv.hermiteHasInteriorMin_(mk(0, 1, 2), mk(3, 16, 8))).toBe(false);
    // r = -(s-1)^2 (maximum inside, no minimum)
    expect(priv.hermiteHasInteriorMin_(mk(0, -1, 2), mk(3, -4, -4))).toBe(false);
    // r = (s-5)^2 on [0,3] (decreasing, minimum beyond the end)
    expect(priv.hermiteHasInteriorMin_(mk(0, 25, -10), mk(3, 4, -4))).toBe(false);
  });

  it('linear and constant ranges have no interior minimum', () => {
    expect(priv.hermiteHasInteriorMin_(mk(0, 1, 1), mk(2, 3, 1))).toBe(false);
    expect(priv.hermiteHasInteriorMin_(mk(0, 1, 0), mk(2, 1, 0))).toBe(false);
  });

  it('agrees with a brute-force scan of the derivative sign for cubics', () => {
    let seed = 12345;
    const rnd = (): number => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;

      return seed / 4294967296;
    };
    let trues = 0;
    let falses = 0;

    for (let k = 0; k < 300; k++) {
      const h = 1 + 9 * rnd();
      const c0 = 10 * rnd();
      const c1 = 4 * (rnd() - 0.5);
      const c2 = 2 * (rnd() - 0.5);
      const c3 = 1 * (rnd() - 0.5);
      const p = (s: number): number => c0 + c1 * s + c2 * s * s + c3 * s * s * s;
      const dp = (s: number): number => c1 + 2 * c2 * s + 3 * c3 * s * s;
      const a = mk(0, p(0), dp(0));
      const b = mk(h, p(h), dp(h));
      // brute force: derivative goes from negative to positive strictly inside (0,h)
      const N = 20000;
      let found = false;
      let ambiguous = false;
      let prev = dp(0);

      for (let i = 1; i <= N; i++) {
        const s = (h * i) / N;
        const cur = dp(s);

        if (prev < 0 && cur >= 0 && i > 1 && i < N) {
          found = true;
        }
        if (Math.abs(cur) < 1e-9 || (prev < 0 && cur >= 0 && (i <= 2 || i >= N - 1))) {
          ambiguous = true;
        }
        prev = cur;
      }
      if (ambiguous) {
        continue;
      }
      expect(priv.hermiteHasInteriorMin_(a, b), `cubic ${k}`).toBe(found);
      if (found) {
        trues++;
      } else {
        falses++;
      }
    }
    expect(trues).toBeGreaterThan(20);
    expect(falses).toBeGreaterThan(20);
  });

  it('returns false when the quadratic derivative has no real roots', () => {
    // p(s) = s^3 + 3 s on [0,2]: p' = 3 s^2 + 3 > 0 (discriminant < 0)
    expect(priv.hermiteHasInteriorMin_(mk(0, 0, 3), mk(2, 14, 15))).toBe(false);
  });

  it('finds the minimum of a cubic with two derivative roots, only the rising one counts', () => {
    // p = s^3/3 - s on [-2, 3] shifted to [0,5] via u = s + 2: p' = 0 at s=+-1, min at s=1 (u=3)
    const p = (s: number): number => (s * s * s) / 3 - s;
    const dp = (s: number): number => s * s - 1;

    expect(priv.hermiteHasInteriorMin_(mk(0, p(-2), dp(-2)), mk(5, p(3), dp(3)))).toBe(true);
    // window [-2, 0.5]: the only interior root is a maximum at -1
    expect(priv.hermiteHasInteriorMin_(mk(0, p(-2), dp(-2)), mk(2.5, p(0.5), dp(0.5)))).toBe(false);
  });
});

describe('ConjunctionAssessment propagator creation', () => {
  const make = (): Priv & { createPropagator: (o: unknown, hf: boolean, fm?: unknown, seed?: EpochUTC) => { propagate: (e: EpochUTC) => { position: { x: number; y: number; z: number } } } } =>
    new ConjunctionAssessment({ tle: primaryTle }, { tle: secondaryTle }) as unknown as ReturnType<typeof make>;

  it('throws for an object with neither TLE nor state', () => {
    expect(() => make().createPropagator({}, false)).toThrow('Space object must have either a TLE or state vector');
    expect(() => make().createPropagator({}, true)).toThrow('Space object must have either a TLE or state vector');
  });

  it('high fidelity from a TLE seeds the integrator from the TLE state at the seed epoch', () => {
    const seed = start.roll(600 as Seconds);
    const prop = make().createPropagator({ tle: primaryTle }, true, undefined, seed);
    const expected = primaryTle.propagate(seed).toJ2000();
    const got = prop.propagate(seed).position;

    expect(got.x).toBeCloseTo(expected.position.x, 6);
    expect(got.y).toBeCloseTo(expected.position.y, 6);
    expect(got.z).toBeCloseTo(expected.position.z, 6);
  });

  it('high fidelity without a seed epoch uses the TLE epoch', () => {
    const prop = make().createPropagator({ tle: primaryTle }, true);
    const expected = primaryTle.propagate(primaryTle.epoch).toJ2000();
    const got = prop.propagate(primaryTle.epoch).position;

    expect(got.x).toBeCloseTo(expected.position.x, 6);
    expect(got.y).toBeCloseTo(expected.position.y, 6);
  });

  it('low fidelity from a TLE is SGP4: it follows the TLE, not an integrator', () => {
    const prop = make().createPropagator({ tle: primaryTle }, false);
    const t = start.roll(3600 as Seconds);
    const expected = primaryTle.propagate(t).toJ2000().position;
    const got = prop.propagate(t).position;

    expect(got.x).toBeCloseTo(expected.x, 9);
    expect(got.y).toBeCloseTo(expected.y, 9);
    expect(got.z).toBeCloseTo(expected.z, 9);
  });

  it('a state-only object propagates two-body-like from its state in both fidelities', () => {
    const state = primaryTle.propagate(start).toJ2000();

    for (const hf of [false, true]) {
      const prop = make().createPropagator({ state }, hf);
      const got = prop.propagate(start).position;

      expect(got.x).toBeCloseTo(state.position.x, 6);
      expect(got.y).toBeCloseTo(state.position.y, 6);
      expect(got.z).toBeCloseTo(state.position.z, 6);
      // a quarter hour on: the radius stays within 30 km of the SGP4 truth (same orbit)
      const later = prop.propagate(start.roll(900 as Seconds)).position;
      const truth = primaryTle.propagate(start.roll(900 as Seconds)).toJ2000().position;

      expect(Math.hypot(later.x - truth.x, later.y - truth.y, later.z - truth.z)).toBeLessThan(30);
    }
  });
});

describe('ConjunctionAssessment with state-only objects and covariances', () => {
  it('computes Pc and a combined covariance when both objects are states with covariance', () => {
    const a = primaryTle.propagate(start).toJ2000();
    const b = secondaryTle.propagate(start).toJ2000();
    const covA = StateCovariance.fromSigmas([0.5, 0.5, 0.5, 1e-4, 1e-4, 1e-4], CovarianceFrame.RIC);
    const covB = StateCovariance.fromSigmas([0.7, 0.7, 0.7, 1e-4, 1e-4, 1e-4], CovarianceFrame.RIC);
    const ev = new ConjunctionAssessment({ state: a, radius: R, covariance: covA }, { state: b, radius: R, covariance: covB }).assess({
      startTime: start,
      endTime: start.roll(3600 as Seconds),
      propagateCovariance: true,
    });

    expect(ev.combinedCovariance).toBeDefined();
    expect(ev.probabilityOfCollision).toBeDefined();
    expect(ev.primaryCovariance!.matrix.elements[1][1]).toBeGreaterThanOrEqual(0.25);
    expect(ev.secondaryCovariance!.matrix.elements[1][1]).toBeGreaterThanOrEqual(0.49);
  });

  it('TLE objects without a covariance get a 1 km / 1 m/s RIC default when covariance is propagated', () => {
    const ev = new ConjunctionAssessment({ tle: primaryTle, radius: R }, { tle: secondaryTle, radius: R }).assess({
      startTime: start,
      endTime: start.roll(3600 as Seconds),
      propagateCovariance: true,
    });

    expect(ev.primaryCovariance).toBeDefined();
    expect(ev.secondaryCovariance).toBeDefined();
    // default position sigma 1 km: variance never below 1 km^2 radially at TCA scale
    expect(ev.primaryCovariance!.matrix.elements[0][0]).toBeGreaterThan(0.5);
    expect(ev.probabilityOfCollision).toBeDefined();
  });
});
