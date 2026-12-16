import { DataHandler } from '../../data/DataHandler';
import { Earth } from '../../body/Earth';
import { EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, Vector3D } from '../../main';
import { EarthGravity } from '../EarthGravity';

/**
 * Independent oracle: the EGM-96 (de-normalised) geopotential
 *   V = mu/r * sum_n (Re/r)^n sum_m P_nm(sin phi) (C_nm cos(m lambda) + S_nm sin(m lambda))
 * differentiated numerically (central differences) in the Earth-fixed frame. The J2000 acceleration of
 * EarthGravity(degree, order) minus its point-mass part must equal the rotated gradient.
 */
function legendre(n: number, m: number, x: number): number {
  // Associated Legendre function without Condon-Shortley phase, via standard recurrences.
  let pmm = 1;

  if (m > 0) {
    const s = Math.sqrt((1 - x) * (1 + x));
    let f = 1;

    for (let i = 1; i <= m; i++) {
      pmm *= f * s;
      f += 2;
    }
  }
  if (n === m) {
    return pmm;
  }
  let pmmp1 = x * (2 * m + 1) * pmm;

  if (n === m + 1) {
    return pmmp1;
  }
  let pll = 0;

  for (let l = m + 2; l <= n; l++) {
    pll = (x * (2 * l - 1) * pmmp1 - (l + m - 1) * pmm) / (l - m);
    pmm = pmmp1;
    pmmp1 = pll;
  }

  return pll;
}

function potentialAspherical(p: number[], degree: number, order: number): number {
  const r = Math.hypot(p[0], p[1], p[2]);
  const sinPhi = p[2] / r;
  const lambda = Math.atan2(p[1], p[0]);
  const dh = DataHandler.getInstance();
  let sum = 0;

  for (let n = 2; n <= degree; n++) {
    const ratio = (Earth.radiusEquator / r) ** n;

    for (let m = 0; m <= Math.min(n, order); m++) {
      const c = dh.getEgm96Coeffs(n, m);

      sum += ratio * legendre(n, m, sinPhi) * (c[2] * Math.cos(m * lambda) + c[3] * Math.sin(m * lambda));
    }
  }

  return (Earth.mu / r) * sum;
}

function gradient(p: number[], degree: number, order: number): number[] {
  const h = 0.05;
  const g = [0, 0, 0];

  for (let i = 0; i < 3; i++) {
    const a = [...p];
    const b = [...p];

    a[i] += h;
    b[i] -= h;
    g[i] = (potentialAspherical(a, degree, order) - potentialAspherical(b, degree, order)) / (2 * h);
  }

  return g;
}

describe('EarthGravity aspherical terms against an independent geopotential gradient', () => {
  const epoch = EpochUTC.fromDateTimeString('2024-03-05T07:30:00.000Z');
  const zeroV = new Vector3D<KilometersPerSecond>(0 as KilometersPerSecond, 0 as KilometersPerSecond, 0 as KilometersPerSecond);

  const states = [
    new J2000(epoch, new Vector3D<Kilometers>(-4500 as Kilometers, 4800 as Kilometers, 3200 as Kilometers), zeroV),
    new J2000(epoch, new Vector3D<Kilometers>(6900 as Kilometers, -1200 as Kilometers, -2500 as Kilometers), zeroV),
    new J2000(epoch, new Vector3D<Kilometers>(2000 as Kilometers, -7500 as Kilometers, 1500 as Kilometers), zeroV),
  ];

  const cases: [number, number][] = [[2, 0], [2, 2], [3, 1], [4, 4], [5, 3], [8, 8], [8, 4], [12, 12], [16, 10]];

  for (const [degree, order] of cases) {
    it(`matches the gradient for degree ${degree} order ${order}`, () => {
      for (const state of states) {
        const full = new EarthGravity(degree, order).acceleration(state);
        const point = new EarthGravity(1, 0).acceleration(state);
        const asph = full.subtract(point);

        // Oracle in the Earth-fixed frame, rotated back with the same frame transform.
        const itrf = state.toITRF();
        const g = gradient([itrf.position.x, itrf.position.y, itrf.position.z], degree, order);
        const expected = new ITRF(
          epoch,
          new Vector3D<Kilometers>(g[0] as Kilometers, g[1] as Kilometers, g[2] as Kilometers),
          zeroV,
        ).toJ2000().position;

        const scale = Math.max(expected.magnitude(), 1e-12);

        expect(Math.abs(asph.x - expected.x) / scale).toBeLessThan(2e-4);
        expect(Math.abs(asph.y - expected.y) / scale).toBeLessThan(2e-4);
        expect(Math.abs(asph.z - expected.z) / scale).toBeLessThan(2e-4);
      }
    });
  }

  it('point-mass part equals -mu r / |r|^3', () => {
    const s = states[0];
    const a = new EarthGravity(0, 0).acceleration(s);
    const r = s.position.magnitude();

    expect(a.x).toBeCloseTo((-Earth.mu * s.position.x) / r ** 3, 12);
    expect(a.y).toBeCloseTo((-Earth.mu * s.position.y) / r ** 3, 12);
    expect(a.z).toBeCloseTo((-Earth.mu * s.position.z) / r ** 3, 12);
  });

  it('aspherical flag boundary: degree 1 has no aspherical part, degree 2 does', () => {
    const s = states[1];
    const a1 = new EarthGravity(1, 1).acceleration(s);
    const a2 = new EarthGravity(2, 0).acceleration(s);

    expect(a2.subtract(a1).magnitude()).toBeGreaterThan(1e-7);
  });
});
