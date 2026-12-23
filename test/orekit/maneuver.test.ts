import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  DormandPrince54Propagator, EpochUTC, ForceModel, J2000, KeplerPropagator, Kilometers, KilometersPerSecond,
  MetersPerSecond, RungeKutta4Propagator, RungeKutta89Propagator, Seconds, SecondsPerMeterPerSecond, Thrust, Vector3D,
} from '../../src/main';

type Triple = [number, number, number];
const { maneuver }: { maneuver: [[number, number], Triple, Triple][] } =
  JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const at = (seconds: number) => epoch.roll(seconds as Seconds);
const initial = new J2000(epoch, new Vector3D(...maneuver[0][1]) as Vector3D<Kilometers>,
  new Vector3D(...maneuver[0][2]) as Vector3D<KilometersPerSecond>);
const burn = (duration: number) => new Thrust(at(180 + duration / 2),
  -3 as MetersPerSecond, 4 as MetersPerSecond, 12 as MetersPerSecond, duration / 13 as SecondsPerMeterPerSecond);

describe('Maneuver interpolation against Orekit QSW burns', () => {
  it('retains a sparse output grid with accurate intermediate samples', () => {
    const path = new RungeKutta89Propagator(initial).ephemerisManeuver(epoch, at(840), [burn(60)], 600 as Seconds);

    expect(path.ephemeris.map((s) => s.epoch.difference(epoch))).toEqual([0, 180, 240, 840]);
    const [, p, v] = maneuver.find(([[d, t]]) => d === 60 && t === 270)!;
    const midway = path.interpolate(at(270))!;

    expect(midway.position.subtract(new Vector3D(...p) as Vector3D<Kilometers>).magnitude()).toBeLessThan(1e-6);
    expect(midway.velocity.subtract(new Vector3D(...v) as Vector3D<KilometersPerSecond>).magnitude()).toBeLessThan(1e-8);
  });

  it('anchors fractional subdivisions to the requested grid without a duplicate endpoint', () => {
    const path = new RungeKutta89Propagator(initial).ephemerisManeuver(epoch, at(700), [burn(260)], 130 as Seconds);

    expect(path.ephemeris.map((s) => s.epoch.difference(epoch))).toEqual([0, 130, 180, 310, 440, 570, 700]);
  });

  it('uses the last simultaneous impulse at the event and the initial arc just before it', () => {
    const first = burn(0);
    const path = new RungeKutta89Propagator(initial).ephemerisManeuver(epoch, at(180), [first, burn(0)]);
    const pre = path.getCachedState(at(179.75))!;
    const expected = first.apply(first.apply(pre));

    expect(path.interpolate(at(180))!.velocity.subtract(expected.velocity).magnitude()).toBeLessThan(1e-12);
    expect(path.interpolate(at(179.75))!.velocity.subtract(pre.velocity).magnitude()).toBeLessThan(0.003);
  });

  for (const create of [
    () => new RungeKutta89Propagator(initial),
    () => new DormandPrince54Propagator(initial, new ForceModel().setGravity(), 1e-12),
    () => new RungeKutta4Propagator(initial, new ForceModel().setGravity(), 1),
    () => new KeplerPropagator(initial.toClassicalElements()),
  ]) {
    const name = create().constructor.name;

    it.each(create() instanceof KeplerPropagator ? [0] : [0, 60])(`${name} handles a %i second burn`, (duration) => {
      const path = create().ephemerisManeuver(epoch, at(300), [burn(duration)]);
      const rows = maneuver.filter(([[d]]) => d === duration);

      expect(rows).toHaveLength(duration ? 7 : 8);
      for (const [[, t], p, v] of rows) {
        const actual = path.interpolate(at(t))!;

        expect(actual.position.subtract(new Vector3D(...p) as Vector3D<Kilometers>).magnitude()).toBeLessThan(1e-6);
        expect(actual.velocity.subtract(new Vector3D(...v) as Vector3D<KilometersPerSecond>).magnitude()).toBeLessThan(1e-8);
      }
      expect(path.interpolate(at(-1))).toBeNull();
      expect(path.getCachedState(at(301))).toBeNull();
      if (!duration) {
        const before = path.getCachedState(at(179.75))!;
        const after = path.getCachedState(at(180))!;

        expect(before.epoch.posix).toBe(after.epoch.posix);
        expect(after.velocity.subtract(before.velocity).magnitude()).toBeCloseTo(0.013, 10);
        expect(path.interpolate(at(180))).toBe(after);
      }
    });
  }
});
