import {
  encounterPlaneBasis,
  encounterPlaneSigmaEllipse,
  sampleEncounterPlaneEllipse,
  type EncounterPlaneBasis,
} from '../EncounterPlane';

const basis = (ex: number[], ey: number[], n: number[]): EncounterPlaneBasis => ({
  xAxis: { x: ex[0], y: ex[1], z: ex[2] },
  yAxis: { x: ey[0], y: ey[1], z: ey[2] },
  normal: { x: n[0], y: n[1], z: n[2] },
});

describe('encounterPlaneBasis degenerate geometry', () => {
  it('a non-unit reference that is tiny is still normalised before the parallel test', () => {
    // reference 1e-7 along x is unit x after normalisation, so it must be used, not the z fallback
    const b = encounterPlaneBasis({ x: 0, y: 0, z: 5 }, { x: 1e-7, y: 0, z: 0 });

    expect(b).not.toBeNull();
    expect(b!.xAxis.x).toBeCloseTo(1, 12);
    expect(b!.xAxis.z).toBeCloseTo(0, 12);
  });

  it('reference parallel to the relative velocity falls back to +z; if that is parallel too, returns null', () => {
    const viaFallback = encounterPlaneBasis({ x: 1, y: 0, z: 0 }, { x: 2, y: 0, z: 0 });

    expect(viaFallback).not.toBeNull();
    expect(viaFallback!.xAxis).toEqual({ x: 0, y: 0, z: 1 });
    expect(encounterPlaneBasis({ x: 0, y: 0, z: 3 }, { x: 0, y: 0, z: 1 })).toBeNull();
    expect(encounterPlaneBasis({ x: 0, y: 0, z: -3 }, { x: 0, y: 0, z: 2 })).toBeNull();
  });

  it('accepts a relative speed of exactly the 1e-12 floor, rejects below it, and rejects non-finite input', () => {
    const atFloor = encounterPlaneBasis({ x: 0, y: 0, z: 1e-12 });

    expect(atFloor).not.toBeNull();
    expect(atFloor!.normal.z).toBeCloseTo(1, 12);
    expect(encounterPlaneBasis({ x: 0, y: 0, z: 9e-13 })).toBeNull();
    expect(encounterPlaneBasis({ x: 0, y: 0, z: 0 })).toBeNull();
    expect(encounterPlaneBasis({ x: NaN, y: 0, z: 1 })).toBeNull();
    expect(encounterPlaneBasis({ x: Infinity, y: 0, z: 1 })).toBeNull();
  });

  it('produces a right-handed orthonormal triad for an oblique relative velocity', () => {
    const b = encounterPlaneBasis({ x: 3, y: -4, z: 12 })!;
    const d = (p: { x: number; y: number; z: number }, q: { x: number; y: number; z: number }) => p.x * q.x + p.y * q.y + p.z * q.z;

    expect(b.normal.x).toBeCloseTo(3 / 13, 12);
    expect(d(b.xAxis, b.xAxis)).toBeCloseTo(1, 12);
    expect(d(b.yAxis, b.yAxis)).toBeCloseTo(1, 12);
    expect(d(b.xAxis, b.yAxis)).toBeCloseTo(0, 12);
    expect(d(b.xAxis, b.normal)).toBeCloseTo(0, 12);
    // x cross y = normal
    expect(b.xAxis.y * b.yAxis.z - b.xAxis.z * b.yAxis.y).toBeCloseTo(b.normal.x, 12);
    expect(b.xAxis.z * b.yAxis.x - b.xAxis.x * b.yAxis.z).toBeCloseTo(b.normal.y, 12);
    expect(b.xAxis.x * b.yAxis.y - b.xAxis.y * b.yAxis.x).toBeCloseTo(b.normal.z, 12);
  });
});

