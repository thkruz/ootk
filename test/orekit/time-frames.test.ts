import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  Degrees, DynamicGroundObject, Earth, type EarthOrientationOptions, EphemerisSatellite, EpochUTC, Geodetic, GroundStation,
  ITRF, J2000, Kilometers, KilometersPerSecond, RIC, Satellite, Seconds, TEME, TleLine1, TleLine2, ValidationError, Vector3D,
} from '../../src/main';

type Vec = [number, number, number];
type PV = [Vec, Vec];
type Reference = [string, Vec, Vec];
interface Erfa {
  iso: string;
  jd: number;
  taiJD: number;
  ttJD: number;
  tdbTT: number;
  gmst: number;
  teme: PV;
  fixed: PV;
}
const erfa: Erfa[] = JSON.parse(readFileSync(new URL('./erfa.json', import.meta.url), 'utf8'));
const orientation: (EarthOrientationOptions & { iso: string; gmst: number; fixed: PV })[] =
  JSON.parse(readFileSync(new URL('./orientation.json', import.meta.url), 'utf8'));
const orekit: {
  pairs: [TleLine1, TleLine2][];
  clocks: [string, [number, number, number, number]][];
  teme: Reference[];
  fixed: Reference[];
  site: Reference[];
  ric: [number, Vec, Vec][];
} = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const input: PV = [[7000, -1200, 2300], [1.25, 6.8, -2.1]];
const vectors = ([p, v]: PV) => [
  new Vector3D(...p as [Kilometers, Kilometers, Kilometers]),
  new Vector3D(...v as [KilometersPerSecond, KilometersPerSecond, KilometersPerSecond]),
] as const;

function checkState(actual: J2000 | ITRF | TEME | RIC, expected: PV, metres: number, metresPerSecond: number) {
  const [p, v] = vectors(expected);

  expect(actual.position.subtract(p).magnitude() * 1000).toBeLessThan(metres);
  expect(actual.velocity.subtract(v).magnitude() * 1000).toBeLessThan(metresPerSecond);
}

describe('Optional Earth orientation against ERFA', () => {
  it('covers both signs of DUT1 and independent pole coordinates', () => {
    expect(orientation).toHaveLength(10);
    expect(orientation.some((row) => (row.dut1Seconds ?? 0) < 0)).toBe(true);
    expect(orientation.some((row) => (row.dut1Seconds ?? 0) > 0)).toBe(true);
  });

  for (const { iso, gmst, fixed, ...eop } of orientation) {
    it(`checks position, velocity and direction at ${iso} with ${JSON.stringify(eop)}`, () => {
      const epoch = EpochUTC.fromDateTime(new Date(iso));
      const inertial = new J2000(epoch, ...vectors(input));
      const terrestrial = new ITRF(epoch, ...vectors(fixed));
      const direction = ITRF.rotateToJ2000(terrestrial.position, epoch, eop);

      expect(Math.abs(epoch.gmstAngle(eop.dut1Seconds) - gmst)).toBeLessThan(5e-11);
      expect(Math.abs(epoch.gmstAngleDegrees(eop.dut1Seconds) - gmst * 180 / Math.PI)).toBeLessThan(3e-9);
      expect(Earth.nutation(epoch, eop.dut1Seconds).gast)
        .toBeCloseTo((gmst + Earth.nutation(epoch).eqEq) % (2 * Math.PI), 9);
      checkState(inertial.toITRF(eop), fixed, 0.001, 1e-6);
      checkState(terrestrial.toJ2000(eop), input, 0.001, 1e-6);
      expect(direction.subtract(inertial.position).magnitude()).toBeLessThan(1e-6);
    });
  }

  it('preserves the default path and supports partial inputs without retaining state', () => {
    const utc = EpochUTC.fromDateTime(new Date(orientation[0].iso));
    const state = new J2000(utc, ...vectors(input));
    const original = state.toITRF();
    const legacy = { model: 'legacy' } as const;
    const zero = { dut1Seconds: 0, xpArcsec: 0, ypArcsec: 0 };

    checkState(state.toITRF({ dut1Seconds: orientation[0].dut1Seconds }), orientation[0].fixed, 0.001, 1e-6);
    checkState(state.toITRF({ xpArcsec: orientation[1].xpArcsec }), orientation[1].fixed, 0.001, 1e-6);
    expect(state.toITRF()).toEqual(original);
    expect(state.toITRF({})).toEqual(original);
    expect(state.toITRF(zero)).toEqual(state.toITRF(legacy));
    expect(original.toJ2000(zero)).toEqual(original.toJ2000(legacy));
  });

  it('passes corrections through satellite and ground object conversions', () => {
    const { iso, ...eop } = orientation[4];
    const date = new Date(iso);
    const utc = EpochUTC.fromDateTime(date);
    const site = { lat: 42 as Degrees, lon: -72 as Degrees, alt: 0.25 as Kilometers };
    const station = new GroundStation(site);
    const expected = station.toGeodetic().toITRF(utc).toJ2000(eop);
    const moving = new DynamicGroundObject({
      waypoints: [{ time: date, ...site }, { time: new Date(date.getTime() + 60000), ...site, lat: 43 as Degrees }],
    });
    const [tle1, tle2] = orekit.pairs[11];
    const sat = new Satellite({ tle1, tle2 });
    const sample = new Date('2024-04-09T12:00:00Z');
    const ephemeris = Array.from({ length: 10 }, (_, i) => new J2000(utc.roll(i * 60 as Seconds), ...vectors(input)));
    const tabulated = new EphemerisSatellite({ ephemeris });

    expect(station.toJ2000(date, eop)).toEqual(expected);
    expect(moving.getJ2000(date, eop)).toEqual(expected);
    expect(sat.toITRF(sample, eop)).toEqual(sat.toJ2000(sample).toITRF(eop));
    expect(sat.toGeodetic(sample, eop)).toEqual(sat.toITRF(sample, eop).toGeodetic());
    expect(tabulated.toITRF(date, eop)).toEqual(tabulated.toJ2000(date).toITRF(eop));
  });

  it('rejects nonfinite corrections', () => {
    const utc = EpochUTC.fromDateTime(new Date(orientation[0].iso));
    const state = new J2000(utc, ...vectors(input));

    expect(() => state.toITRF({ model: 'iers2010', xpArcsec: 0.2 })).toThrow(RangeError);
    for (const invalid of [{ dut1Seconds: NaN }, { xpArcsec: Infinity }, { ypArcsec: -Infinity }]) {
      expect(() => state.toITRF(invalid)).toThrow(ValidationError);
      expect(() => state.toITRF().toJ2000(invalid)).toThrow(ValidationError);
    }
  });
});

