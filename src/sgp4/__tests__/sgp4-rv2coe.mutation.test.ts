import { Sgp4 } from '../sgp4';

/*
 * Round trip against an independent forward model: Cartesian states are built from classical elements through the
 * perifocal frame and the 3-1-3 rotation (Vallado, Fundamentals of Astrodynamics, alg 10 "COE2RV"), then rv2coe
 * (alg 9) must give the elements back. Kepler's equation is used for the mean anomaly expectations.
 */
const MU = 398600.4418;
const TAU = 2 * Math.PI;
const D2R = Math.PI / 180;
const UNKNOWN = 999999.1;
const INFINITE = 999999.9;

type V3 = [number, number, number];

const rot313 = (v: V3, raan: number, inc: number, argp: number): V3 => {
  const [x, y, z] = v;
  const cO = Math.cos(raan);
  const sO = Math.sin(raan);
  const ci = Math.cos(inc);
  const si = Math.sin(inc);
  const cw = Math.cos(argp);
  const sw = Math.sin(argp);

  return [
    (cO * cw - sO * sw * ci) * x + (-cO * sw - sO * cw * ci) * y + sO * si * z,
    (sO * cw + cO * sw * ci) * x + (-sO * sw + cO * cw * ci) * y - cO * si * z,
    sw * si * x + cw * si * y + ci * z,
  ];
};

const coe2rv = (p: number, ecc: number, inc: number, raan: number, argp: number, nu: number): { r: V3; v: V3 } => {
  const rmag = p / (1 + ecc * Math.cos(nu));
  const rPqw: V3 = [rmag * Math.cos(nu), rmag * Math.sin(nu), 0];
  const k = Math.sqrt(MU / p);
  const vPqw: V3 = [-k * Math.sin(nu), k * (ecc + Math.cos(nu)), 0];

  return { r: rot313(rPqw, raan, inc, argp), v: rot313(vPqw, raan, inc, argp) };
};

const norm = (a: number): number => ((a % TAU) + TAU) % TAU;
const meanFromTrue = (ecc: number, nu: number): number => {
  const ea = Math.atan2(Math.sqrt(1 - ecc * ecc) * Math.sin(nu), ecc + Math.cos(nu));

  return norm(ea - ecc * Math.sin(ea));
};
/** Smallest absolute difference between two angles. */
const angDiff = (a: number, b: number): number => {
  const d = Math.abs(norm(a) - norm(b));

  return Math.min(d, TAU - d);
};

describe('Sgp4.rv2coe elliptical inclined orbits (type ei), every quadrant', () => {
  const a = 10000;
  const ecc = 0.3;
  const p = a * (1 - ecc * ecc);

  for (const incDeg of [30, 120]) {
    for (const raanDeg of [40, 250]) {
      for (const argpDeg of [30, 200]) {
        for (const nuDeg of [60, 300]) {
          it(`i=${incDeg} raan=${raanDeg} argp=${argpDeg} nu=${nuDeg}`, () => {
            const { r, v } = coe2rv(p, ecc, incDeg * D2R, raanDeg * D2R, argpDeg * D2R, nuDeg * D2R);
            const out = Sgp4.rv2coe(r, v, MU);

            expect(out.p).toBeCloseTo(p, 6);
            expect(out.a).toBeCloseTo(a, 6);
            expect(out.ecc).toBeCloseTo(ecc, 11);
            expect(out.incl).toBeCloseTo(incDeg * D2R, 11);
            expect(angDiff(out.omega, raanDeg * D2R)).toBeLessThan(1e-9);
            expect(angDiff(out.argp, argpDeg * D2R)).toBeLessThan(1e-9);
            expect(angDiff(out.nu, nuDeg * D2R)).toBeLessThan(1e-9);
            expect(angDiff(out.m, meanFromTrue(ecc, nuDeg * D2R))).toBeLessThan(1e-9);
            expect(out.m).toBeGreaterThanOrEqual(0);
            expect(out.m).toBeLessThan(TAU);
            // not applicable to this orbit type
            expect(out.arglat).toBe(UNKNOWN);
            expect(out.truelon).toBe(UNKNOWN);
            expect(out.lonper).toBe(UNKNOWN);
          });
        }
      }
    }
  }
});

