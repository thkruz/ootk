/**
 * Mutation-campaign tests (ootk-2026-12-14-a, worker w8) for SwathGeometry.
 * References are independent: ECEF built from geodetic coordinates with the textbook
 * prime-vertical formula, ground points checked against the ellipsoid equation, triangle
 * geometry built from explicit vectors, and hand-traced run splits.
 */

import {
  crossTrackEdges,
  crossTrackEdgesInto,
  fovFromSwathWidth,
  geodeticLatitudeRad,
  horizonHalfAngleRad,
  localRadiusKm,
  lookHalfAngleForSwathWidth,
  rayEllipsoidHit,
  splitRuns,
  subpointLit,
  swathFrame,
  swathWidthFromFov,
  SWATH_HORIZON_MARGIN_RAD,
  SWATH_MEAN_EARTH_RADIUS_KM,
  WGS84_A_KM,
  WGS84_B_KM,
  WGS84_E2,
} from '../../main';

const D2R = Math.PI / 180;

/** ECEF position of a geodetic point (km, radians). */
function geodeticToEcef(latDeg: number, lonDeg: number, hKm: number) {
  const lat = latDeg * D2R;
  const lon = lonDeg * D2R;
  const n = WGS84_A_KM / Math.sqrt(1 - WGS84_E2 * Math.sin(lat) ** 2);

  return {
    x: (n + hKm) * Math.cos(lat) * Math.cos(lon),
    y: (n + hKm) * Math.cos(lat) * Math.sin(lon),
    z: (n * (1 - WGS84_E2) + hKm) * Math.sin(lat),
  };
}

const dot = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => a.x * b.x + a.y * b.y + a.z * b.z;
const norm = (a: { x: number; y: number; z: number }) => Math.sqrt(dot(a, a));
const sub = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) => ({ x: a.x - b.x, y: a.y - b.y, z: a.z - b.z });
const ellipsoidResidual = (p: { x: number; y: number; z: number }) =>
  (p.x * p.x + p.y * p.y) / (WGS84_A_KM * WGS84_A_KM) + (p.z * p.z) / (WGS84_B_KM * WGS84_B_KM) - 1;

describe('SwathGeometry constants', () => {
  it('margin is 0.2 degrees and the mean radius is the IUGG value', () => {
    expect(SWATH_HORIZON_MARGIN_RAD).toBeCloseTo(0.2 * D2R, 15);
    expect(SWATH_MEAN_EARTH_RADIUS_KM).toBe(6371.0088);
  });
});

describe('geodeticLatitudeRad', () => {
  it('recovers geodetic latitude from ECEF for many latitudes, longitudes and heights', () => {
    for (const lat of [0, 10, 30, 45, 60, 85, -20, -75]) {
      for (const lon of [0, 33, 90, 170, -120]) {
        for (const h of [0, 400, 36000]) {
          const r = geodeticToEcef(lat, lon, h);

          expect(geodeticLatitudeRad(r.x, r.y, r.z)).toBeCloseTo(lat * D2R, 12);
        }
      }
    }
  });

  it('uses both x and y for the equatorial distance', () => {
    const r = geodeticToEcef(50, 45, 500);

    expect(geodeticLatitudeRad(r.x, r.y, r.z)).toBeCloseTo(50 * D2R, 12);
    expect(geodeticLatitudeRad(r.x, -r.y, r.z)).toBeCloseTo(50 * D2R, 12);
  });

  it('returns the pole latitude on the axis, signed by z', () => {
    expect(geodeticLatitudeRad(0, 0, 7000)).toBe(Math.PI / 2);
    expect(geodeticLatitudeRad(0, 0, -7000)).toBe(-Math.PI / 2);
    expect(geodeticLatitudeRad(0, 0, 0)).toBe(Math.PI / 2);
    expect(geodeticLatitudeRad(1e-10, 0, -7000)).toBe(-Math.PI / 2);
  });
});

