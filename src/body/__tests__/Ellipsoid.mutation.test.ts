import {
  ellipsoidRadiusAlong, geodeticSurfaceNormal, liftToEllipsoid, rayEllipsoidIntersection, scaleToGeodeticSurface, segmentIntersectsEllipsoid,
} from '../Ellipsoid';

const A = 6378.137;
const B = 6356.752314245;
const E2 = 1 - (B * B) / (A * A);
const DEG = Math.PI / 180;

/** Surface point and unit normal at geodetic latitude (degrees), longitude 0. */
const surface = (latDeg: number): { p: { x: number; y: number; z: number }; n: { x: number; y: number; z: number } } => {
  const phi = latDeg * DEG;
  const nn = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);

  return {
    p: { x: nn * Math.cos(phi), y: 0, z: nn * (1 - E2) * Math.sin(phi) },
    n: { x: Math.cos(phi), y: 0, z: Math.sin(phi) },
  };
};

describe('geodeticSurfaceNormal', () => {
  it('equator, pole and 45 degree points', () => {
    const eq = geodeticSurfaceNormal({ x: A, y: 0, z: 0 });
    const pole = geodeticSurfaceNormal({ x: 0, y: 0, z: B });
    const s = surface(45);
    const mid = geodeticSurfaceNormal(s.p);

    expect([eq.x, eq.y, eq.z]).toEqual([1, 0, 0]);
    expect([pole.x, pole.y, pole.z]).toEqual([0, 0, 1]);
    expect(mid.x).toBeCloseTo(s.n.x, 12);
    expect(mid.y).toBe(0);
    expect(mid.z).toBeCloseTo(s.n.z, 12);
    // the 45 degree geodetic normal is tilted (geocentric latitude is smaller)
    expect(Math.atan2(s.p.z, s.p.x) / DEG).toBeLessThan(45);
  });

  it('y component is scaled like x, and the result is a unit vector', () => {
    const n = geodeticSurfaceNormal({ x: 0, y: 3000, z: 3000 });

    expect(Math.hypot(n.x, n.y, n.z)).toBeCloseTo(1, 14);
    expect(n.y / n.z).toBeCloseTo((3000 / (A * A)) / (3000 / (B * B)), 12);
  });

  it('the zero vector maps to the zero vector, and an output object is filled and returned', () => {
    const out = { x: 9, y: 9, z: 9 };
    const r = geodeticSurfaceNormal({ x: 0, y: 0, z: 0 }, out);

    expect(r).toBe(out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('scaleToGeodeticSurface', () => {
  it('returns the surface point under a point above the ellipsoid, at several latitudes', () => {
    for (const lat of [0, 10, 45, 80, 90]) {
      const s = surface(lat);
      const h = 500;
      const above = { x: s.p.x + s.n.x * h, y: 0, z: s.p.z + s.n.z * h };
      const r = scaleToGeodeticSurface(above)!;

      expect(r.x).toBeCloseTo(s.p.x, 6);
      expect(r.y).toBeCloseTo(0, 9);
      expect(r.z).toBeCloseTo(s.p.z, 6);
    }
  });

  it('also finds the surface point for a point below the surface (not too deep)', () => {
    const s = surface(30);
    const below = { x: s.p.x - s.n.x * 800, y: 0, z: s.p.z - s.n.z * 800 };
    const r = scaleToGeodeticSurface(below)!;

    expect(r.x).toBeCloseTo(s.p.x, 6);
    expect(r.z).toBeCloseTo(s.p.z, 6);
  });

  it('keeps the longitude: a point at 60 degrees east maps to the same meridian', () => {
    const r = scaleToGeodeticSurface({ x: 3000, y: 3000 * Math.sqrt(3), z: 4000 })!;

    expect(Math.atan2(r.y, r.x)).toBeCloseTo(60 * DEG, 12);
    // lies on the ellipsoid
    expect((r.x * r.x + r.y * r.y) / (A * A) + (r.z * r.z) / (B * B)).toBeCloseTo(1, 10);
  });

  it('points close to the centre are scaled radially', () => {
    const r = scaleToGeodeticSurface({ x: 100, y: 0, z: 0 })!;

    expect(r.x).toBeCloseTo(A, 9);
    const rz = scaleToGeodeticSurface({ x: 0, y: 0, z: 100 })!;

    expect(rz.z).toBeCloseTo(B, 9);
    // the boundary: 0.1 of the squared norm is at 0.316 of the radius
    const edge = scaleToGeodeticSurface({ x: A * 0.3, y: 0, z: 0 })!;

    expect(edge.x).toBeCloseTo(A, 9);
    const justOutside = scaleToGeodeticSurface({ x: A * 0.33, y: 0, z: 0 })!;

    expect(justOutside.x).toBeCloseTo(A, 6);
  });

  it('the exact centre has no surface point; an output object is used when given', () => {
    expect(scaleToGeodeticSurface({ x: 0, y: 0, z: 0 })).toBeNull();
    const out = { x: 0, y: 0, z: 0 };

    expect(scaleToGeodeticSurface({ x: 7000, y: 0, z: 0 }, out)).toBe(out);
    expect(out.x).toBeCloseTo(A, 8);
  });
});

describe('liftToEllipsoid', () => {
  it('adds the lift along the geodetic normal', () => {
    const s = surface(45);
    const r = liftToEllipsoid({ x: s.p.x + s.n.x * 900, y: 0, z: s.p.z + s.n.z * 900 }, 250);

    expect(r.x).toBeCloseTo(s.p.x + s.n.x * 250, 5);
    expect(r.z).toBeCloseTo(s.p.z + s.n.z * 250, 5);
    const eq = liftToEllipsoid({ x: 9000, y: 0, z: 0 }, 100);

    expect(eq.x).toBeCloseTo(A + 100, 6);
  });

  it('negative lift goes below the surface; the centre is returned unchanged', () => {
    expect(liftToEllipsoid({ x: 9000, y: 0, z: 0 }, -100).x).toBeCloseTo(A - 100, 6);
    const out = { x: 5, y: 5, z: 5 };
    const r = liftToEllipsoid({ x: 0, y: 0, z: 0 }, 100, out);

    expect(r).toBe(out);
    expect(out).toEqual({ x: 0, y: 0, z: 0 });
  });
});

describe('ellipsoidRadiusAlong', () => {
  it('is a at the equator, b at the pole and follows the ellipse in between', () => {
    expect(ellipsoidRadiusAlong({ x: 1, y: 0, z: 0 })).toBeCloseTo(A, 9);
    expect(ellipsoidRadiusAlong({ x: 0, y: 1, z: 0 })).toBeCloseTo(A, 9);
    expect(ellipsoidRadiusAlong({ x: 0, y: 0, z: 1 })).toBeCloseTo(B, 9);
    const c = Math.SQRT1_2;
    const expected = 1 / Math.sqrt(0.5 / (A * A) + 0.5 / (B * B));

    expect(ellipsoidRadiusAlong({ x: c, y: 0, z: c })).toBeCloseTo(expected, 9);
    expect(ellipsoidRadiusAlong({ x: 0, y: c, z: c })).toBeCloseTo(expected, 9);
  });
});

describe('rayEllipsoidIntersection', () => {
  it('enters and leaves at a from the equatorial approach', () => {
    const r = rayEllipsoidIntersection({ x: 10000, y: 0, z: 0 }, { x: -1, y: 0, z: 0 })!;

    expect(r.near).toBeCloseTo(10000 - A, 9);
    expect(r.far).toBeCloseTo(10000 + A, 9);
  });

  it('polar approach touches at b, and a y approach at a', () => {
    const p = rayEllipsoidIntersection({ x: 0, y: 0, z: 10000 }, { x: 0, y: 0, z: -1 })!;

    expect(p.near).toBeCloseTo(10000 - B, 9);
    expect(p.far).toBeCloseTo(10000 + B, 9);
    const y = rayEllipsoidIntersection({ x: 0, y: -9000, z: 0 }, { x: 0, y: 1, z: 0 })!;

    expect(y.near).toBeCloseTo(9000 - A, 9);
  });

  it('a ray that misses is null, a tangent ray touches in one point, a zero direction is null', () => {
    expect(rayEllipsoidIntersection({ x: 10000, y: 7000, z: 0 }, { x: -1, y: 0, z: 0 })).toBeNull();
    const t = rayEllipsoidIntersection({ x: 10000, y: A, z: 0 }, { x: -1, y: 0, z: 0 })!;

    expect(t.near).toBeCloseTo(t.far, 6);
    expect(t.near).toBeCloseTo(10000, 4);
    expect(rayEllipsoidIntersection({ x: 10000, y: 0, z: 0 }, { x: 0, y: 0, z: 0 })).toBeNull();
  });

  it('oblique ray in the xz plane uses the polar flattening', () => {
    const d = { x: -Math.SQRT1_2, y: 0, z: -Math.SQRT1_2 };
    const o = { x: 20000 * Math.SQRT1_2, y: 0, z: 20000 * Math.SQRT1_2 };
    const r = rayEllipsoidIntersection(o, d)!;
    const hit = { x: o.x + d.x * r.near, z: o.z + d.z * r.near };

    expect((hit.x * hit.x) / (A * A) + (hit.z * hit.z) / (B * B)).toBeCloseTo(1, 10);
  });
});

describe('segmentIntersectsEllipsoid', () => {
  it('through the body, grazing outside, and entirely short of it', () => {
    expect(segmentIntersectsEllipsoid({ x: 10000, y: 0, z: 0 }, { x: -10000, y: 0, z: 0 })).toBe(true);
    expect(segmentIntersectsEllipsoid({ x: 10000, y: 7000, z: 0 }, { x: -10000, y: 7000, z: 0 })).toBe(false);
    // stops before reaching the surface
    expect(segmentIntersectsEllipsoid({ x: 10000, y: 0, z: 0 }, { x: 7000, y: 0, z: 0 })).toBe(false);
    // ends past the surface
    expect(segmentIntersectsEllipsoid({ x: 10000, y: 0, z: 0 }, { x: 6000, y: 0, z: 0 })).toBe(true);
    // starts inside
    expect(segmentIntersectsEllipsoid({ x: 1000, y: 0, z: 0 }, { x: 20000, y: 0, z: 0 })).toBe(true);
    // beyond the far end, intersection behind p1
    expect(segmentIntersectsEllipsoid({ x: 10000, y: 0, z: 0 }, { x: 20000, y: 0, z: 0 })).toBe(false);
  });

  it('uses the polar radius for the z axis', () => {
    expect(segmentIntersectsEllipsoid({ x: 0, y: 0, z: 10000 }, { x: 0, y: 0, z: B - 1 })).toBe(true);
    expect(segmentIntersectsEllipsoid({ x: 0, y: 0, z: 10000 }, { x: 0, y: 0, z: B + 1 })).toBe(false);
    // point at z between b and a is inside the sphere of radius a but outside the ellipsoid
    expect(segmentIntersectsEllipsoid({ x: 0, y: 1, z: 6370 }, { x: 0, y: 2, z: 6371 })).toBe(false);
    expect(segmentIntersectsEllipsoid({ x: 0, y: 1, z: 6350 }, { x: 0, y: 2, z: 6351 })).toBe(true);
  });

  it('a zero-length segment is inside or outside by position', () => {
    expect(segmentIntersectsEllipsoid({ x: 100, y: 0, z: 0 }, { x: 100, y: 0, z: 0 })).toBe(true);
    expect(segmentIntersectsEllipsoid({ x: 7000, y: 0, z: 0 }, { x: 7000, y: 0, z: 0 })).toBe(false);
    expect(segmentIntersectsEllipsoid({ x: A, y: 0, z: 0 }, { x: A, y: 0, z: 0 })).toBe(true);
  });
});

describe('Ellipsoid with y components', () => {
  it('lift along y moves the point along y', () => {
    const r = liftToEllipsoid({ x: 0, y: 9000, z: 0 }, 100);

    expect(r.x).toBeCloseTo(0, 9);
    expect(r.y).toBeCloseTo(A + 100, 6);
    expect(liftToEllipsoid({ x: 0, y: -9000, z: 0 }, 100).y).toBeCloseTo(-(A + 100), 6);
  });

  it('points near the centre on the y axis scale to the equatorial radius', () => {
    const r = scaleToGeodeticSurface({ x: 0, y: 100, z: 0 })!;

    expect(r.y).toBeCloseTo(A, 9);
    expect(r.x).toBe(0);
  });

  it('oblique lift with a y component follows the normal in three dimensions', () => {
    const phi = 30 * DEG;
    const lam = 50 * DEG;
    const nn = A / Math.sqrt(1 - E2 * Math.sin(phi) ** 2);
    const base = { x: nn * Math.cos(phi) * Math.cos(lam), y: nn * Math.cos(phi) * Math.sin(lam), z: nn * (1 - E2) * Math.sin(phi) };
    const n = { x: Math.cos(phi) * Math.cos(lam), y: Math.cos(phi) * Math.sin(lam), z: Math.sin(phi) };
    const r = liftToEllipsoid({ x: base.x + n.x * 600, y: base.y + n.y * 600, z: base.z + n.z * 600 }, 321);

    expect(r.x).toBeCloseTo(base.x + n.x * 321, 5);
    expect(r.y).toBeCloseTo(base.y + n.y * 321, 5);
    expect(r.z).toBeCloseTo(base.z + n.z * 321, 5);
  });

  it('segments that move along y hit or miss correctly', () => {
    expect(segmentIntersectsEllipsoid({ x: 5000, y: 10000, z: 0 }, { x: 5000, y: -10000, z: 0 })).toBe(true);
    expect(segmentIntersectsEllipsoid({ x: 7000, y: 10000, z: 0 }, { x: 7000, y: -10000, z: 0 })).toBe(false);
    expect(segmentIntersectsEllipsoid({ x: 0, y: 12000, z: 100 }, { x: 0, y: 3000, z: 100 })).toBe(true);
    expect(segmentIntersectsEllipsoid({ x: 0, y: 12000, z: 100 }, { x: 0, y: 8000, z: 100 })).toBe(false);
    expect(segmentIntersectsEllipsoid({ x: 3000, y: 9000, z: 0 }, { x: 4000, y: -2000, z: 0 })).toBe(true);
    expect(segmentIntersectsEllipsoid({ x: 3000, y: 9000, z: 0 }, { x: 4000, y: 7000, z: 0 })).toBe(false);
  });

  it('a diagonal segment through the xy plane that passes just outside misses', () => {
    // line x + y = 9300 has distance 9300/sqrt2 = 6576 > A from the origin: misses; x + y = 8900 -> 6293 < A: hits
    expect(segmentIntersectsEllipsoid({ x: 9300, y: 0, z: 0 }, { x: 0, y: 9300, z: 0 })).toBe(false);
    expect(segmentIntersectsEllipsoid({ x: 8900, y: 0, z: 0 }, { x: 0, y: 8900, z: 0 })).toBe(true);
  });
});
