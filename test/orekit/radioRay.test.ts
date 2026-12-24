import { describe, expect, it } from 'vitest';
import { traceRadioRay, traceRadioRayFromRae, type RadioProfile } from '../../src/observation';
import type { Kilometers, Radians } from '../../src/types/types';

const rad = (deg: number) => (deg * Math.PI / 180) as Radians;
const leo = { stationHeightKm: 3, targetHeightKm: 500, profile: 'exponential' as const };

describe('Finite radio rays', () => {
  // Independent radial quadrature in sqrt(height - tangent height).
  const bending: [RadioProfile, number][] = [
    ['global', 1991.270329], ['exponential', 1987.584881],
    ['low-latitude', 2423.725935], ['high-latitude-winter', 1913.821634],
  ];

  it.each(bending)('matches the sea-level horizon for %s', (profile, arcsec) => {
    const ray = traceRadioRay({ stationHeightKm: 0, targetHeightKm: 500, elevation: rad(0), profile });

    expect(ray.kind).toBe('upward');
    expect(ray.tangentHeightKm).toBeNull();
    expect(ray.bending! / rad(1) * 3600).toBeCloseTo(arcsec, 4);
  });

  // Forward solutions for a prescribed 1.5 km tangent. Recover the tangent by inversion.
  const turns: [RadioProfile, number, number][] = [
    ['global', -0.03303273775907143, -0.01954705029213056],
    ['low-latitude', -0.03827401993170744, -0.018337582273642836],
    ['high-latitude-winter', -0.03304294104965201, -0.01952912896787311],
  ];

  it.each(turns)('recovers a descending %s ray', (profile, elevation, apparent) => {
    const ray = traceRadioRay({ ...leo, elevation: elevation as Radians, profile });

    expect(ray.kind).toBe('turning');
    expect(ray.apparentElevation).toBeCloseTo(apparent, 9);
    expect(ray.tangentHeightKm).toBeCloseTo(1.5, 6);
  });

  it('resolves the finite target distance at fixed elevation', () => {
    const geo = traceRadioRay({ ...leo, stationHeightKm: 0, targetHeightKm: 35786, elevation: rad(0) });

    expect(geo.bending! / rad(1) * 3600).toBeCloseTo(2091.353376, 4);
  });

  it('distinguishes horizontal launch from geometric horizontal', () => {
    const trace = (deg: number) => traceRadioRay({ ...leo, elevation: rad(deg) });
    const boundary = -0.446478256604233;

    expect(trace(boundary - 1e-5).kind).toBe('turning');
    expect(trace(boundary + 1e-5).kind).toBe('upward');
    expect(trace(-0.1).apparentElevation).toBeCloseTo(rad(0.29387325222711), 10);
    expect(trace(-1).apparentElevation).toBeCloseTo(rad(-0.447310146189327), 10);
    expect(trace(-1).tangentHeightKm).toBeCloseTo(2.76182690849, 7);
  });

  it('includes grazing rays and rejects Earth crossings above the Orekit distant-source limit', () => {
    const blocked = traceRadioRay({ ...leo, elevation: rad(-2.7) });

    expect(blocked).toMatchObject({
      kind: 'blocked', visible: false, apparentElevation: null, tangentHeightKm: null, bending: null,
    });
    expect(blocked.minimumElevation).toBeCloseTo(rad(-2.66514211330443), 10);
    const graze = traceRadioRay({ ...leo, elevation: blocked.minimumElevation });

    expect(graze).toMatchObject({ visible: true, kind: 'turning', tangentHeightKm: 0 });
    expect(graze.apparentElevation).toBeCloseTo(rad(-1.54854597475917), 11);
    expect(traceRadioRay({ ...leo, targetHeightKm: 35786, elevation: rad(-2.7) }).visible).toBe(true);
  });

  it.each([0, 4, 8])('handles a station at %d km and exact zenith', (stationHeightKm) => {
    const ray = traceRadioRay({ stationHeightKm, targetHeightKm: 500, elevation: rad(90) });

    expect(ray).toMatchObject({ kind: 'upward', profile: 'global', bending: 0 });
    expect(ray.minimumElevation).toBeLessThan(0);
    expect(traceRadioRay({ stationHeightKm, targetHeightKm: 500, elevation: rad(0) }).bending).toBeGreaterThan(0);
  });

  it('uses geometric slant range without changing the observation', () => {
    const observation = Object.freeze({ rng: Math.sqrt(500 * (2 * 6370 + 500)) as Kilometers, elRad: rad(0) });
    const ray = traceRadioRayFromRae(0, observation);

    expect(ray.geometricElevation).toBe(0);
    expect(ray.bending! / rad(1) * 3600).toBeCloseTo(1991.270329, 4);
    expect(() => traceRadioRayFromRae(0, { ...observation, rng: 0 as Kilometers })).toThrow();
  });

  it('rejects invalid endpoints, elevations and profiles', () => {
    for (const change of [
      { stationHeightKm: -1 }, { stationHeightKm: 9 }, { targetHeightKm: 3 },
      { targetHeightKm: Infinity }, { elevation: rad(91) }, { elevation: rad(NaN) }, { profile: 'bad' as RadioProfile },
    ]) {
      expect(() => traceRadioRay({ ...leo, elevation: rad(0), ...change })).toThrow();
    }
  });
});