describe('encounterPlaneSigmaEllipse covariance validity', () => {
  // orthonormal axes with every component non-zero: ex = (2,2,1)/3, ey = (-2,1,2)/3, n = ex x ey = (1,-2,2)/3
  const b = basis([2 / 3, 2 / 3, 1 / 3], [-2 / 3, 1 / 3, 2 / 3], [1 / 3, -2 / 3, 2 / 3]);
  const primary = { radial: 1, inTrack: 2, crossTrack: 3 };
  const secondary = { radial: 1, inTrack: 1, crossTrack: 2 };

  it('projects the summed diagonal variances (2, 5, 13) onto the in-plane axes (hand computed)', () => {
    const e = encounterPlaneSigmaEllipse(b, primary, secondary)!;
    const cxx = 41 / 9;
    const cyy = 65 / 9;
    const cxy = 28 / 9;

    expect(e.covariance[0][0]).toBeCloseTo(cxx, 12);
    expect(e.covariance[1][1]).toBeCloseTo(cyy, 12);
    expect(e.covariance[0][1]).toBeCloseTo(cxy, 12);
    expect(e.covariance[1][0]).toBeCloseTo(cxy, 12);
    // eigen values of [[a,c],[c,b]]: trace and determinant
    expect(e.semiMajor ** 2 + e.semiMinor ** 2).toBeCloseTo(cxx + cyy, 12);
    expect(e.semiMajor ** 2 * e.semiMinor ** 2).toBeCloseTo(cxx * cyy - cxy * cxy, 10);
    expect(e.semiMajor).toBeGreaterThanOrEqual(e.semiMinor);
    expect(e.angleRad).toBeCloseTo(0.5 * Math.atan2(2 * cxy, cxx - cyy), 12);
  });

  it('the ellipse axis direction is an eigenvector of the covariance', () => {
    const e = encounterPlaneSigmaEllipse(b, primary, secondary)!;
    const c = Math.cos(e.angleRad);
    const s = Math.sin(e.angleRad);
    const [[cxx, cxy], [, cyy]] = e.covariance;
    const vx = cxx * c + cxy * s;
    const vy = cxy * c + cyy * s;

    expect(vx).toBeCloseTo(e.semiMajor ** 2 * c, 10);
    expect(vy).toBeCloseTo(e.semiMajor ** 2 * s, 10);
  });

  it('zero sigmas give a degenerate zero ellipse; negative, NaN or infinite sigmas are rejected for either object', () => {
    const z = { radial: 0, inTrack: 0, crossTrack: 0 };
    const e = encounterPlaneSigmaEllipse(b, z, z)!;

    expect(e.semiMajor).toBe(0);
    expect(e.semiMinor).toBe(0);
    expect(encounterPlaneSigmaEllipse(b, { ...z, crossTrack: -1e-9 }, z)).toBeNull();
    expect(encounterPlaneSigmaEllipse(b, z, { ...z, radial: -1 })).toBeNull();
    expect(encounterPlaneSigmaEllipse(b, { ...z, inTrack: NaN }, z)).toBeNull();
    expect(encounterPlaneSigmaEllipse(b, z, { ...z, inTrack: Infinity })).toBeNull();
  });

  it('a circular case (equal variances, axes in the xy plane) is circular: semiMajor equals semiMinor', () => {
    const e = encounterPlaneSigmaEllipse(basis([1, 0, 0], [0, 1, 0], [0, 0, 1]), { radial: 2, inTrack: 2, crossTrack: 9 }, { radial: 0, inTrack: 0, crossTrack: 0 })!;

    expect(e.semiMajor).toBeCloseTo(2, 12);
    expect(e.semiMinor).toBeCloseTo(2, 12);
  });
});

describe('sampleEncounterPlaneEllipse', () => {
  const ellipse = { semiMajor: 3, semiMinor: 1, angleRad: Math.PI / 6, covariance: [[0, 0], [0, 0]] as [[number, number], [number, number]] };

  it('defaults to 72 segments (73 closed points) at scale 1 and the first point is the major-axis vertex', () => {
    const p = sampleEncounterPlaneEllipse({ x: 10, y: -5 }, ellipse);

    expect(p).toHaveLength(73);
    expect(p[0].x).toBeCloseTo(10 + 3 * Math.cos(Math.PI / 6), 12);
    expect(p[0].y).toBeCloseTo(-5 + 3 * Math.sin(Math.PI / 6), 12);
    expect(p[72].x).toBeCloseTo(p[0].x, 10);
    expect(p[72].y).toBeCloseTo(p[0].y, 10);
  });

  it('every point equals centre + R(angle) * (a cos t, b sin t) with the scale applied to both axes', () => {
    const scale = 2;
    const n = 8;
    const p = sampleEncounterPlaneEllipse({ x: 1, y: 2 }, ellipse, scale, n);
    const th = Math.PI / 6;

    expect(p).toHaveLength(n + 1);
    for (let i = 0; i <= n; i++) {
      const t = (2 * Math.PI * i) / n;
      const u = 3 * scale * Math.cos(t);
      const w = 1 * scale * Math.sin(t);

      expect(p[i].x).toBeCloseTo(1 + u * Math.cos(th) - w * Math.sin(th), 12);
      expect(p[i].y).toBeCloseTo(2 + u * Math.sin(th) + w * Math.cos(th), 12);
    }
  });

  it('points satisfy the ellipse equation in the rotated frame', () => {
    const p = sampleEncounterPlaneEllipse({ x: 0, y: 0 }, ellipse, 1.5, 24);
    const th = Math.PI / 6;

    for (const q of p) {
      const u = q.x * Math.cos(th) + q.y * Math.sin(th);
      const w = -q.x * Math.sin(th) + q.y * Math.cos(th);

      expect((u / 4.5) ** 2 + (w / 1.5) ** 2).toBeCloseTo(1, 10);
    }
  });
});