describe('Time scales and reference frames', () => {
  it('aligns all eight UTC epochs including the two leap transitions', () => {
    const dates = erfa.map((row) => row.iso);

    expect(new Set(dates).size).toBe(8);
    for (const rows of [orekit.clocks, orekit.teme, orekit.fixed, orekit.site]) {
      expect(rows.map((row) => row[0])).toEqual(dates);
    }
    for (const i of [2, 4]) {
      expect(Date.parse(dates[i + 1]) - Date.parse(dates[i])).toBe(1000);
      expect(orekit.clocks[i + 1][1][3] - orekit.clocks[i][1][3]).toBe(2);
    }
  });

  erfa.forEach((row, i) => {
    const utc = EpochUTC.fromDateTime(new Date(row.iso));
    const j2000 = new J2000(utc, ...vectors(input));

    it(`compares UTC, TAI, TT, TDB, GPS and GMST at ${row.iso}`, () => {
      const [, [tai, tt, tdbTT, elapsed]] = orekit.clocks[i];
      const gps = utc.toGPS();
      const correction = utc.toTDB().posix - utc.toTT().posix;

      expect(utc.toTAI().posix - utc.posix).toBe(tai);
      expect(Math.abs(utc.toTT().posix - utc.posix - tt)).toBeLessThan(1e-6);
      expect(Math.abs(correction - tdbTT)).toBeLessThan(1e-6);
      expect(Math.abs(correction - row.tdbTT)).toBeLessThan(4e-5);
      expect(Math.abs(gps.week * 604800 + gps.seconds - elapsed)).toBeLessThan(1e-6);
      expect(Math.abs(gps.toUTC().posix - utc.posix)).toBeLessThan(1e-6);
      expect(Math.abs(utc.toJulianDate() - row.jd)).toBeLessThan(5e-10);
      expect(Math.abs(utc.toTAI().toJulianDate() - row.taiJD)).toBeLessThan(5e-10);
      expect(Math.abs(utc.toTT().toJulianDate() - row.ttJD)).toBeLessThan(5e-10);
      expect(Math.abs(utc.gmstAngle() - row.gmst)).toBeLessThan(2e-9);
    });

    it(`checks both directions with independent ERFA inputs at ${row.iso}`, () => {
      checkState(j2000.toTEME(), row.teme, 0.001, 1e-6);
      checkState(new TEME(utc, ...vectors(row.teme)).toJ2000(), input, 0.001, 1e-6);
      checkState(j2000.toITRF({ model: 'legacy' }), row.fixed, 0.02, 2e-5);
      checkState(new ITRF(utc, ...vectors(row.fixed)).toJ2000({ model: 'legacy' }), input, 0.02, 2e-5);
    });

    it(`checks a stationary site in EME2000 at ${row.iso}`, () => {
      const [, p, v] = orekit.site[i];
      const site = Geodetic.fromDegrees(42 as Degrees, -72 as Degrees, 0.25 as Kilometers);

      checkState(site.toITRF(utc).toJ2000({ model: 'legacy' }), [p, v], 1, 0.001);
    });

    it(`bounds differences from Orekit frame conventions at ${row.iso}`, () => {
      const [, tp, tv] = orekit.teme[i];
      const [, fp, fv] = orekit.fixed[i];

      checkState(j2000.toTEME(), [tp, tv], 0.1, 0.00015);
      checkState(j2000.toITRF({ model: 'legacy' }), [fp, fv], 1, 0.001);
    });
  });

  it('projects relative position and inertial velocity into Orekit QSW axes', () => {
    const utc = EpochUTC.fromDateTime(new Date('2000-01-01T11:58:55.816Z'));
    const origin = new J2000(utc, ...vectors(input));
    const target = new J2000(utc, ...vectors([[7003, -1205, 2301], [1.246, 6.802, -2.094]]));
    const [, p, v] = orekit.ric[0];

    checkState(RIC.fromJ2000(target, origin), [p, v], 1e-8, 1e-10);
  });
});
