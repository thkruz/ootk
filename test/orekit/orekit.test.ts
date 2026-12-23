import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ClassicalElements, Degrees, DormandPrince54Propagator, EpochUTC, ForceModel, Geodetic, ITRF, Kilometers, KilometersPerSecond, Radians, Vector3D,
  RungeKutta4Propagator, RungeKutta89Propagator, Seconds, Sgp4, Sgp4OpsMode, TleLine1, TleLine2, ecef2rae, lla2ecef,
} from '../../src/main';

type Vec = [number, number, number];
type Elements = [Kilometers, number, Radians, Radians, Radians, Radians];
interface Reference {
  pairs: [TleLine1, TleLine2][];
  tle: [[number, number], Vec, Vec][];
  kepler: [Elements, Seconds, Vec, Vec][];
  station: [[Degrees, Degrees, Kilometers], Vec, Vec][];
  time: [string, number, number][];
}
const data: Reference = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const epoch = EpochUTC.fromDate({ year: 2024, month: 1, day: 1 });
const mu = 398600.4415;
const distance = (q: { x: number; y: number; z: number }, [x, y, z]: Vec) => Math.hypot(q.x - x, q.y - y, q.z - z);

describe('Orekit 14.0 reference comparisons', () => {
  it('covers every reference family', () => {
    expect([data.pairs.length, data.tle.length, data.kepler.length, data.station.length, data.time.length])
      .toEqual([12, 84, 25, 7, 5]);
  });

  for (const [[id, seconds], p, v] of data.tle) {
    const [l1, l2] = data.pairs[id];
    const circular = l2.slice(26, 33) === '0000000';

    it(`TEME case ${id} at ${seconds}s${circular ? ' (known eccentricity floor difference)' : ''}`, () => {
      const rec = Sgp4.createSatrec(l1, l2, undefined, Sgp4OpsMode.IMPROVED);
      const state = Sgp4.propagate(rec, seconds / 60);

      if (!state.position || !state.velocity) {
        throw Error(`Propagation error ${rec.error}`);
      }
      const metres = distance(state.position, p) * 1000;
      const metresPerSecond = distance(state.velocity, v) * 1000;

      if (circular) {
        // At e=0, Vallado floors e at 1e-6 even for deep space. Orekit SDP4 does not.
        // Track this separately from the agreement cases. See README for the control experiment.
        expect(id).toBe(10);
        expect(metres).toBeGreaterThan(42);
        expect(metres).toBeLessThan(85);
        expect(metresPerSecond).toBeLessThan(0.0031);
      } else {
        expect(metres).toBeLessThan(0.001);
        expect(metresPerSecond).toBeLessThan(1e-6);
      }
    });
  }

  for (const [[semimajorAxis, eccentricity, inclination, rightAscension, argPerigee, trueAnomaly], dt, p, v] of data.kepler) {
    it(`two-body state, a=${semimajorAxis} km at ${dt}s`, () => {
      const elements = new ClassicalElements({ epoch, semimajorAxis, eccentricity, inclination, rightAscension, argPerigee, trueAnomaly, mu });
      const end = epoch.roll(dt);
      const state = elements.propagate(end).toJ2000();

      expect(distance(state.position, p)).toBeLessThan(1e-7);
      expect(distance(state.velocity, v)).toBeLessThan(1e-10);
      if (dt !== 0 && Math.abs(dt) <= 3600) {
        const integrated = new RungeKutta4Propagator(elements.toJ2000(), new ForceModel().setGravity(mu), 5).propagate(end);

        expect(distance(integrated.position, p)).toBeLessThan(1e-4);
        expect(distance(integrated.velocity, v)).toBeLessThan(1e-7);
      }
    });
  }

  for (const Solver of [DormandPrince54Propagator, RungeKutta89Propagator]) {
    it(`${Solver.name} stays within 1 mm of the circular Kepler reference after one day`, () => {
      const sample = data.kepler.find(([[a, e], dt]) => a === 7000 && e === 0 && dt === 86400);

      if (!sample) {
        throw new Error('Missing circular one-day reference');
      }
      const [[semimajorAxis, eccentricity, inclination, rightAscension, argPerigee, trueAnomaly], dt, p, v] = sample;
      const elements = new ClassicalElements({ epoch, semimajorAxis, eccentricity, inclination, rightAscension, argPerigee, trueAnomaly, mu });
      const solver = new Solver(elements.toJ2000(), new ForceModel().setGravity(mu), 1e-11);
      const actual = solver.propagate(epoch.roll(dt));

      expect(distance(actual.position, p)).toBeLessThan(1e-6);
      expect(distance(actual.velocity, v)).toBeLessThan(1e-9);
    });
  }

  for (const [[semimajorAxis, eccentricity, inclination, rightAscension, argPerigee, trueAnomaly], dt, p, v] of data.kepler) {
    if (dt !== -3600 && dt !== 86400) {
      continue;
    }
    it(`RK8/9 ninth-order advancement at default tolerance, a=${semimajorAxis} km, t=${dt} s`, () => {
      const elements = new ClassicalElements({ epoch, semimajorAxis, eccentricity, inclination, rightAscension, argPerigee, trueAnomaly, mu });
      const solver = new RungeKutta89Propagator(elements.toJ2000(), new ForceModel().setGravity(mu));
      const actual = solver.propagate(epoch.roll(dt));

      expect(distance(actual.position, p)).toBeLessThan(1e-6);
      expect(distance(actual.velocity, v)).toBeLessThan(1e-9);
    });
  }

  for (const [[lat, lon, alt], p, [range, az, el]] of data.station) {
    it(`WGS84 station and topocentric angles at ${lat}, ${lon}`, () => {
      const site = { lat, lon, alt };
      const target = { x: 6500 as Kilometers, y: -2200 as Kilometers, z: 3900 as Kilometers };
      const obs = ecef2rae(site, target);

      const state = Geodetic.fromDegrees(lat, lon, alt).toITRF(epoch);
      const expected = new ITRF(epoch, new Vector3D(...p) as Vector3D<Kilometers>, Vector3D.origin as Vector3D<KilometersPerSecond>);
      const recovered = expected.toGeodetic();

      expect(distance(state.position, p)).toBeLessThan(1e-6);
      expect(Math.abs(recovered.alt - alt)).toBeLessThan(1e-6);
      expect(distance(recovered.toITRF(epoch).position, p)).toBeLessThan(1e-6);
      expect(distance(lla2ecef(site), p)).toBeLessThan(1e-8);
      expect(Math.abs(obs.rng - range)).toBeLessThan(1e-8);
      expect(Math.abs(obs.az - az)).toBeLessThan(1e-8);
      expect(Math.abs(obs.el - el)).toBeLessThan(1e-8);
    });
  }

  for (const [date, gps, tt] of data.time) {
    it(`GPS elapsed seconds and TT minus UTC on ${date}`, () => {
      const utc = EpochUTC.fromDateTime(new Date(`${date}T00:00:00Z`));
      const actual = utc.toGPS();

      expect(Math.abs(actual.week * 604800 + actual.seconds - gps)).toBeLessThan(1e-6);
      expect(Math.abs(utc.toTT().posix - utc.posix - tt)).toBeLessThan(1e-6);
    });
  }
});
