import { Kilometers, Matrix, Vector, Vector3D } from '../../main';

describe('Vector mutation hardening', () => {
  it('exposes unit axes and the origins with exact values', () => {
    expect(Vector.origin3.toList()).toEqual([0, 0, 0]);
    expect(Vector.origin6.toList()).toEqual([0, 0, 0, 0, 0, 0]);
    expect(Vector.xAxis.toList()).toEqual([1, 0, 0]);
    expect(Vector.yAxis.toList()).toEqual([0, 1, 0]);
    expect(Vector.zAxis.toList()).toEqual([0, 0, 1]);
    expect(Vector.xAxisNeg.toList()).toEqual([-1, 0, 0]);
    expect(Vector.yAxisNeg.toList()).toEqual([0, -1, 0]);
    expect(Vector.zAxisNeg.toList()).toEqual([0, 0, -1]);
    expect(Vector3D.xAxisNeg.toList()).toEqual([-1, 0, 0]);
    expect(Vector3D.yAxisNeg.toList()).toEqual([0, -1, 0]);
    expect(Vector3D.zAxisNeg.toList()).toEqual([0, 0, -1]);
  });

  describe('toString', () => {
    it('uses plain join for a negative precision and toFixed otherwise (0 digits included)', () => {
      const v = new Vector([1.26, -2.5, 3]);

      expect(v.toString()).toBe('[1.26, -2.5, 3]');
      expect(v.toString(0)).toBe('[1, -3, 3]');
      expect(v.toString(1)).toBe('[1.3, -2.5, 3.0]');
      const w = new Vector3D(1.26, -2.5, 3);

      expect(w.toString()).toBe('[1.26, -2.5, 3]');
      expect(w.toString(0)).toBe('[1, -3, 3]');
      expect(w.toString(1)).toBe('[1.3, -2.5, 3.0]');
    });
  });

  describe('normalize', () => {
    it('returns an all-zero vector of the same length for a zero vector (no NaN)', () => {
      expect(Vector.zero(4).normalize().toList()).toEqual([0, 0, 0, 0]);
      expect(new Vector3D(0, 0, 0).normalize().toList()).toEqual([0, 0, 0]);
    });

    it('returns a unit vector in the same direction', () => {
      [new Vector([3, 0, -4]).normalize().toList(), new Vector3D(3, 0, -4).normalize().toList()].forEach((u) => {
        expect(u[0]).toBeCloseTo(0.6, 14);
        expect(u[1]).toBe(0);
        expect(u[2]).toBeCloseTo(-0.8, 14);
      });
    });
  });

  describe('outer and skewSymmetric', () => {
    it('outer of a 2-vector and a 3-vector is 2x3 with a_i * b_j', () => {
      const m = new Vector([2, 3]).outer(new Vector([5, 7, 11]));

      expect(m.rows).toBe(2);
      expect(m.columns).toBe(3);
      expect(m.elements).toEqual([[10, 14, 22], [15, 21, 33]]);
    });

    it('skewSymmetric rejects other lengths with a message', () => {
      expect(() => new Vector([1, 2]).skewSymmetric()).toThrow('Skew-symmetric matrix requires a vector of length 3.');
    });

    it('skewSymmetric times w equals cross(v, w)', () => {
      const v = new Vector([1, 2, 3]);
      const w = new Vector([-4, 5, 6]);
      const viaMatrix = v.skewSymmetric().multiplyVector(w).toList();

      expect(viaMatrix).toEqual(v.cross(w).toList());
      expect(viaMatrix).toEqual([2 * 6 - 3 * 5, 3 * -4 - 1 * 6, 1 * 5 - 2 * -4]);
    });
  });

  describe('cross', () => {
    it('matches the right-hand rule for axes and a hand-computed example', () => {
      expect(Vector.xAxis.cross(Vector.yAxis).toList()).toEqual([0, 0, 1]);
      expect(new Vector([2, 3, 4]).cross(new Vector([5, 6, 7])).toList()).toEqual([-3, 6, -3]);
    });
  });

  describe('rotations match the Matrix rotation oracle (rotX/rotY/rotZ definitions)', () => {
    const theta = 0.7;
    const v = [1, 2, 3];

    it('Vector.rotX/rotY/rotZ', () => {
      const vec = new Vector(v);

      (['rotX', 'rotY', 'rotZ'] as const).forEach((name) => {
        const expected = Matrix[name](theta as never).multiplyVector(vec).toList();
        const actual = vec[name](theta as never).toList();

        actual.forEach((a, i) => expect(a).toBeCloseTo(expected[i], 12));
      });
    });

    it('Vector3D.rotX/rotY/rotZ', () => {
      const vec = new Vector3D(1, 2, 3);

      (['rotX', 'rotY', 'rotZ'] as const).forEach((name) => {
        const expected = Matrix[name](theta as never).multiplyVector(new Vector(v)).toList();
        const actual = vec[name](theta as never).toList();

        actual.forEach((a, i) => expect(a).toBeCloseTo(expected[i], 12));
      });
    });

    it('quarter-turn exact values: rotZ(90 deg) of x is -y in this frame-rotation convention', () => {
      const r = new Vector([1, 0, 0]).rotZ((Math.PI / 2) as never).toList();

      expect(r[0]).toBeCloseTo(0, 12);
      expect(r[1]).toBeCloseTo(-1, 12);
      expect(r[2]).toBe(0);
    });
  });

  describe('angle', () => {
    it('is 0 when an element is NaN and exact for orthogonal and opposite vectors', () => {
      expect(new Vector([Number.NaN, 0, 0]).angle(new Vector([1, 0, 0]))).toBe(0);
      expect(new Vector3D(Number.NaN, 0, 0).angle(new Vector3D(1, 0, 0))).toBe(0);
      expect(new Vector([1, 0, 0]).angle(new Vector([0, 2, 0]))).toBeCloseTo(Math.PI / 2, 14);
      expect(new Vector([1, 0, 0]).angle(new Vector([-3, 0, 0]))).toBeCloseTo(Math.PI, 14);
      expect(new Vector([1, 0, 0]).angleDegrees(new Vector([1, 1, 0]))).toBeCloseTo(45, 12);
    });
  });

  describe('sight (segment-versus-sphere line of sight)', () => {
    const cases: [number[], number[], number, boolean, string][] = [
      [[-2, 0, 0], [2, 0, 0], 1, false, 'segment through the centre is blocked'],
      [[-2, 1.5, 0], [2, 1.5, 0], 1, true, 'closest approach 1.5 > radius 1 is clear'],
      [[-2, 1.5, 0], [2, 1.5, 0], 1.5, true, 'grazing exactly at the radius counts as clear'],
      [[-2, 1.5, 0], [2, 1.5, 0], 1.6, false, 'closest approach 1.5 < radius 1.6 is blocked'],
      [[2, 0, 0], [3, 0, 0], 1, true, 'both on the same side, closest point outside segment (tMin < 0)'],
      [[2, 0, 0], [2, 3, 0], 3, false, 'tMin = 0: first endpoint inside the sphere is blocked'],
      [[2, 3, 0], [2, 0, 0], 3, false, 'tMin = 1: second endpoint inside the sphere is blocked'],
      [[2, 0, 0], [2, 3, 0], 1, true, 'tMin = 0 with both endpoints outside is clear'],
    ];

    cases.forEach(([a, b, r, expected, label]) => {
      it(label, () => {
        expect(new Vector(a).sight(new Vector(b), r)).toBe(expected);
        expect(new Vector3D(a[0], a[1], a[2]).sight(new Vector3D(b[0], b[1], b[2]) as Vector3D<Kilometers>, r as Kilometers)).toBe(expected);
      });
    });

    it('is symmetric in its arguments', () => {
      const a = new Vector([-2, 1.5, 0]);
      const b = new Vector([2, 1.5, 0]);

      expect(a.sight(b, 1.6)).toBe(b.sight(a, 1.6));
    });
  });
});
