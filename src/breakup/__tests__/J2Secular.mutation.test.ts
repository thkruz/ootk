import { Earth } from '../../body/Earth';
import { j2SecularRates } from '../J2Secular';

const DEG = Math.PI / 180;

describe('j2SecularRates', () => {
  it('sun-synchronous orbit precesses the node eastward at 360 deg per tropical year (Vallado 9-41)', () => {
    // a = 7078.137 km (700 km altitude), e = 0.001, i = 98.19 deg is close to sun-synchronous.
    const r = j2SecularRates(7078.137, 0.001, 98.19 * DEG);
    const degPerDay = r.raanDot * 86400 / DEG;

    expect(degPerDay).toBeGreaterThan(0.95);
    expect(degPerDay).toBeLessThan(1.02);
  });

  it('hand-computed rates for a = 7000 km, e = 0.1, i = 60 deg', () => {
    const a = 7000;
    const e = 0.1;
    const i = 60 * DEG;
    const r = j2SecularRates(a, e, i);
    const n = Math.sqrt(Earth.mu / a ** 3);
    const p = a * (1 - e * e);
    const k = Earth.j2 * (Earth.radiusEquator / p) ** 2;

    expect(r.meanMotion).toBeCloseTo(n, 15);
    expect(r.raanDot).toBeCloseTo(-1.5 * n * k * 0.5, 15);
    expect(r.argPerigeeDot).toBeCloseTo(0.75 * n * k * (5 * 0.25 - 1), 15);
    expect(r.meanAnomalyDot).toBeCloseTo(n + 0.75 * n * k * Math.sqrt(0.99) * (3 * 0.25 - 1), 15);
    // Sign sanity: prograde node regresses (negative), perigee advances below the critical inclination... 60 deg is below 63.43.
    expect(r.raanDot).toBeLessThan(0);
    expect(r.argPerigeeDot).toBeGreaterThan(0);
  });

  it('argument of perigee freezes at the critical inclination acos(1/sqrt(5)) = 63.4349 deg', () => {
    const r = j2SecularRates(26560, 0.7, Math.acos(1 / Math.sqrt(5)));

    expect(Math.abs(r.argPerigeeDot)).toBeLessThan(1e-18);
  });

  it('mean-anomaly correction vanishes at cos^2 i = 1/3 and the node rate vanishes for a polar orbit', () => {
    const r = j2SecularRates(8000, 0.2, Math.acos(1 / Math.sqrt(3)));

    expect(r.meanAnomalyDot).toBeCloseTo(r.meanMotion, 15);
    expect(Math.abs(j2SecularRates(8000, 0.2, Math.PI / 2).raanDot)).toBeLessThan(1e-20);
  });

  it('retrograde orbit has the opposite node rate of its prograde mirror', () => {
    const pro = j2SecularRates(7500, 0.05, 40 * DEG);
    const retro = j2SecularRates(7500, 0.05, 140 * DEG);

    expect(retro.raanDot).toBeCloseTo(-pro.raanDot, 15);
    expect(retro.argPerigeeDot).toBeCloseTo(pro.argPerigeeDot, 15);
  });

  it('a custom mu changes the mean motion as sqrt(mu)', () => {
    const base = j2SecularRates(7000, 0, 0.5);
    const scaled = j2SecularRates(7000, 0, 0.5, Earth.mu * 4);

    expect(scaled.meanMotion / base.meanMotion).toBeCloseTo(2, 12);
  });

  it('circular orbit (e = 0) is valid', () => {
    expect(Number.isFinite(j2SecularRates(7000, 0, 0.3).raanDot)).toBe(true);
  });

  it.each([
    ['zero semimajor axis', 0, 0.1, 1],
    ['negative semimajor axis', -7000, 0.1, 1],
    ['NaN semimajor axis', Number.NaN, 0.1, 1],
    ['negative eccentricity', 7000, -0.01, 1],
    ['parabolic eccentricity', 7000, 1, 1],
    ['hyperbolic eccentricity', 7000, 1.5, 1],
    ['NaN eccentricity', 7000, Number.NaN, 1],
    ['NaN inclination', 7000, 0.1, Number.NaN],
    ['infinite inclination', 7000, 0.1, Number.POSITIVE_INFINITY],
  ])('returns all-NaN for %s', (_n, a, e, i) => {
    const r = j2SecularRates(a, e, i);

    expect(Number.isNaN(r.meanMotion)).toBe(true);
    expect(Number.isNaN(r.raanDot)).toBe(true);
    expect(Number.isNaN(r.argPerigeeDot)).toBe(true);
    expect(Number.isNaN(r.meanAnomalyDot)).toBe(true);
  });

  it('just below e = 1 is still accepted', () => {
    expect(Number.isFinite(j2SecularRates(30000, 0.999, 1).meanMotion)).toBe(true);
  });
});
