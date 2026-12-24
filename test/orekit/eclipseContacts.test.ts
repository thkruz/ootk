import { afterEach, describe, expect, it, vi } from 'vitest';
import { EpochUTC, Kilometers, Seconds, Sun, Vector3D } from '../../src/main';

const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const epoch = EpochUTC.fromDateTime(new Date('2024-07-05T12:00:00Z'));

describe('Earth umbra contacts', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  // Orekit 14 EclipseDetector.withUmbra(), WGS84 in EME2000, solar radius 695500 km.
  // A grazing GEO pass at 42164 km. Freeze DE440 at each contact to exclude the
  // apparent/instantaneous Sun offset. Linear motion over 50 ms costs < 1 mm.
  it.each([
    {
      event: 'ingress', seconds: 42725.17682579, entering: true,
      sun: km(-37025283.5402323, 135354024.746925, 58674789.5442256),
      position: km(4170.52433034, -38291.17207065, -17152.13585143),
      velocity: [0.31141425, -1.22214749, 2.80409512],
    },
    {
      event: 'egress', seconds: 43451.42040065, entering: false,
      sun: km(-37045923.3140432, 135349264.757148, 58672726.2564439),
      position: km(4390.73418367, -39124.65009179, -15092.5844216),
      velocity: [0.29487926, -1.07262865, 2.86637171],
    },
  ])('brackets $event to 50 ms with the matched geometric Sun', ({ seconds, entering, sun, position, velocity }) => {
    vi.spyOn(Sun, 'eciApparent').mockReturnValue(sun);
    for (const dt of [-0.05, 0.05]) {
      const [vx, vy, vz] = velocity;
      const sat = position.add(km(dt * vx, dt * vy, dt * vz));
      const dark = Sun.shadow(epoch.roll((seconds + dt) as Seconds), sat);

      expect(dark).toBe(dt > 0 ? entering : !entering);
      expect(dark).toBe(Sun.lightingRatio(sat, sun) === 0);
    }
  });

  it.each([147100000, 152100000])('matches the external tangent at Sun distance %i km', (distance) => {
    const sun = km(distance, 0, 0);
    const sine = (695500 - 6378.137) / distance;
    const radius = (6378.137 - 42000 * sine) / Math.sqrt(1 - sine ** 2);

    vi.spyOn(Sun, 'eciApparent').mockReturnValue(sun);
    expect(Sun.shadow(epoch, km(-42000, radius - 0.001, 0))).toBe(true);
    expect(Sun.shadow(epoch, km(-42000, radius + 0.001, 0))).toBe(false);
    const tip = 6378.137 / sine;

    expect(Sun.shadow(epoch, km(-tip + 1, 0, 0))).toBe(true);
    expect(Sun.shadow(epoch, km(-tip - 1, 0, 0))).toBe(false);
  });
});
