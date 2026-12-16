import {
  RCS_VMAG_ESTIMATE_MAX,
  RCS_VMAG_ESTIMATE_MIN,
  apparentVmagFromStdMag,
  estimateVmagFromRcs,
  solarPhaseAngle,
} from '../photometry';

describe('photometry mutation kills', () => {
  it('uses the literal clamp limits -5 and 15', () => {
    expect(RCS_VMAG_ESTIMATE_MIN).toBe(-5);
    expect(RCS_VMAG_ESTIMATE_MAX).toBe(15);
    expect(estimateVmagFromRcs(1e12)).toBe(-5);
    expect(estimateVmagFromRcs(1e-20)).toBe(15);
  });

  /*
   * Geometry: target T = (1,1,1), sun S = (2,3,3), observer O = (3,4,7).
   * s = S - T = (1,2,2), |s| = 3; o = O - T = (2,3,6), |o| = 7; s.o = 2 + 6 + 12 = 20.
   * cos(phase) = 20 / 21.
   */
  it('computes the phase angle for a fully three-dimensional, off-origin geometry', () => {
    const phase = solarPhaseAngle({ x: 1, y: 1, z: 1 }, { x: 2, y: 3, z: 3 }, { x: 3, y: 4, z: 7 });

    expect(phase).toBeCloseTo(Math.acos(20 / 21), 12);
  });

  it('is sensitive to each component separately (right angle built from y only, then z only)', () => {
    // s = (1,0,0), o = (0,1,0) -> 90 deg; s = (0,0,1), o = (0,0,1) -> 0 deg
    expect(solarPhaseAngle({ x: 5, y: 5, z: 5 }, { x: 6, y: 5, z: 5 }, { x: 5, y: 6, z: 5 })).toBeCloseTo(Math.PI / 2, 12);
    expect(solarPhaseAngle({ x: 5, y: 5, z: 5 }, { x: 5, y: 5, z: 6 }, { x: 5, y: 5, z: 9 })).toBeCloseTo(0, 12);
    // z-only opposite directions -> 180 deg
    expect(solarPhaseAngle({ x: 5, y: 5, z: 5 }, { x: 5, y: 5, z: 6 }, { x: 5, y: 5, z: 1 })).toBeCloseTo(Math.PI, 12);
  });

  it('returns exactly 0 and pi (clamped cosine) for collinear directions of different length', () => {
    expect(solarPhaseAngle({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: 1, y: 0, z: 0 })).toBe(0);
    expect(solarPhaseAngle({ x: 0, y: 0, z: 0 }, { x: 10, y: 0, z: 0 }, { x: -3, y: 0, z: 0 })).toBe(Math.PI);
  });

  it('returns null for a non-finite lighting ratio and a negative lighting ratio', () => {
    expect(apparentVmagFromStdMag(4, 1000, Math.PI / 2, NaN)).toBeNull();
    expect(apparentVmagFromStdMag(4, 1000, Math.PI / 2, -1)).toBeNull();
  });

  it('returns null when the phase angle beyond pi makes the phase factor negative', () => {
    // sin(4) + (pi - 4) cos(4) = -0.7568 + 0.5613 = -0.1955 < 0
    expect(apparentVmagFromStdMag(4, 1000, 4)).toBeNull();
  });

  it('keeps an apparent magnitude of exactly 30 (the invisibility limit is exclusive)', () => {
    expect(apparentVmagFromStdMag(30, 1000, Math.PI / 2)).toBe(30);
    expect(apparentVmagFromStdMag(30.5, 1000, Math.PI / 2)).toBeNull();
  });
});