describe('Sgp4.rv2coe special orbit types', () => {
  it('circular inclined (ci): argument of latitude, mean anomaly equals it', () => {
    for (const [uDeg, raanDeg] of [[50, 70], [250, 300], [10, 190]]) {
      const { r, v } = coe2rv(7000, 0, 51.6 * D2R, raanDeg * D2R, 0, uDeg * D2R);
      const out = Sgp4.rv2coe(r, v, MU);

      expect(out.ecc).toBeLessThan(1e-8);
      expect(angDiff(out.arglat, uDeg * D2R)).toBeLessThan(1e-9);
      expect(out.m).toBe(out.arglat);
      expect(angDiff(out.omega, raanDeg * D2R)).toBeLessThan(1e-9);
      expect(out.argp).toBe(UNKNOWN);
      expect(out.nu).toBe(UNKNOWN);
      expect(out.lonper).toBe(UNKNOWN);
      expect(out.truelon).toBe(UNKNOWN);
      expect(out.incl).toBeCloseTo(51.6 * D2R, 11);
    }
  });

  it('circular equatorial prograde (ce): true longitude, mean anomaly equals it', () => {
    for (const nuDeg of [40, 220]) {
      const { r, v } = coe2rv(7000, 0, 0, 0, 0, nuDeg * D2R);
      const out = Sgp4.rv2coe(r, v, MU);

      expect(out.incl).toBeCloseTo(0, 12);
      expect(angDiff(out.truelon, nuDeg * D2R)).toBeLessThan(1e-9);
      expect(out.m).toBe(out.truelon);
      expect(out.omega).toBe(UNKNOWN);
      expect(out.argp).toBe(UNKNOWN);
      expect(out.nu).toBe(UNKNOWN);
      expect(out.arglat).toBe(UNKNOWN);
      expect(out.lonper).toBe(UNKNOWN);
    }
  });

  it('circular equatorial retrograde (ce): true longitude measured against the motion', () => {
    for (const nuDeg of [40, 220]) {
      const { r, v } = coe2rv(7000, 0, Math.PI, 0, 0, nuDeg * D2R);
      const out = Sgp4.rv2coe(r, v, MU);

      expect(out.incl).toBeCloseTo(Math.PI, 12);
      // with i = 180 degrees the in-plane angle runs clockwise, so the longitude measured with the orbit equals nu
      expect(angDiff(out.truelon, nuDeg * D2R)).toBeLessThan(1e-9);
      expect(out.m).toBe(out.truelon);
    }
  });

  it('elliptical equatorial (ee) prograde and retrograde: longitude of periapsis, nu and mean anomaly', () => {
    const ecc = 0.2;
    const p = 9000 * (1 - ecc * ecc);

    for (const [incl, argpDeg, nuDeg] of [[0, 70, 100], [0, 250, 300], [Math.PI, 70, 100], [Math.PI, 250, 300]]) {
      const { r, v } = coe2rv(p, ecc, incl, 0, argpDeg * D2R, nuDeg * D2R);
      const out = Sgp4.rv2coe(r, v, MU);

      expect(out.ecc).toBeCloseTo(ecc, 11);
      expect(angDiff(out.lonper, argpDeg * D2R)).toBeLessThan(1e-9);
      expect(angDiff(out.nu, nuDeg * D2R)).toBeLessThan(1e-9);
      expect(angDiff(out.m, meanFromTrue(ecc, nuDeg * D2R))).toBeLessThan(1e-9);
      expect(out.omega).toBe(UNKNOWN);
      expect(out.argp).toBe(UNKNOWN);
      expect(out.arglat).toBe(UNKNOWN);
      expect(out.truelon).toBe(UNKNOWN);
    }
  });

  it('hyperbolic orbit: negative semi-major axis and hyperbolic mean anomaly', () => {
    const ecc = 1.5;
    const p = 12000;
    const nu = 0.5;
    const { r, v } = coe2rv(p, ecc, 40 * D2R, 20 * D2R, 60 * D2R, nu);
    const out = Sgp4.rv2coe(r, v, MU);
    const f = Math.asinh((Math.sqrt(ecc * ecc - 1) * Math.sin(nu)) / (1 + ecc * Math.cos(nu)));

    expect(out.ecc).toBeCloseTo(ecc, 10);
    expect(out.a).toBeCloseTo(p / (1 - ecc * ecc), 4);
    expect(out.a).toBeLessThan(0);
    expect(out.m).toBeCloseTo(ecc * Math.sinh(f) - f, 9);
    expect(out.nu).toBeCloseTo(nu, 9);
  });

  it('parabolic orbit: infinite semi-major axis and Barker mean anomaly', () => {
    const p = 14000;
    const nu = 0.8;
    const { r, v } = coe2rv(p, 1, 40 * D2R, 20 * D2R, 60 * D2R, nu);
    const out = Sgp4.rv2coe(r, v, MU);
    const d = Math.tan(nu / 2);

    expect(out.a).toBe(INFINITE);
    expect(out.p).toBeCloseTo(p, 6);
    expect(out.ecc).toBeCloseTo(1, 9);
    expect(out.m).toBeCloseTo(d + (d * d * d) / 3, 7);
  });

  it('degenerate rectilinear state (r parallel to v) returns the unknown sentinel everywhere', () => {
    const out = Sgp4.rv2coe([7000, 0, 0], [1, 0, 0], MU);

    for (const key of ['p', 'a', 'ecc', 'incl', 'omega', 'argp', 'nu', 'm', 'arglat', 'truelon', 'lonper'] as const) {
      expect(out[key]).toBe(UNKNOWN);
    }
  });

  it('a state with a tiny but nonzero angular momentum is still analysed', () => {
    // |h| = 1e-6 * 7000 = 7e-3 > 1e-8 threshold
    const out = Sgp4.rv2coe([7000, 0, 0], [0, 1e-6, 0], MU);

    expect(out.p).not.toBe(UNKNOWN);
    expect(out.p).toBeCloseTo((7000 * 1e-6) ** 2 / MU, 14);
  });

  it('near-zero specific energy gives the infinite semi-major axis, real energy the vis-viva value', () => {
    const r: V3 = [7000, 0, 0];
    const vEsc = Math.sqrt((2 * MU) / 7000);
    const parabolic = Sgp4.rv2coe(r, [0, vEsc, 0], MU);

    expect(parabolic.a).toBe(INFINITE);
    const circ = Sgp4.rv2coe(r, [0, Math.sqrt(MU / 7000), 0], MU);

    expect(circ.a).toBeCloseTo(7000, 6);
  });
});
