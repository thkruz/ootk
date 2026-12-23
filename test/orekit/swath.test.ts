import { describe, expect, it } from 'vitest';
import { crossTrackEdges, lookHalfAngleForSwathWidth } from '../../src/sensor/SwathGeometry';

// Orekit 14 OneAxisEllipsoid.getCartesianIntersectionPoint, WGS84, 400 km altitude.
// Rays use the 185 km look angle or the local spherical horizon less the 0.2 degree margin.
// The chosen velocities put the right edge on the positive y side in both cases.
const equator = 6378.137;
const pole = equator * (1 - 1 / 298.257223563);

describe.each([
  {
    site: 'equator',
    radius: equator,
    position: { x: equator + 400, y: 0, z: 0 },
    velocity: { x: 0, y: 0, z: 1 },
    ordinary: [6377.464761665834, 92.600240170084, 0],
    limited: [6096.056063351048, 1875.8283672153832, 0],
  },
  {
    site: 'pole',
    radius: pole,
    position: { x: 0, y: 0, z: pole + 400 },
    velocity: { x: -1, y: 0, z: 0 },
    ordinary: [0, 92.28873250079741, 6356.086830114582],
    limited: [0, 1840.9360660346927, 6086.209160428131],
  },
])('Swath width at the $site', ({ radius, position, velocity, ordinary, limited }) => {
  const look = (width: number) => lookHalfAngleForSwathWidth(position.x, position.y, position.z, width);
  const tangentDistance = Math.sqrt(400 * (2 * radius + 400));
  const horizon = Math.atan2(radius, tangentDistance);
  const widthLimit = 2 * 6371.0088 * Math.atan2(tangentDistance, radius);

  it('saturates at tangency even for widths exceeding a full circumference', () => {
    expect(look(widthLimit - 1)).toBeLessThan(horizon);
    for (const width of [widthLimit, widthLimit + 1, 8000, 41000, Number.MAX_VALUE]) {
      expect(look(width)).toBeCloseTo(horizon, 13);
    }
    expect(look(Infinity)).toBeNaN();
    expect(look(NaN)).toBeNaN();
  });

  it('matches Orekit for ordinary and horizon-limited edge intersections', () => {
    for (const width of [185, 8000, 41000]) {
      const { left, right, clamped } = crossTrackEdges(position, velocity, look(width));
      const [x, y, z] = width === 185 ? ordinary : limited;

      expect(clamped).toBe(width !== 185);
      expect(Math.hypot(right.x - x, right.y - y, right.z - z)).toBeLessThan(1e-6);
      expect(Math.hypot(left.x - x, left.y + y, left.z - z)).toBeLessThan(1e-6);
    }
  });
});
