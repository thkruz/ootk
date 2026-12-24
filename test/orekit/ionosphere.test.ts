import { describe, expect, it } from 'vitest';
import { klobucharDelay, KlobucharModel } from '../../src/observation/Ionosphere';
import { EpochUTC } from '../../src/time/EpochUTC';
import type { Radians, Seconds } from '../../src/types/types';

const start = EpochUTC.fromDateTime(new Date('2024-04-06T23:59:42Z')); // GPS Sunday 00:00:00
const model: KlobucharModel = {
  alpha: [10 * 2 ** -30, 2 * 2 ** -27, -(2 ** -24), 2 ** -24],
  beta: [42 * 2048, -4 * 16384, -65536, 65536],
  frequencyHz: 1575420000,
};
const rad = (degrees: number) => degrees * Math.PI / 180 as Radians;
const delay = (t: number, lat: number, lon: number, el: number, az: number, options = model) =>
  klobucharDelay(start.roll(t as Seconds), rad(lat), rad(lon), rad(el), rad(az), options);

describe('GPS Klobuchar ionosphere against Orekit 14 KlobucharIonoModel.pathDelay', () => {
  it.each([
    [0, 0, 90, 0, 1575420000, 4.388079366967285],
    [0, 0, 5, 0, 1227600000, 22.81869099257579],
    [0, 0, 5, 0, 1176450000, 24.8460605136553],
    [87, 179.5, 1, 45, 1575420000, 4.95842901357421],
    [-87, -179.5, 2, 245, 1575420000, 4.84964884726528],
  ])('matches latitude %i longitude %i elevation %i azimuth %i at %i Hz', (lat, lon, el, az, frequencyHz, meters) => {
    const config = { ...model, frequencyHz };

    expect(delay(50400, lat, lon, el, az, config).delayMeters).toBeCloseTo(meters, 10);
    expect(delay(50400 + 604800, lat, lon, el, az, config).delayMeters).toBeCloseTo(meters, 10);
  });

  it('uses GPS time at both sides of the day cutoff with a clamped period', () => {
    const config = { ...model, alpha: [10 * 2 ** -30, 0, 0, 0], beta: [0, 0, 0, 0] };
    const at = (phase: number) => delay(50400 + phase * 72000 / (2 * Math.PI), 0, 0, 5, 0, config);

    expect(at(1.569999).delayMeters).toBeCloseTo(4.712024842990006, 9);
    expect(at(1.570001).delayMeters).toBeCloseTo(4.537037115715541, 9);
    expect(at(1.570001).timeMetersPerSecond).toBe(0);
  });

  it('matches 60-digit numerical partials and reverses their sign for carrier phase', () => {
    const config = { ...model, frequencyHz: 1176450000 };
    const code = delay(86399.75, 87, 179.5, 1, 45, config);
    const phase = delay(86399.75, 87, 179.5, 1, 45, { ...config, mode: 'phase' });

    expect(code.delayMeters).toBeCloseTo(24.601991563719846, 9);
    expect(code.timeMetersPerSecond).toBeCloseTo(-0.000497246736, 12);
    expect(code.elevationMetersPerRadian).toBeCloseTo(-11.486927167, 8);
    expect(code.azimuthMetersPerRadian).toBeCloseTo(-5.844437885, 8);
    expect(Object.values(phase)).toEqual(Object.values(code).map((v) => -v));
  });

  it('rejects malformed broadcast coefficients, unsupported geometry and invalid frequencies', () => {
    expect(() => delay(0, 0, 0, -1, 0)).toThrow();
    expect(() => delay(0, 0, 0, 5, 0, { ...model, frequencyHz: 0 })).toThrow();
    expect(() => delay(0, 0, 0, 5, 0, { ...model, alpha: [0, 0, 0] })).toThrow();
    expect(() => delay(0, 0, 0, 5, 0, { ...model, beta: [0, 0, 0, NaN] })).toThrow();
  });
});
