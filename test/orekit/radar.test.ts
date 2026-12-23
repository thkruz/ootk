import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond, oneWayObservation,
  RungeKutta89Propagator, Seconds, twoWayRadarObservation, Vector3D,
} from '../../src/main';

type Triple = [number, number, number];
const { radar }: { radar: [[number, number, number, number], Triple, Triple][] } =
  JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const state = (t: EpochUTC, p: Triple, v: Triple) => new J2000(t,
  new Vector3D(...p) as Vector3D<Kilometers>, new Vector3D(...v) as Vector3D<KilometersPerSecond>);
const c = 299792.458;
const omega = 7.292115e-5;
const station = (t: EpochUTC) => {
  const angle = omega * t.difference(epoch);
  const x = 6378.137 * Math.cos(angle);
  const y = 6378.137 * Math.sin(angle);

  return state(t, [x, y, 0], [-omega * y, omega * x, 0]);
};

// Orekit fixtures and analytic controls here use flat-space light time.
const flat = { shapiro: false };

describe('Two-way radar reception', () => {
  it('matches both Orekit delays and the derivative of half the path length', () => {
    expect(radar).toHaveLength(6);
    for (const [[up, down, rate, projected], p, v] of radar) {
      const model = () => new RungeKutta89Propagator(state(epoch, p, v), new ForceModel().setGravity(398600.4418));
      const source = model();
      const receiver = station(epoch);
      const echo = twoWayRadarObservation(receiver, (t) => source.propagate(t), station, flat);
      const control = model();
      const ray = oneWayObservation(receiver, (t) => control.propagate(t), flat);

      expect(Math.abs(echo.uplinkLightTime - up)).toBeLessThan(5e-15);
      expect(Math.abs(echo.downlinkLightTime - down)).toBeLessThan(5e-15);
      expect(echo.range).toBeCloseTo((up + down) * c / 2, 8);
      expect(Math.abs(echo.rangeRate * 1000 - rate)).toBeLessThan(4e-7);
      // TwoLeggedRangeRateModel sums projected velocities without delay derivatives.
      expect(Math.abs(echo.rangeRate * 1000 - rate)).toBeLessThan(Math.abs(projected / 2 - rate));
      expect(echo.dopplerFactor).toBeCloseTo(1 - 2 * rate / (1000 * c), 13);
      expect(echo.bounceEpoch.posix).toBe(ray.emissionEpoch.posix);
      expect(echo.transmissionEpoch.posix).toBe(epoch.roll(-echo.lightTime as Seconds).posix);
      expect(echo.receptionEpoch).toBe(epoch);
      expect(echo.rae.rng).toBe(echo.range);
      expect(echo.rae.rngRate).toBe(echo.rangeRate);
      expect(echo.rae.azRad).toBe(ray.rae.azRad);
      expect(echo.rae.elRad).toBe(ray.rae.elRad);
      expect(echo.rae.azRateRad).toBe(ray.rae.azRateRad);
    }
  });

  it.each([-9.5, 0, 9.5])('matches the analytic radial echo at %i km/s', (speed) => {
    const fixed = (t: EpochUTC) => state(t, [6378, 0, 0], [0, 0, 0]);
    const target = (t: EpochUTC) => state(t, [37000 + speed * t.difference(epoch), 0, 0], [speed, 0, 0]);
    const echo = twoWayRadarObservation(fixed(epoch), target, fixed, flat);

    expect(echo.range).toBeCloseTo((37000 - 6378) / (1 + speed / c), 9);
    expect(echo.rangeRate).toBeCloseTo(speed / (1 + speed / c), 11);
    expect(echo.dopplerFactor).toBeCloseTo((c - speed) / (c + speed), 14);
    expect(echo.lightTime).toBeCloseTo(2 * (37000 - 6378) / (c + speed), 14);
  });

  it('requires station coverage back to transmission', () => {
    const target = (t: EpochUTC) => state(t, [37000, 0, 0], [0, 0, 0]);

    expect(() => twoWayRadarObservation(station(epoch), target,
      (t) => (epoch.difference(t) > 0.15 ? null : station(t)))).toThrow(/requested epoch/u);
  });
});
