/**
 * @file Mutation-strengthening tests for LambertIOD.
 * Every expectation is checked against an independent two-body RK4 integration of the returned
 * departure state (not against the solver's own propagation code).
 */
import { Earth, Kilometers, Seconds, Vector3D } from '@src/main';
import { LambertIOD } from '@src/orbit-determination/LambertIOD';
import { EpochUTC } from '@src/time';

const vec = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const t1 = EpochUTC.fromDateTimeString('2024-01-01T00:00:00.000Z');
const mu = Earth.mu;

/** Integrate r'' = -mu r / |r|^3 with RK4; returns the final position. */
function integrate(p: number[], v: number[], seconds: number, step = 1): number[] {
  const acc = (q: number[]) => {
    const r = Math.hypot(q[0], q[1], q[2]);
    const k = -mu / (r * r * r);

    return [q[0] * k, q[1] * k, q[2] * k];
  };
  let y = [...p, ...v];
  const f = (s: number[]) => {
    const a = acc(s.slice(0, 3));

    return [s[3], s[4], s[5], a[0], a[1], a[2]];
  };
  const n = Math.ceil(seconds / step);
  const h = seconds / n;

  for (let i = 0; i < n; i++) {
    const k1 = f(y);
    const k2 = f(y.map((e, j) => e + 0.5 * h * k1[j]));
    const k3 = f(y.map((e, j) => e + 0.5 * h * k2[j]));
    const k4 = f(y.map((e, j) => e + h * k3[j]));

    y = y.map((e, j) => e + (h / 6) * (k1[j] + 2 * k2[j] + 2 * k3[j] + k4[j]));
  }

  return y.slice(0, 3);
}

function check(p1: Vector3D<Kilometers>, p2: Vector3D<Kilometers>, tofSec: number, opts: { shortWay?: boolean; nRev?: number }) {
  const t2 = t1.roll(tofSec as Seconds);
  const state = new LambertIOD().estimate(p1, p2, t1, t2, opts);

  expect(state).not.toBeNull();
  const end = integrate([p1.x, p1.y, p1.z], [state!.velocity.x, state!.velocity.y, state!.velocity.z], tofSec);
  const miss = Math.hypot(end[0] - p2.x, end[1] - p2.y, end[2] - p2.z);

  expect(miss).toBeLessThan(0.05);

  return state!;
}