describe('localRadiusKm', () => {
  it('equals the equatorial radius at the equator and the polar radius at the poles', () => {
    expect(localRadiusKm(0)).toBeCloseTo(WGS84_A_KM, 9);
    expect(localRadiusKm(Math.PI / 2)).toBeCloseTo(WGS84_B_KM, 9);
    expect(localRadiusKm(-Math.PI / 2)).toBeCloseTo(WGS84_B_KM, 9);
  });

  it('matches the distance from the geocenter to the surface point at the same geodetic latitude', () => {
    for (const lat of [15, 30, 45, 60, 80]) {
      expect(localRadiusKm(lat * D2R)).toBeCloseTo(norm(geodeticToEcef(lat, 20, 0)), 9);
    }
  });
});

describe('horizonHalfAngleRad', () => {
  it('is asin(local radius / distance)', () => {
    const r = geodeticToEcef(0, 10, 700);

    expect(horizonHalfAngleRad(r)).toBeCloseTo(Math.asin(WGS84_A_KM / norm(r)), 12);
    const mid = geodeticToEcef(45, 100, 1200);

    expect(horizonHalfAngleRad(mid)).toBeCloseTo(Math.asin(norm(geodeticToEcef(45, 100, 0)) / norm(mid)), 12);
  });

  it('saturates at 90 degrees when the point is not above the surface', () => {
    expect(horizonHalfAngleRad({ x: 3000, y: 0, z: 0 })).toBeCloseTo(Math.PI / 2, 14);
  });
});

describe('swathFrame', () => {
  it('eastbound at the equator: up +x, along +y, right is south, nadir is -x', () => {
    const f = swathFrame({ x: WGS84_A_KM + 700, y: 0, z: 0 }, { x: 0, y: 7.5, z: 0 });

    expect(f.up).toEqual({ x: 1, y: 0, z: 0 });
    expect(f.nadir.x).toBe(-1);
    expect(f.nadir.y === 0).toBe(true);
    expect(f.along.y).toBeCloseTo(1, 14);
    expect(f.right.z).toBeCloseTo(-1, 14);
    expect(f.right.x).toBeCloseTo(0, 14);
  });

  it('builds an orthonormal right-handed frame with up along the geodetic normal at a general point', () => {
    const r = geodeticToEcef(40, 70, 700);
    const v = { x: -3.1, y: 2.2, z: 5.0 };
    const f = swathFrame(r, v);
    const lat = 40 * D2R;
    const lon = 70 * D2R;

    expect(f.up.x).toBeCloseTo(Math.cos(lat) * Math.cos(lon), 12);
    expect(f.up.y).toBeCloseTo(Math.cos(lat) * Math.sin(lon), 12);
    expect(f.up.z).toBeCloseTo(Math.sin(lat), 12);
    expect(f.nadir).toEqual({ x: -f.up.x, y: -f.up.y, z: -f.up.z });
    expect(norm(f.along)).toBeCloseTo(1, 12);
    expect(norm(f.right)).toBeCloseTo(1, 12);
    expect(dot(f.along, f.up)).toBeCloseTo(0, 12);
    expect(dot(f.right, f.up)).toBeCloseTo(0, 12);
    expect(dot(f.right, f.along)).toBeCloseTo(0, 12);

    // along = unit horizontal projection of v
    const vUp = dot(v, f.up);
    const horiz = { x: v.x - vUp * f.up.x, y: v.y - vUp * f.up.y, z: v.z - vUp * f.up.z };
    const hn = norm(horiz);

    expect(f.along.x).toBeCloseTo(horiz.x / hn, 12);
    expect(f.along.y).toBeCloseTo(horiz.y / hn, 12);
    expect(f.along.z).toBeCloseTo(horiz.z / hn, 12);

    // right = along x up
    expect(f.right.x).toBeCloseTo(f.along.y * f.up.z - f.along.z * f.up.y, 12);
    expect(f.right.y).toBeCloseTo(f.along.z * f.up.x - f.along.x * f.up.z, 12);
    expect(f.right.z).toBeCloseTo(f.along.x * f.up.y - f.along.y * f.up.x, 12);
  });

  it('throws for a purely vertical velocity and accepts a tiny horizontal component', () => {
    const r = { x: WGS84_A_KM + 700, y: 0, z: 0 };

    expect(() => swathFrame(r, { x: 7, y: 0, z: 0 })).toThrow('swathFrame: velocity has no horizontal component');
    expect(() => swathFrame(r, { x: 0, y: 0, z: 0 })).toThrow('swathFrame: velocity has no horizontal component');
    expect(() => swathFrame(r, { x: 7, y: 1e-13, z: 0 })).toThrow('swathFrame');
    expect(() => swathFrame(r, { x: 7, y: 1e-10, z: 0 })).not.toThrow();
  });
});

