import { describe, expect, it } from 'vitest';
import { ClassicalElements, EpochUTC, Kilometers, Radians, Seconds } from '../../src/main';

describe('Elliptic propagation near apsides', () => {
  // Orekit 14 KeplerianOrbit.shiftedBy and a 60-digit bisection of Kepler's equation.
  it.each([1, -1])('retains the side of apoapsis over a signed six-hour coast (%i)', (sign) => {
    const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
    const elements = new ClassicalElements({
      epoch,
      semimajorAxis: 26600 as Kilometers,
      eccentricity: 0.74,
      inclination: 0 as Radians,
      rightAscension: 0 as Radians,
      argPerigee: 0 as Radians,
      trueAnomaly: (Math.PI - sign * 1e-8) as Radians,
      mu: 398600.4418,
    });
    const coast = elements.propagate(epoch.roll((sign * 21600) as Seconds)).toJ2000();
    const start = elements.propagate(epoch).toJ2000();

    expect(Math.hypot(coast.position.x - 6915.3546367613, coast.position.y - sign * 124.6282772529)).toBeLessThan(1e-7);
    expect(start.position.distance(elements.toJ2000().position)).toBeLessThan(1e-7);
  });
});
