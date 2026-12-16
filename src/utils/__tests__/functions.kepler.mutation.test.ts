import { describe, expect, it } from 'vitest';
import { newtonM, newtonNu } from '../functions';

const TAU = 2 * Math.PI;
const wrap2pi = (x: number): number => x - Math.floor(x / TAU) * TAU;

/** Forward relations, independent of the Newton iteration under test. */
const keplerM = (e: number, E: number): number => E - e * Math.sin(E);
const hyperM = (e: number, F: number): number => e * Math.sinh(F) - F;
const nuFromE = (e: number, E: number): number => 2 * Math.atan2(Math.sqrt(1 + e) * Math.sin(E / 2), Math.sqrt(1 - e) * Math.cos(E / 2));
const nuFromF = (e: number, F: number): number => 2 * Math.atan2(Math.sqrt(e + 1) * Math.sinh(F / 2), Math.sqrt(e - 1) * Math.cosh(F / 2));
const angDiff = (a: number, b: number): number => Math.abs(Math.atan2(Math.sin(a - b), Math.cos(a - b)));

const ellEcc = [1e-6, 0.01, 0.3, 0.7, 0.95, 0.99, 0.9999];
const ellM = [-9, -3.5, -3, -1, -1e-3, 0, 1e-3, 0.5, 2, 3, 3.1, 3.2, 5, 9];
const hypEcc = [1.0001, 1.2, 1.5, 1.59, 1.61, 2, 3.5, 3.7, 6];
const hypM = [-30, -8, -3.5, -3, -1, -1e-3, 0, 1e-3, 1, 3, 3.5, 8, 30];

describe('newtonM', () => {
  it('solves the elliptic Kepler equation and returns the matching true anomaly', () => {
    for (const e of ellEcc) {
      for (const m of ellM) {
        const { e0, nu } = newtonM(e, m);

        expect(Math.abs(keplerM(e, e0) - m)).toBeLessThan(1e-11);
        expect(angDiff(nu, nuFromE(e, e0))).toBeLessThan(1e-9);
      }
    }
  });

  it('solves the hyperbolic Kepler equation and returns the matching true anomaly', () => {
    for (const e of hypEcc) {
      for (const m of hypM) {
        const { e0, nu } = newtonM(e, m);

        expect(Math.abs(hyperM(e, e0) - m)).toBeLessThan(1e-9 * Math.max(1, Math.abs(m)));
        expect(angDiff(nu, nuFromF(e, e0))).toBeLessThan(1e-8);
      }
    }
  });

  it('solves the parabolic (Barker) equation: M = D + D^3/3 with nu = 2 atan D', () => {
    for (const m of [-20, -2, -0.3, 0.3, 1, 5, 40]) {
      const { e0, nu } = newtonM(1, m);

      expect(e0 + (e0 * e0 * e0) / 3).toBeCloseTo(m, 9);
      expect(nu).toBeCloseTo(2 * Math.atan(e0), 12);
    }
    // within 1e-8 of 1 on either side still takes the parabolic branch
    expect(newtonM(1 + 5e-9, 2).e0).toBeCloseTo(newtonM(1, 2).e0, 12);
    expect(newtonM(1 - 5e-9, 2).e0).toBeCloseTo(newtonM(1, 2).e0, 12);
  });

  it('near-circular orbits (e < 1e-8) return the mean anomaly unchanged; just above is solved', () => {
    expect(newtonM(0, 1.25)).toEqual({ e0: 1.25, nu: 1.25 });
    expect(newtonM(5e-9, -2.5)).toEqual({ e0: -2.5, nu: -2.5 });
    const above = newtonM(1.0001e-8, 1.25);

    expect(above.e0).not.toBe(1.25);
    expect(keplerM(1.0001e-8, above.e0)).toBeCloseTo(1.25, 14);
  });

  it('the circular shortcut applies up to and including ecc = 1e-8 (the threshold is exclusive)', () => {
    expect(newtonM(1e-8, 1.25)).toEqual({ e0: 1.25, nu: 1.25 });
  });

  it('converges within the 50 iteration budget for a very eccentric start at small mean anomaly', () => {
    const { e0 } = newtonM(0.9999, 1e-4);

    expect(Math.abs(keplerM(0.9999, e0) - 1e-4)).toBeLessThan(1e-12);
  });
});

