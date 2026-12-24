import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  ClassicalElements, ConjunctionAssessment, EpochUTC, J2000, KeplerPropagator,
  Kilometers, KilometersPerSecond, Radians, Seconds, Vector3D,
} from '../../src/main';

type Triple = [number, number, number];
const data: {
  encounter: [number[], Triple, Triple][];
  interpolation: [Seconds, Triple, Triple][];
} = JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));

const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00Z');

describe('Orekit 14 operational predictions', () => {
  for (const mode of ['branch-and-bound', 'coarse-to-fine'] as const) {
    it(`refines a near-central encounter with ${mode} at the default search tolerance`, () => {
      const startTime = epoch.roll(-317.625 as Seconds);
      const bodies = data.encounter.map(([, p, v]) => ({
        state: new J2000(startTime, new Vector3D(...p) as Vector3D<Kilometers>, new Vector3D(...v) as Vector3D<KilometersPerSecond>),
      }));
      const options = { startTime, endTime: epoch.roll(120 as Seconds), tcaSearchMode: mode };
      const assessment = new ConjunctionAssessment(bodies[0], bodies[1]);
      const event = assessment.assess(options);
      const [[a], [b]] = data.encounter;
      const expectedMeters = Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);

      expect(event.tca.posix).toBe(epoch.posix);
      expect(event.primaryState.epoch.posix).toBe(event.tca.posix);
      expect(event.secondaryState.epoch.posix).toBe(event.tca.posix);
      expect(Math.abs(event.missDistance * 1000 - expectedMeters)).toBeLessThan(1e-6);
    });
  }

  it('bounds Lagrange errors at both boundaries and between samples on a retrograde arc by default', () => {
    const prop = new KeplerPropagator(new ClassicalElements({
      epoch, semimajorAxis: 26560 as Kilometers, eccentricity: 0.65, inclination: 2.1 as Radians,
      argPerigee: 0.7 as Radians, rightAscension: 1.2 as Radians, trueAnomaly: -0.3 as Radians,
    }));
    const stop = epoch.roll(720 as Seconds);
    const samples = prop.ephemeris(epoch, stop);
    const curve = samples.toLagrange();

    expect(samples.ephemeris).toHaveLength(13);
    expect(curve.window()).toEqual(samples.window());
    expect(curve.interpolate(epoch.roll(-1 as Seconds))).toBeNull();
    expect(curve.interpolate(stop.roll(1 as Seconds))).toBeNull();
    expect(prop.state.epoch.posix).toBe(stop.posix);
    const unpadded = prop.ephemeris(epoch, stop, undefined, { paddingSamples: 0 }).toLagrange();
    const [, p] = data.interpolation[1];
    const reference = new Vector3D(...p) as Vector3D<Kilometers>;
    const firstMidpoint = epoch.roll(30 as Seconds);

    expect(curve.interpolate(firstMidpoint)!.position.distance(reference))
      .toBeLessThan(unpadded.interpolate(firstMidpoint)!.position.distance(reference));

    expect(data.interpolation).toHaveLength(25);
    for (const [dt, p, v] of data.interpolation) {
      const state = curve.interpolate(epoch.roll(dt))!;

      expect(state.position.distance(new Vector3D(...p) as Vector3D<Kilometers>)).toBeLessThan(3e-9);
      expect(state.velocity.distance(new Vector3D(...v) as Vector3D<KilometersPerSecond>)).toBeLessThan(2e-10);
    }
  });
});
