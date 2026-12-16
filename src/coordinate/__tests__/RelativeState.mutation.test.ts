import { J2000, Kilometers, KilometersPerSecond, Vector3D } from '../../main';
import { RelativeState } from '../RelativeState';

class TestRel extends RelativeState {
  get name(): string {
    return 'TestRel';
  }

  toJ2000(): J2000 {
    throw new Error('unused');
  }
}

const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const kms = (x: number, y: number, z: number) => new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);

describe('RelativeState (mutation)', () => {
  it('stores position and velocity', () => {
    const p = km(1, 2, 3);
    const v = kms(0.1, 0.2, 0.3);
    const r = new TestRel(p, v);

    expect(r.position).toBe(p);
    expect(r.velocity).toBe(v);
  });

  it('range is |position| and range rate is (r.v)/|r|', () => {
    const r = new TestRel(km(3, 4, 12), kms(1, 0, 2));

    expect(r.range).toBeCloseTo(13, 12);
    expect(r.rangeRate).toBeCloseTo((3 + 24) / 13, 12);
    // moving straight inward gives a negative range rate equal to minus the speed
    expect(new TestRel(km(0, 0, 5), kms(0, 0, -2)).rangeRate).toBeCloseTo(-2, 12);
    // perpendicular velocity gives zero range rate
    expect(new TestRel(km(5, 0, 0), kms(0, 3, 0)).rangeRate).toBeCloseTo(0, 12);
  });

  it('toString is name, position (6 dp) and velocity (9 dp) on three lines', () => {
    const lines = new TestRel(km(1, 2, 3), kms(0.1, 0.2, 0.3)).toString().split('\n');

    expect(lines).toHaveLength(3);
    expect(lines[0]).toBe('[TestRel]');
    expect(lines[1]).toBe(`  Position: ${km(1, 2, 3).toString(6)} km`);
    expect(lines[2]).toBe(`  Velocity: ${kms(0.1, 0.2, 0.3).toString(9)} km/s`);
    expect(lines[1]).toContain('1.000000');
    expect(lines[2]).toContain('0.100000000');
  });

  describe('createMatrix (RSW basis: radial, in-track, cross-track)', () => {
    it('is the identity-like axis map for a circular equatorial orbit at +X moving +Y', () => {
      const m = RelativeState.createMatrix(km(7000, 0, 0), kms(0, 7.5, 0)).elements;

      expect(m).toEqual([[1, 0, 0], [0, 1, 0], [0, 0, 1]]);
    });

    it('rows are orthonormal and right-handed for a general state', () => {
      const m = RelativeState.createMatrix(km(1000, 5000, -3000), kms(-5, 2, 4)).elements;
      const dot = (a: number[], b: number[]) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

      for (let i = 0; i < 3; i++) {
        expect(dot(m[i], m[i])).toBeCloseTo(1, 12);
        for (let j = i + 1; j < 3; j++) {
          expect(dot(m[i], m[j])).toBeCloseTo(0, 12);
        }
      }
      // row 0 is the radial unit vector
      const mag = Math.sqrt(1000 ** 2 + 5000 ** 2 + 3000 ** 2);

      expect(m[0][0]).toBeCloseTo(1000 / mag, 12);
      expect(m[0][1]).toBeCloseTo(5000 / mag, 12);
      expect(m[0][2]).toBeCloseTo(-3000 / mag, 12);
      // row 2 is along r x v (hand cross product: (5000*4 - (-3000*2), -3000*-5 - 1000*4, 1000*2 - 5000*-5))
      const c = [20000 + 6000, 15000 - 4000, 2000 + 25000];
      const cm = Math.hypot(c[0], c[1], c[2]);

      expect(m[2][0]).toBeCloseTo(c[0] / cm, 12);
      expect(m[2][1]).toBeCloseTo(c[1] / cm, 12);
      expect(m[2][2]).toBeCloseTo(c[2] / cm, 12);
      // row 1 = cross x radial (right-handed: radial x in-track = cross-track)
      const rxi = [
        m[0][1] * m[1][2] - m[0][2] * m[1][1],
        m[0][2] * m[1][0] - m[0][0] * m[1][2],
        m[0][0] * m[1][1] - m[0][1] * m[1][0],
      ];

      rxi.forEach((x, k) => expect(x).toBeCloseTo(m[2][k], 12));
    });

    it('the in-track axis follows the velocity direction for a circular orbit', () => {
      // circular orbit at +Y moving -X: in-track must be -X
      const m = RelativeState.createMatrix(km(0, 7000, 0), kms(-7.5, 0, 0)).elements;

      expect(m[1][0]).toBeCloseTo(-1, 12);
      expect(m[1][1]).toBeCloseTo(0, 12);
    });
  });
});