describe('newtonNu', () => {
  it('maps true anomaly to eccentric and mean anomaly for ellipses, wrapped to [0, 2pi)', () => {
    for (const e of [0.001, 0.2, 0.6, 0.9, 0.999]) {
      for (const nu of [-3, -2, -0.5, 0, 0.5, 2, 3, 3.1, 4, 6]) {
        const { e0, m } = newtonNu(e, nu);
        const E = 2 * Math.atan2(Math.sqrt(1 - e) * Math.sin(nu / 2), Math.sqrt(1 + e) * Math.cos(nu / 2));
        const M = E - e * Math.sin(E);

        expect(angDiff(e0, E)).toBeLessThan(1e-10);
        expect(e0).toBeGreaterThanOrEqual(0);
        expect(e0).toBeLessThan(TAU);
        expect(m).toBeGreaterThanOrEqual(0);
        expect(m).toBeLessThan(TAU);
        expect(angDiff(m, wrap2pi(M))).toBeLessThan(1e-10);
      }
    }
  });

  it('negative true anomaly gives a mean anomaly in the upper half turn', () => {
    const { m, e0 } = newtonNu(0.3, -0.4);

    expect(m).toBeGreaterThan(Math.PI);
    expect(e0).toBeGreaterThan(Math.PI);
  });

  it('is the identity (modulo one turn) for circular orbits', () => {
    const a = newtonNu(0, -1.5);

    expect(a.e0).toBeCloseTo(TAU - 1.5, 14);
    expect(a.m).toBeCloseTo(TAU - 1.5, 14);
    expect(newtonNu(9e-9, 2)).toEqual({ e0: 2, m: 2 });
    expect(newtonNu(-9e-9, 2)).toEqual({ e0: 2, m: 2 });
  });

  it('at ecc exactly 1e-8 the elliptic formula applies', () => {
    const { m } = newtonNu(1e-8, 1.25);
    const E = 2 * Math.atan2(Math.sqrt(1 - 1e-8) * Math.sin(0.625), Math.sqrt(1 + 1e-8) * Math.cos(0.625));

    expect(m).toBeCloseTo(E - 1e-8 * Math.sin(E), 15);
    expect(m).not.toBe(1.25);
  });

  it('parabolic: e0 = tan(nu/2), m = e0 + e0^3/3, with no wrapping of negative values', () => {
    for (const nu of [-2.5, -1, 0.7, 2.5]) {
      const d = Math.tan(nu / 2);
      const { e0, m } = newtonNu(1, nu);

      expect(e0).toBeCloseTo(d, 14);
      expect(m).toBeCloseTo(d + (d * d * d) / 3, 13);
    }
    expect(newtonNu(1, -1).m).toBeLessThan(0);
    expect(newtonNu(1 + 9e-9, -1).m).toBeLessThan(0);
    expect(newtonNu(1 - 9e-9, -1).m).toBeLessThan(0);
  });

  it('hyperbolic: eccentric anomaly F and mean anomaly M = e sinh F - F inside the asymptotes', () => {
    for (const e of [1.1, 2, 5]) {
      const limit = Math.PI - Math.acos(1 / e);

      for (const f of [-0.9, -0.3, 0.2, 0.9]) {
        const nu = f * limit;
        const F = 2 * Math.atanh(Math.sqrt((e - 1) / (e + 1)) * Math.tan(nu / 2));
        const { e0, m } = newtonNu(e, nu);

        expect(e0).toBeCloseTo(F, 10);
        expect(m).toBeCloseTo(hyperM(e, F), 9);
      }
    }
  });

  it('hyperbolic true anomalies outside the asymptote have no solution (zeros)', () => {
    const e = 2;
    const limit = Math.PI - Math.acos(1 / e);

    expect(newtonNu(e, limit + 0.1)).toEqual({ e0: 0, m: 0 });
    expect(newtonNu(e, -limit - 0.1)).toEqual({ e0: 0, m: 0 });
    // an anomaly one full turn away is wrapped first
    const inside = newtonNu(e, 0.5);

    expect(newtonNu(e, 0.5 + TAU).e0).toBeCloseTo(inside.e0, 10);
    expect(newtonNu(e, 0.5 + TAU).m).toBeCloseTo(inside.m, 9);
  });

  it('round-trips with newtonM for ellipses and hyperbolas', () => {
    for (const e of [0.1, 0.8, 1.5, 4]) {
      const limit = e > 1 ? Math.PI - Math.acos(1 / e) : Math.PI;

      for (const f of [-0.7, 0.2, 0.6]) {
        const nu = f * limit;
        const { m } = newtonNu(e, nu);
        const back = newtonM(e, e < 1 ? m : m).nu;

        expect(angDiff(back, nu)).toBeLessThan(1e-7);
      }
    }
  });
});