describe('fovFromSwathWidth and swathWidthFromFov', () => {
  const R = SWATH_MEAN_EARTH_RADIUS_KM;

  it('full FOV equals twice the nadir angle of the ground edge, built from explicit vectors', () => {
    for (const [w, h] of [[100, 500], [800, 700], [2000, 35786]]) {
      const lam = w / (2 * R);
      const sat = { x: 0, y: 0, z: R + h };
      const ground = { x: R * Math.sin(lam), y: 0, z: R * Math.cos(lam) };
      const toGround = sub(ground, sat);
      const eta = Math.acos(dot(toGround, { x: 0, y: 0, z: -1 }) / norm(toGround));

      expect(fovFromSwathWidth(w, h)).toBeCloseTo(2 * eta, 10);
    }
  });

  it('zero width gives zero FOV; invalid inputs give NaN', () => {
    expect(fovFromSwathWidth(0, 500)).toBe(0);
    expect(fovFromSwathWidth(-1, 500)).toBeNaN();
    expect(fovFromSwathWidth(100, 0)).toBeNaN();
    expect(fovFromSwathWidth(100, -5)).toBeNaN();
    // beyond the horizon at 500 km (half-width limit R*acos(R/(R+h)) ~ 2.5e3 km): NaN
    expect(fovFromSwathWidth(6000, 500)).toBeNaN();
  });

  it('swath width from FOV equals twice the central angle where the edge ray meets the sphere', () => {
    for (const [fov, h] of [[0.2, 500], [0.5, 800], [0.25, 36000]]) {
      const half = fov / 2;
      // ray from (0,0,R+h) at angle `half` from nadir, near intersection with sphere radius R
      const d = { x: Math.sin(half), y: 0, z: -Math.cos(half) };
      const o = { x: 0, y: 0, z: R + h };
      const b = dot(o, d);
      const t = -b - Math.sqrt(b * b - (dot(o, o) - R * R));
      const g = { x: o.x + t * d.x, y: 0, z: o.z + t * d.z };
      const lam = Math.atan2(g.x, g.z);
      const w = swathWidthFromFov(fov, h);

      // far-side intersection solves the same triangle, so test the near one explicitly
      expect(Number.isNaN(w)).toBe(false);
      expect(w).toBeCloseTo(2 * R * lam, 6);
    }
  });

  it('swath width is NaN when the FOV exceeds the horizon cone, zero for zero FOV', () => {
    expect(swathWidthFromFov(Math.PI, 500)).toBeNaN();
    expect(swathWidthFromFov(0, 500)).toBe(0);
  });
});

