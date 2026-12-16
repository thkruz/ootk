import { Earth } from '../../body/Earth';
import { EpochUTC } from '../../time/EpochUTC';
import { breakupLocationAtEpoch } from '../BreakupLocation';
import { j2SecularRates } from '../J2Secular';

const D = Math.PI / 180;
const e0 = EpochUTC.fromDateTimeString('2024-03-01T00:00:00.000Z');

const circular = (extra: Record<string, unknown> = {}) => ({
  epoch: e0,
  semimajorAxis: 7000,
  eccentricity: 0,
  inclination: 60 * D,
  rightAscension: 30 * D,
  argPerigee: 0,
  meanAnomaly: 40 * D,
  ...extra,
}) as never;

describe('breakupLocationAtEpoch secular propagation', () => {
  it('a circular orbit moves by (n + argPerigeeDot + ... ) on the argument of latitude and RAAN by raanDot (hand-built ECI position)', () => {
    const dtSec = 0.3 * 86400;
    const epoch = EpochUTC.fromDateTimeString('2024-03-01T07:12:00.000Z');
    const rates = j2SecularRates(7000, 0, 60 * D);
    const u = 40 * D + (rates.meanAnomalyDot + rates.argPerigeeDot) * dtSec;
    const raan = 30 * D + rates.raanDot * dtSec;
    const inc = 60 * D;
    const a = 7000;
    const expected = [
      a * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(inc)),
      a * (Math.sin(raan) * Math.cos(u) + Math.cos(raan) * Math.sin(u) * Math.cos(inc)),
      a * Math.sin(u) * Math.sin(inc),
    ];

    expect(epoch.posix - e0.posix).toBeCloseTo(dtSec, 3);
    const loc = breakupLocationAtEpoch(circular(), epoch);

    expect(loc).not.toBeNull();
    expect(loc?.propagator).toBe('secular-j2');
    expect(loc?.epoch).toBe(epoch);
    expect(loc?.eci.position.x).toBeCloseTo(expected[0], 3);
    expect(loc?.eci.position.y).toBeCloseTo(expected[1], 3);
    expect(loc?.eci.position.z).toBeCloseTo(expected[2], 3);
  });

  it('works backwards in time (negative dt) with the same rates', () => {
    const epoch = EpochUTC.fromDateTimeString('2024-02-29T00:00:00.000Z');
    const dtSec = epoch.posix - e0.posix;
    const rates = j2SecularRates(7000, 0, 60 * D);
    const u = 40 * D + (rates.meanAnomalyDot + rates.argPerigeeDot) * dtSec;
    const raan = 30 * D + rates.raanDot * dtSec;
    const inc = 60 * D;
    const zExpected = 7000 * Math.sin(u) * Math.sin(inc);
    const xExpected = 7000 * (Math.cos(raan) * Math.cos(u) - Math.sin(raan) * Math.sin(u) * Math.cos(inc));
    const loc = breakupLocationAtEpoch(circular(), epoch);

    expect(loc?.eci.position.z).toBeCloseTo(zExpected, 3);
    expect(loc?.eci.position.x).toBeCloseTo(xExpected, 3);
  });

  it('radius equals the semimajor axis for a circular orbit and the geodetic altitude is positive and finite', () => {
    const loc = breakupLocationAtEpoch(circular(), EpochUTC.fromDateTimeString('2024-03-05T00:00:00.000Z'));

    expect(loc?.eci.position.magnitude()).toBeCloseTo(7000, 4);
    expect(loc?.altitudeKm).toBeGreaterThan(500);
    expect(loc?.altitudeKm).toBeLessThan(700);
    expect(Math.abs(loc?.latitudeDeg ?? 99)).toBeLessThanOrEqual(60.5);
    expect(loc?.latitudeDeg).toBe(loc?.geodetic.latDeg);
    expect(loc?.longitudeDeg).toBe(loc?.geodetic.lonDeg);
    expect(loc?.altitudeKm).toBe(loc?.geodetic.alt);
    expect(Earth.mu).toBeGreaterThan(0);
  });

  it('plain elements that also carry a stray line1 string but no line2 are still treated as elements', () => {
    const loc = breakupLocationAtEpoch(circular({ line1: 'not a tle' }), e0);

    expect(loc).not.toBeNull();
    expect(loc?.propagator).toBe('secular-j2');
  });

  it('plain elements carrying a stray line2 string but no line1 are still treated as elements', () => {
    const loc = breakupLocationAtEpoch(circular({ line2: 'not a tle' }), e0);

    expect(loc?.propagator).toBe('secular-j2');
  });

  it('returns null instead of throwing when the epoch is unusable', () => {
    expect(breakupLocationAtEpoch(circular(), null as never)).toBeNull();
  });
});