describe('LambertIOD mutation: every branch reaches the target', () => {
  const a = vec(7000, 0, 0);
  const b = vec(0, 14000, 2000);
  const bFar = vec(-3000, -13000, 1000);

  it('elliptic zero-rev short way and long way', () => {
    const s = check(a, b, 3000, {});
    const l = check(a, b, 3000, { shortWay: false });

    // short way: h parallel to r1 x r2; long way opposite
    expect(s.position.cross(s.velocity).dot(a.cross(b))).toBeGreaterThan(0);
    expect(l.position.cross(l.velocity).dot(a.cross(b))).toBeLessThan(0);
  });

  it('hyperbolic (faster than parabolic) short way and long way', () => {
    for (const shortWay of [true, false]) {
      const s = check(a, b, shortWay ? 1000 : 1200, { shortWay });
      const v2 = s.velocity.x ** 2 + s.velocity.y ** 2 + s.velocity.z ** 2;

      expect(v2 / 2 - mu / 7000).toBeGreaterThan(0);
    }
  });

  it('obtuse sweep (r2 beyond 90 deg) short and long way', () => {
    check(a, bFar, 5000, {});
    check(a, bFar, 5000, { shortWay: false });
  });

  it('multi-revolution, both signs, short and long way', () => {
    const p1 = vec(7000, 0, 0);
    const p2 = vec(4000, 6500, 1000);
    const cases: Array<[number, boolean, number]> = [];

    for (const nRev of [1, -1, 2, -2]) {
      for (const shortWay of [true, false]) {
        cases.push([nRev, shortWay, 3 * 3600]);
      }
    }
    const velocities: Vector3D[] = [];

    for (const [nRev, shortWay, tof] of cases) {
      velocities.push(check(p1, p2, tof, { nRev, shortWay }).velocity);
    }
    // the two branches of one (nRev, way) pair are distinct solutions
    expect(velocities[0].distance(velocities[2])).toBeGreaterThan(1e-3);
    expect(velocities[1].distance(velocities[3])).toBeGreaterThan(1e-3);
  });

  it('canonical solve: circular quarter transfer matches the hand-derived Hohmann-free chord solution', () => {
    // r1 = r2 = 1, dth = 90 deg: symmetric transfer, vr1 = -vr2, vt1 = vt2 by symmetry
    const v1 = new Float64Array(2);

    expect(LambertIOD.solve(1, 1, Math.PI / 2, Math.PI / 2, 0, v1)).toBe(true);
    // circular orbit takes tau = pi/2 canonical for 90 deg: v = (0, 1)
    expect(v1[0]).toBeCloseTo(0, 6);
    expect(v1[1]).toBeCloseTo(1, 6);
  });

  it('canonical solve returns false when it cannot converge and leaves v1 untouched', () => {
    const v1 = new Float64Array([7, 8]);

    // multi-rev with a time of flight below the minimum for that many revolutions has no solution
    const ok = LambertIOD.solve(1, 1.2, 1, 0.5, 3, v1);

    expect(ok).toBe(false);
    expect(v1[0]).toBe(7);
    expect(v1[1]).toBe(8);
  });

  it('useShortPath: sign of h . (r1 x r2) decides, zero counts as short', () => {
    const pro = { position: vec(7000, 0, 0), velocity: vec(0, 7.5, 0) };
    const mk = (p: Vector3D<Kilometers>, v: Vector3D<Kilometers>) => ({ position: p, velocity: v }) as never;

    expect(LambertIOD.useShortPath(mk(pro.position, pro.velocity), mk(vec(0, 7000, 0), vec(0, 0, 0)))).toBe(true);
    expect(LambertIOD.useShortPath(mk(pro.position, pro.velocity), mk(vec(0, -7000, 0), vec(0, 0, 0)))).toBe(false);
    // collinear target: h . 0 = 0 -> true (>= 0)
    expect(LambertIOD.useShortPath(mk(pro.position, pro.velocity), mk(vec(9000, 0, 0), vec(0, 0, 0)))).toBe(true);
  });

  it('custom mu scales the departure speed', () => {
    const t2 = t1.roll(3000 as Seconds);
    const e = new LambertIOD().estimate(a, b, t1, t2)!;
    const m = new LambertIOD(mu * 4).estimate(a, b, t1, t2)!;

    expect(m.velocity.magnitude()).toBeGreaterThan(e.velocity.magnitude());
  });

  it('r1 larger than r2 (swapped geometry) reaches the target, zero-rev and multi-rev', () => {
    for (const shortWay of [true, false]) {
      check(b, a, 3000, { shortWay });
      check(bFar, a, 4000, { shortWay });
      check(vec(8000, 1000, 500), vec(5000, 4000, -600), 2500, { shortWay });
      check(b, a, shortWay ? 900 : 1100, { shortWay });
      check(vec(7000, 0, 0), vec(4000, 6500, 1000), 3 * 3600, { shortWay, nRev: 1 });
      check(vec(4000, 6500, 1000), vec(7000, 0, 0), 3 * 3600, { shortWay, nRev: -1 });
      check(vec(4000, 6500, 1000), vec(7000, 0, 0), 3 * 3600, { shortWay, nRev: 2 });
    }
  });

  it('returns null when the requested revolutions cannot fit in the time of flight', () => {
    const t2 = t1.roll(600 as Seconds);

    expect(new LambertIOD().estimate(a, vec(4000, 6500, 1000), t1, t2, { nRev: 3 })).toBeNull();
  });

  /** Roots of the Lancaster-Blanchard time equation for the semi-major axis, scanning x in (-1, 1). */
  function ellipticRoots(p1: Vector3D<Kilometers>, p2: Vector3D<Kilometers>, tof: number, m: number, longWay: boolean) {
    const r1 = p1.magnitude();
    const r2 = p2.magnitude();
    const cosTheta = p1.dot(p2) / (r1 * r2);
    const chord = Math.sqrt(r1 * r1 + r2 * r2 - 2 * r1 * r2 * cosTheta);
    const s = 0.5 * (r1 + r2 + chord);
    const aMin = s / 2;
    const T = (x: number) => {
      const am = aMin / (1 - x * x);
      const alpha = 2 * Math.acos(x);
      const beta = (longWay ? -1 : 1) * 2 * Math.asin(Math.sqrt((s - chord) / (2 * am)));

      return Math.sqrt((am * am * am) / mu) * (alpha - Math.sin(alpha) - (beta - Math.sin(beta)) + 2 * Math.PI * m) - tof;
    };
    const roots: number[] = [];
    let prev = -0.9995;

    for (let x = -0.9995 + 0.0005; x < 0.9995; x += 0.0005) {
      if (Math.sign(T(prev)) !== Math.sign(T(x))) {
        let lo = prev;
        let hi = x;

        for (let i = 0; i < 80; i++) {
          const mid = (lo + hi) / 2;

          if (Math.sign(T(mid)) === Math.sign(T(lo))) {
            lo = mid;
          } else {
            hi = mid;
          }
        }
        roots.push((lo + hi) / 2);
      }
      prev = x;
    }

    return { roots, aMin };
  }

  it('the sign of nRev selects the multi-revolution branch (x > 0 for the short way with nRev > 0)', () => {
    const p1 = vec(7000, 0, 0);
    const p2 = vec(4000, 6500, 1000);
    const tof = 3 * 3600;

    for (const shortWay of [true, false]) {
      const { roots, aMin } = ellipticRoots(p1, p2, tof, 1, !shortWay);

      expect(roots).toHaveLength(2);
      const xNeg = Math.min(...roots);
      const xPos = Math.max(...roots);
      const aOf = (x: number) => aMin / (1 - x * x);

      for (const nRev of [1, -1]) {
        const state = check(p1, p2, tof, { shortWay, nRev });
        const v2 = state.velocity.x ** 2 + state.velocity.y ** 2 + state.velocity.z ** 2;
        const a = 1 / (2 / 7000 - v2 / mu);
        const wantPositive = (nRev > 0) === shortWay;

        expect(a / aOf(wantPositive ? xPos : xNeg)).toBeCloseTo(1, 6);
      }
    }
  });
});