describe('lookHalfAngleForSwathWidth', () => {
  it('matches the triangle formula at the equator with the equatorial radius', () => {
    const rMag = WGS84_A_KM + 700;
    const lam = 600 / (2 * SWATH_MEAN_EARTH_RADIUS_KM);
    const expected = Math.atan2(Math.sin(lam), rMag / WGS84_A_KM - Math.cos(lam));

    expect(lookHalfAngleForSwathWidth(rMag, 0, 0, 600)).toBeCloseTo(expected, 12);
    expect(lookHalfAngleForSwathWidth(0, rMag, 0, 600)).toBeCloseTo(expected, 12);
    expect(lookHalfAngleForSwathWidth(0, 0, 0, 0)).toBeNaN();
  });

  it('is zero for zero width and NaN for negative width or a point inside the ellipsoid', () => {
    const r = geodeticToEcef(20, 30, 700);

    expect(lookHalfAngleForSwathWidth(r.x, r.y, r.z, 0)).toBe(0);
    expect(lookHalfAngleForSwathWidth(r.x, r.y, r.z, -1)).toBeNaN();
    const inside = geodeticToEcef(20, 30, -50);

    expect(lookHalfAngleForSwathWidth(inside.x, inside.y, inside.z, 100)).toBeNaN();
    expect(lookHalfAngleForSwathWidth(1000, 0, 0, 100)).toBeNaN();
  });

  it('uses the local radius at the point latitude', () => {
    const r = geodeticToEcef(70, 30, 700);
    const rMag = norm(r);
    const lam = 400 / (2 * SWATH_MEAN_EARTH_RADIUS_KM);
    const rLocal = norm(geodeticToEcef(70, 30, 0));

    expect(lookHalfAngleForSwathWidth(r.x, r.y, r.z, 400)).toBeCloseTo(Math.atan2(Math.sin(lam), rMag / rLocal - Math.cos(lam)), 12);
  });
});

