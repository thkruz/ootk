import { describe, expect, it } from 'vitest';
import {
  countDoppler, Earth, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, oneWayObservation,
  Seconds, SignalOptions, twoWayRadarObservation, Vector3D,
} from '../../src/main';

const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const at = (t: number) => epoch.roll(t as Seconds);
const w = Earth.rotation.z;
const state = (t: EpochUTC, r: number[], v: number[]) => new J2000(t,
  ITRF.rotateToJ2000(new Vector3D(r[0], r[1], r[2]), epoch) as Vector3D<Kilometers>,
  ITRF.rotateToJ2000(new Vector3D(v[0], v[1], v[2]), epoch) as Vector3D<KilometersPerSecond>);
const station = (t: EpochUTC) => {
  const angle = w * t.difference(epoch);
  const x = 6378.137 * Math.cos(angle);
  const y = 6378.137 * Math.sin(angle);

  return state(t, [x, y, 0], [-w * y, w * x, 0]);
};
const target = (t: EpochUTC) => {
  const s = t.difference(epoch);

  return state(t, [8900 + 2.4 * s, 12000 - 1.1 * s, 18000 + 1.8 * s], [2.4, -1.1, 1.8]);
};
const weather = { pressurePa: 101325, temperatureK: 293.15, waterVaporPressurePa: 1200 };
const frequencyHz = 1575420000;
const ionosphere = {
  alpha: [10 * 2 ** -30, 2 * 2 ** -27, -(2 ** -24), 2 ** -24],
  beta: [42 * 2048, -4 * 16384, -65536, 65536],
  frequencyHz,
};

describe('Combined link corrections', () => {
  it.each([false, true])('separates group and phase for radar=%s', (radar) => {
    const observe = (dt: number, options?: SignalOptions) => {
      const site = station(at(dt));

      return radar ? twoWayRadarObservation(site, target, station, options) : oneWayObservation(site, target, options);
    };
    const flat = observe(0, { shapiro: false });
    const gravity = observe(0);
    const neutral = observe(0, { weather });
    const corrected = (dt: number) => observe(dt, { weather, ionosphere });
    const link = corrected(0);

    expect((gravity.range - flat.range) * 1000).toBeGreaterThan(0.01);
    expect((gravity.range - flat.range) * 1000).toBeLessThan(0.02);
    expect(neutral.range).toBeGreaterThan(gravity.range);
    expect(link.lightTime).toBeGreaterThan(neutral.lightTime);
    expect(link.carrierLightTime).toBeLessThan(neutral.lightTime);
    expect(link.rae.rng).toBe(link.range);
    expect(link.rae.rngRate).toBe(link.rangeRate);
    expect(() => countDoppler(neutral, corrected(1), frequencyHz)).toThrow(/carrier/u);

    // Fourth-order centered differences on the group and phase paths.
    const rates = (dt: number) => {
      const start = corrected(-dt);
      const end = corrected(dt);

      return [(end.range - start.range) / (2 * dt), countDoppler(start, end, frequencyHz).shiftHz];
    };
    const small = rates(0.125);
    const large = rates(0.25);

    expect((4 * small[0] - large[0]) / 3).toBeCloseTo(link.rangeRate, 8);
    expect((4 * small[1] - large[1]) / 3).toBeCloseTo(frequencyHz * (link.dopplerFactor - 1), 5);
  });

  it('retains the weather shorthand and rejects Earth-crossing links by default', () => {
    const site = station(epoch);

    expect(oneWayObservation(site, target, weather)).toEqual(oneWayObservation(site, target, { weather }));
    expect(() => oneWayObservation(site, (t) => state(t, [-20000, 0, 0], [0, 0, 0]))).toThrow(/clear of Earth/u);
  });
});