describe('rayEllipsoidHit', () => {
  it('hits the equator and the pole along the axes', () => {
    const eq = rayEllipsoidHit({ x: WGS84_A_KM + 700, y: 0, z: 0 }, { x: -1, y: 0, z: 0 })!;
    const eqY = rayEllipsoidHit({ x: 0, y: WGS84_A_KM + 700, z: 0 }, { x: 0, y: -1, z: 0 })!;
    const pole = rayEllipsoidHit({ x: 0, y: 0, z: WGS84_B_KM + 500 }, { x: 0, y: 0, z: -1 })!;

    expect(eq.x).toBeCloseTo(WGS84_A_KM, 8);
    expect(eqY.y).toBeCloseTo(WGS84_A_KM, 8);
    expect(pole.z).toBeCloseTo(WGS84_B_KM, 8);
  });

  it('returns the near intersection on the ellipsoid, collinear with the ray, for oblique rays', () => {
    const origin = { x: 5000, y: -4000, z: 5200 };
    const target = geodeticToEcef(35, -40, 0);
    const d = sub(target, origin);
    const n = norm(d);
    const dir = { x: d.x / n, y: d.y / n, z: d.z / n };
    const hit = rayEllipsoidHit(origin, dir)!;

    expect(hit).not.toBeNull();
    expect(ellipsoidResidual(hit)).toBeCloseTo(0, 12);
    const t = dot(sub(hit, origin), dir);

    expect(t).toBeGreaterThan(0);
    expect(hit.x).toBeCloseTo(origin.x + t * dir.x, 8);
    expect(hit.y).toBeCloseTo(origin.y + t * dir.y, 8);
    expect(hit.z).toBeCloseTo(origin.z + t * dir.z, 8);
    expect(t).toBeLessThanOrEqual(n + 1e-6); // near side, not through the far side
    expect(Math.hypot(hit.x - target.x, hit.y - target.y, hit.z - target.z)).toBeLessThan(1e-6);
  });

  it('handles directions with every sign pattern', () => {
    const signs = [-1, 1];

    for (const sx of signs) {
      for (const sy of signs) {
        for (const sz of signs) {
          const o = { x: sx * 9000, y: sy * 7000, z: sz * 6500 };
          const d = { x: -o.x, y: -o.y, z: -o.z };
          const n = norm(d);
          const hit = rayEllipsoidHit(o, { x: d.x / n, y: d.y / n, z: d.z / n })!;

          expect(ellipsoidResidual(hit)).toBeCloseTo(0, 12);
          expect(Math.sign(hit.x)).toBe(sx);
          expect(Math.sign(hit.y)).toBe(sy);
          expect(Math.sign(hit.z)).toBe(sz);
        }
      }
    }
  });

  it('returns null for a miss, a ray pointing away, and a ray starting inside', () => {
    expect(rayEllipsoidHit({ x: WGS84_A_KM + 1, y: 1000, z: 0 }, { x: 0, y: -1, z: 0 })).toBeNull();
    expect(rayEllipsoidHit({ x: WGS84_A_KM + 700, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBeNull();
    expect(rayEllipsoidHit({ x: 0, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBeNull();
  });

  it('accepts a ray tangent to the ellipsoid and a ray that starts on the surface heading inward', () => {
    const tangent = rayEllipsoidHit({ x: WGS84_A_KM, y: 1000, z: 0 }, { x: 0, y: -1, z: 0 })!;

    expect(tangent).not.toBeNull();
    expect(tangent.x).toBeCloseTo(WGS84_A_KM, 6);
    expect(tangent.y).toBeCloseTo(0, 3);
    const onSurface = rayEllipsoidHit({ x: WGS84_A_KM, y: 0, z: 0 }, { x: -1, y: 0, z: 0 })!;

    expect(onSurface.x).toBeCloseTo(WGS84_A_KM, 9);
  });
});

describe('crossTrackEdges', () => {
  const h = 700;
  const sat = { x: WGS84_A_KM + h, y: 0, z: 0 };
  const vel = { x: 0, y: 7.5, z: 0 };

  /** Off-nadir angle (rad) of the ray from the satellite to a ground point. */
  const offNadir = (g: { x: number; y: number; z: number }) => {
    const d = sub(g, sat);

    return Math.acos(dot(d, { x: -1, y: 0, z: 0 }) / norm(d));
  };

  it('returns symmetric ground edges at the requested off-nadir angle (left north, right south for eastbound)', () => {
    const e = crossTrackEdges(sat, vel, 20 * D2R);

    expect(e.clamped).toBe(false);
    expect(ellipsoidResidual(e.left)).toBeCloseTo(0, 12);
    expect(ellipsoidResidual(e.right)).toBeCloseTo(0, 12);
    expect(e.left.z).toBeGreaterThan(0);
    expect(e.right.z).toBeLessThan(0);
    expect(e.left.z).toBeCloseTo(-e.right.z, 8);
    expect(e.left.x).toBeCloseTo(e.right.x, 8);
    expect(e.left.y).toBeCloseTo(0, 8);
    expect(offNadir(e.left)).toBeCloseTo(20 * D2R, 12);
    expect(offNadir(e.right)).toBeCloseTo(20 * D2R, 12);
  });

  it('zero half-angle puts both edges at the sub-satellite point', () => {
    const e = crossTrackEdges(sat, vel, 0);

    expect(e.clamped).toBe(false);
    expect(e.left.x).toBeCloseTo(WGS84_A_KM, 8);
    expect(e.right.x).toBeCloseTo(WGS84_A_KM, 8);
    expect(e.left.z).toBeCloseTo(0, 8);
  });

  it('clamps a half-angle beyond the horizon to the horizon minus the margin and reports it', () => {
    const e = crossTrackEdges(sat, vel, 80 * D2R);
    const limit = Math.asin(WGS84_A_KM / (WGS84_A_KM + h)) - SWATH_HORIZON_MARGIN_RAD;

    expect(e.clamped).toBe(true);
    expect(offNadir(e.left)).toBeCloseTo(limit, 9);
    expect(offNadir(e.right)).toBeCloseTo(limit, 9);
    expect(ellipsoidResidual(e.left)).toBeCloseTo(0, 12);
  });

  it('does not clamp just inside the limit', () => {
    const limit = Math.asin(WGS84_A_KM / (WGS84_A_KM + h)) - SWATH_HORIZON_MARGIN_RAD;

    expect(crossTrackEdges(sat, vel, limit - 1e-6).clamped).toBe(false);
    expect(crossTrackEdges(sat, vel, limit + 1e-6).clamped).toBe(true);
  });

  it('works away from the equator with a tilted velocity (edges on ellipsoid at the right angle)', () => {
    const r = geodeticToEcef(55, 20, 800);
    const v = { x: -2.0, y: 3.0, z: 6.5 };
    const e = crossTrackEdges(r, v, 15 * D2R);
    const off = (g: { x: number; y: number; z: number }) => {
      const f = swathFrame(r, v);
      const d = sub(g, r);

      return Math.acos(dot(d, f.nadir) / norm(d));
    };

    expect(e.clamped).toBe(false);
    expect(ellipsoidResidual(e.left)).toBeCloseTo(0, 12);
    expect(ellipsoidResidual(e.right)).toBeCloseTo(0, 12);
    expect(off(e.left)).toBeCloseTo(15 * D2R, 12);
    expect(off(e.right)).toBeCloseTo(15 * D2R, 12);
    // left and right straddle the ground track: opposite sides along the `right` axis
    const f = swathFrame(r, v);

    expect(dot(sub(e.left, r), f.right)).toBeLessThan(0);
    expect(dot(sub(e.right, r), f.right)).toBeGreaterThan(0);
  });

  it('throws when velocity has no horizontal component and when the geometry has no ground hit', () => {
    expect(() => crossTrackEdges(sat, { x: 7, y: 0, z: 0 }, 0.1)).toThrow('crossTrackEdges: no valid frame or ground hit');
  });

  it('crossTrackEdgesInto reports -1 for a bad frame, 0 or 1 for clamping, and fills six values', () => {
    const out = new Float64Array(6);

    expect(crossTrackEdgesInto(sat.x, sat.y, sat.z, 7, 0, 0, 0.1, out)).toBe(-1);
    expect(crossTrackEdgesInto(sat.x, sat.y, sat.z, 0, 7.5, 0, 20 * D2R, out)).toBe(0);
    expect(out[0]).toBeGreaterThan(0 - 1e9);
    expect(ellipsoidResidual({ x: out[0], y: out[1], z: out[2] })).toBeCloseTo(0, 12);
    expect(ellipsoidResidual({ x: out[3], y: out[4], z: out[5] })).toBeCloseTo(0, 12);
    expect(crossTrackEdgesInto(sat.x, sat.y, sat.z, 0, 7.5, 0, 85 * D2R, out)).toBe(1);
  });

  it('beyond geostationary distance the horizon limit is below zero and the edges collapse to nadir', () => {
    const far = { x: 2e6, y: 0, z: 0 };
    const out = new Float64Array(6);
    const res = crossTrackEdgesInto(far.x, far.y, far.z, 0, 1, 0, 0.01, out);

    expect(res).toBe(1);
    expect(out[0]).toBeCloseTo(out[3], 6);
    expect(out[1]).toBeCloseTo(out[4], 6);
    expect(out[2]).toBeCloseTo(out[5], 6);
  });
});

describe('subpointLit', () => {
  it('compares the sun direction with the local vertical at the sub-satellite point', () => {
    const r = geodeticToEcef(40, 70, 700);
    const lat = 40 * D2R;
    const lon = 70 * D2R;
    const up = { x: Math.cos(lat) * Math.cos(lon), y: Math.cos(lat) * Math.sin(lon), z: Math.sin(lat) };
    const east = { x: -Math.sin(lon), y: Math.cos(lon), z: 0 };
    const sunAt = (elDeg: number) => ({
      x: Math.sin(elDeg * D2R) * up.x + Math.cos(elDeg * D2R) * east.x,
      y: Math.sin(elDeg * D2R) * up.y + Math.cos(elDeg * D2R) * east.y,
      z: Math.sin(elDeg * D2R) * up.z + Math.cos(elDeg * D2R) * east.z,
    });

    expect(subpointLit(r, sunAt(5), 0)).toBe(true);
    expect(subpointLit(r, sunAt(-5), 0)).toBe(false);
    expect(subpointLit(r, sunAt(-5), -6 * D2R)).toBe(true);
    expect(subpointLit(r, sunAt(-7), -6 * D2R)).toBe(false);
    expect(subpointLit(r, sunAt(15), 10 * D2R)).toBe(true);
    expect(subpointLit(r, sunAt(5), 10 * D2R)).toBe(false);
  });

  it('counts a sun exactly on the horizon as lit for a zero threshold', () => {
    expect(subpointLit({ x: WGS84_A_KM + 700, y: 0, z: 0 }, { x: 0, y: 0, z: 1 }, 0)).toBe(true);
    expect(subpointLit({ x: WGS84_A_KM + 700, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }, 0)).toBe(true);
    expect(subpointLit({ x: WGS84_A_KM + 700, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }, 0)).toBe(false);
  });

  it('uses all three sun components (south pole sub-point, sun on the axis)', () => {
    expect(subpointLit({ x: 0, y: 0, z: -(WGS84_B_KM + 700) }, { x: 0, y: 0, z: -1 }, 0)).toBe(true);
    expect(subpointLit({ x: 0, y: 0, z: -(WGS84_B_KM + 700) }, { x: 0, y: 0, z: 1 }, 0)).toBe(false);
    expect(subpointLit({ x: 0, y: WGS84_A_KM + 500, z: 0 }, { x: 0, y: 1, z: 0 }, 0)).toBe(true);
    expect(subpointLit({ x: 0, y: WGS84_A_KM + 500, z: 0 }, { x: 0, y: -1, z: 0 }, 0)).toBe(false);
  });
});

describe('splitRuns', () => {
  it('returns nothing for empty, single-sample and all-null input', () => {
    expect(splitRuns([])).toEqual([]);
    expect(splitRuns([true])).toEqual([]);
    expect(splitRuns([null, null])).toEqual([]);
  });

  it('keeps a constant run from first to last index', () => {
    expect(splitRuns([true, true, true])).toEqual([{ lit: true, i0: 0, i1: 2 }]);
    expect(splitRuns([false, false])).toEqual([{ lit: false, i0: 0, i1: 1 }]);
  });

  it('adjacent runs of different state share the boundary sample', () => {
    expect(splitRuns([true, true, false, false])).toEqual([
      { lit: true, i0: 0, i1: 1 },
      { lit: false, i0: 1, i1: 3 },
    ]);
    expect(splitRuns([true, false])).toEqual([{ lit: false, i0: 0, i1: 1 }]);
    expect(splitRuns([true, true, false])).toEqual([
      { lit: true, i0: 0, i1: 1 },
      { lit: false, i0: 1, i1: 2 },
    ]);
  });

  it('breaks runs at nulls without sharing samples and drops one-sample fragments', () => {
    expect(splitRuns([true, true, null, false, false])).toEqual([
      { lit: true, i0: 0, i1: 1 },
      { lit: false, i0: 3, i1: 4 },
    ]);
    expect(splitRuns([true, null, true, true])).toEqual([{ lit: true, i0: 2, i1: 3 }]);
    expect(splitRuns([true, true, null, false])).toEqual([{ lit: true, i0: 0, i1: 1 }]);
    expect(splitRuns([null, true, true, null, null, false, false, false])).toEqual([
      { lit: true, i0: 1, i1: 2 },
      { lit: false, i0: 5, i1: 7 },
    ]);
  });

  it('handles several alternations', () => {
    expect(splitRuns([true, true, false, false, true, true])).toEqual([
      { lit: true, i0: 0, i1: 1 },
      { lit: false, i0: 1, i1: 3 },
      { lit: true, i0: 3, i1: 5 },
    ]);
    expect(splitRuns([true, false, true, false])).toEqual([
      { lit: false, i0: 0, i1: 1 },
      { lit: true, i0: 1, i1: 2 },
      { lit: false, i0: 2, i1: 3 },
    ]);
  });
});
