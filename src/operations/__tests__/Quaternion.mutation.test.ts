import { Matrix, Quaternion, Vector, Vector3D } from '../../main';

const s2 = Math.SQRT1_2;

function qz(theta: number): Quaternion {
  return new Quaternion(0, 0, Math.sin(theta / 2), Math.cos(theta / 2));
}
function qx(theta: number): Quaternion {
  return new Quaternion(Math.sin(theta / 2), 0, 0, Math.cos(theta / 2));
}
function qy(theta: number): Quaternion {
  return new Quaternion(0, Math.sin(theta / 2), 0, Math.cos(theta / 2));
}
function arr(q: Quaternion): number[] {
  return [q.x, q.y, q.z, q.w];
}
function expectQ(q: Quaternion, e: number[], digits = 12): void {
  arr(q).forEach((v, i) => expect(v).toBeCloseTo(e[i], digits));
}

describe('Quaternion mutation hardening (x, y, z, w order; Hamilton product)', () => {
  it('static constants', () => {
    expect(arr(Quaternion.zero)).toEqual([0, 0, 0, 0]);
    expect(arr(Quaternion.one)).toEqual([0, 0, 0, 1]);
    expect(arr(Quaternion.xAxis)).toEqual([1, 0, 0, 0]);
    expect(arr(Quaternion.yAxis)).toEqual([0, 1, 0, 0]);
    expect(arr(Quaternion.zAxis)).toEqual([0, 0, 1, 0]);
  });

  it('toString formats every component with the precision (default 8)', () => {
    const q = new Quaternion(0.5, -0.25, 0.125, 1);

    expect(q.toString()).toBe('Q(x: 0.50000000, y: -0.25000000, z: 0.12500000, w: 1.00000000)');
    expect(q.toString(2)).toBe('Q(x: 0.50, y: -0.25, z: 0.13, w: 1.00)');
  });

  it('magnitude, normalize, scale, negate, conjugate, add, subtract, addReal, dot', () => {
    const q = new Quaternion(1, 2, 3, 4);

    expect(q.magnitudeSquared()).toBe(30);
    expect(q.magnitude()).toBeCloseTo(Math.sqrt(30), 14);
    expect(arr(q.scale(2))).toEqual([2, 4, 6, 8]);
    expect(arr(q.negate())).toEqual([-1, -2, -3, -4]);
    expect(arr(q.conjugate())).toEqual([-1, -2, -3, 4]);
    expect(arr(q.add(new Quaternion(10, 20, 30, 40)))).toEqual([11, 22, 33, 44]);
    expect(arr(q.subtract(new Quaternion(10, 20, 30, 40)))).toEqual([-9, -18, -27, -36]);
    expect(arr(q.addReal(5))).toEqual([1, 2, 3, 9]);
    expect(q.dot(new Quaternion(5, 6, 7, 8))).toBe(5 + 12 + 21 + 32);
    expect(q.normalize().magnitude()).toBeCloseTo(1, 14);
    expectQ(q.normalize(), [1 / Math.sqrt(30), 2 / Math.sqrt(30), 3 / Math.sqrt(30), 4 / Math.sqrt(30)], 14);
    expect(arr(new Quaternion(0, 0, 0, 0).normalize())).toEqual([0, 0, 0, 0]);
  });

  it('inverse satisfies q * q^-1 = identity for a non-unit quaternion', () => {
    const q = new Quaternion(1, -2, 3, 4);

    expectQ(q.multiply(q.inverse()), [0, 0, 0, 1], 14);
    expectQ(q.inverse().multiply(q), [0, 0, 0, 1], 14);
  });

  it('multiply follows the Hamilton table (i*j = k, j*k = i, k*i = j, i*i = -1) and is not commutative', () => {
    const i = Quaternion.xAxis;
    const j = Quaternion.yAxis;
    const k = Quaternion.zAxis;

    expect(arr(i.multiply(j))).toEqual([0, 0, 1, 0]);
    expect(arr(j.multiply(k))).toEqual([1, 0, 0, 0]);
    expect(arr(k.multiply(i))).toEqual([0, 1, 0, 0]);
    expect(arr(j.multiply(i))).toEqual([0, 0, -1, 0]);
    expect(arr(i.multiply(i))).toEqual([0, 0, 0, -1]);
    // (1 + 2i + 3j + 4k) * (5 + 6i + 7j + 8k) = -60 + 12i + 30j + 24k (standard worked example)
    expect(arr(new Quaternion(2, 3, 4, 1).multiply(new Quaternion(6, 7, 8, 5)))).toEqual([12, 30, 24, -60]);
  });

  it('positivePolar flips the sign to w >= 0 and normalizes', () => {
    expectQ(new Quaternion(0, 0, -2, -2).positivePolar(), [0, 0, s2, s2], 14);
    expectQ(new Quaternion(0, 0, 2, 2).positivePolar(), [0, 0, s2, s2], 14);
    expectQ(new Quaternion(0, 3, 0, 0).positivePolar(), [0, 1, 0, 0], 14);
  });

  it('rotateVector and rotateVector3D rotate actively: z by 90 degrees maps x to y', () => {
    const q = qz(Math.PI / 2);
    const r = q.rotateVector(new Vector([1, 0, 0]));

    expect(r.elements.length).toBe(3);
    expect(r.x).toBeCloseTo(0, 14);
    expect(r.y).toBeCloseTo(1, 14);
    expect(r.z).toBeCloseTo(0, 14);
    const r3 = qx(Math.PI / 2).rotateVector3D(new Vector3D(0, 1, 0));

    expect(r3.x).toBeCloseTo(0, 14);
    expect(r3.y).toBeCloseTo(0, 14);
    expect(r3.z).toBeCloseTo(1, 14);
    const r4 = qy(Math.PI / 2).rotateVector3D(new Vector3D(0, 0, 1));

    expect(r4.x).toBeCloseTo(1, 14);
    expect(r4.z).toBeCloseTo(0, 14);
  });

  it('lerp and slerp interpolate between endpoints on the unit sphere', () => {
    const a = Quaternion.one;
    const b = qz(Math.PI / 2);

    expectQ(a.lerp(b, 0), arr(a), 14);
    expectQ(a.lerp(b, 1), arr(b), 14);
    expectQ(a.slerp(b, 0.5), arr(qz(Math.PI / 4)), 12);
    expectQ(a.slerp(b, 0), arr(a), 12);
    expectQ(a.slerp(b, 1), arr(b), 12);
    // opposite-sign representation of the same rotation takes the short way round
    expectQ(a.slerp(b.negate(), 0.5), arr(qz(Math.PI / 4)), 12);
    // nearly identical (dot > 0.9995) falls back to lerp but stays unit length
    const c = qz(0.01);

    expect(a.slerp(c, 0.5).magnitude()).toBeCloseTo(1, 12);
    expectQ(a.slerp(c, 0.5), arr(qz(0.005)), 8);
    // quarter turn of 3 steps: 0.25 of 120 degrees = 30 degrees
    expectQ(a.slerp(qz((2 * Math.PI) / 3), 0.25), arr(qz(Math.PI / 6)), 12);
  });

  it('angle, geodesicAngle and distance', () => {
    const a = qz(0.2);
    const b = qz(0.9);

    expect(a.angle(b)).toBeCloseTo(0.7, 12);
    expect(a.angle(a)).toBeCloseTo(0, 12);
    expect(a.angle(b.negate())).toBeCloseTo(0.7, 12);
    expect(a.geodesicAngle(b)).toBeCloseTo(0.7, 8);
    // distance is the smaller of |a-b| and |a+b|
    expect(a.distance(b)).toBeCloseTo(a.subtract(b).magnitude(), 14);
    expect(a.distance(b.negate())).toBeCloseTo(a.subtract(b).magnitude(), 14);
    expect(a.distance(a)).toBe(0);
    expect(Quaternion.one.distance(Quaternion.one.negate())).toBe(0);
  });

  it('delta takes a to b: a * delta = b', () => {
    const a = qz(0.3).multiply(qx(0.4));
    const b = qy(0.5);

    expectQ(a.multiply(a.delta(b)), arr(b), 13);
  });

  it('direction cosine matrix is the frame rotation (matches Matrix.rotX/rotY/rotZ); rotation matrix is its transpose', () => {
    const t = 0.6;
    const dz = qz(t).toDirectionCosineMatrix();
    const dx = qx(t).toDirectionCosineMatrix();
    const dy = qy(t).toDirectionCosineMatrix();

    [[dz, Matrix.rotZ(t as never)], [dx, Matrix.rotX(t as never)], [dy, Matrix.rotY(t as never)]].forEach(([got, want]) => {
      got.elements.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(want.elements[i][j], 14)));
    });
    // composite rotation, non-symmetric entries
    const q = qz(0.3).multiply(qx(0.4)).multiply(qy(0.5));
    const d = q.toDirectionCosineMatrix();
    const rot = q.toRotationMatrix();

    d.elements.forEach((row, i) => row.forEach((v, j) => expect(rot.elements[j][i]).toBeCloseTo(v, 14)));
    // orthonormal with determinant +1
    const prod = d.multiply(d.transpose());

    prod.elements.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(i === j ? 1 : 0, 13)));
    // active rotation agrees with the transposed DCM
    const v = new Vector3D(1, 2, 3);
    const viaQ = q.rotateVector3D(v);
    const viaM = rot.multiplyVector3D(v);

    expect(viaQ.x).toBeCloseTo(viaM.x, 12);
    expect(viaQ.y).toBeCloseTo(viaM.y, 12);
    expect(viaQ.z).toBeCloseTo(viaM.z, 12);
  });

  it('toVector3D returns the vector part', () => {
    const v = new Quaternion(1, 2, 3, 4).toVector3D();

    expect([v.x, v.y, v.z]).toEqual([1, 2, 3]);
  });

  it('vectorAngle measures the angle between forward and the target direction in the body frame', () => {
    // identity attitude: angle between forward (x) and target-observer (0,2,0) is 90 degrees
    const a = Quaternion.one.vectorAngle(new Vector3D(1, 1, 1), new Vector3D(1, 3, 1), new Vector3D(1, 0, 0));

    expect(a).toBeCloseTo(Math.PI / 2, 12);
    // DCM of a 90 degree z rotation maps (0,2,0) to (2,0,0), which is along forward
    const q = qz(Math.PI / 2);
    const delta = new Vector3D(0, 2, 0);
    const body = q.toDirectionCosineMatrix().multiplyVector3D(delta);

    expect(q.vectorAngle(new Vector3D(0, 0, 0), delta, new Vector3D(1, 0, 0))).toBeCloseTo(new Vector3D(1, 0, 0).angle(body), 12);
    expect(q.vectorAngle(new Vector3D(0, 0, 0), delta, new Vector3D(1, 0, 0))).toBeCloseTo(0, 12);
  });

  it('kinematics equals 0.5 * q * (omega, 0)', () => {
    const q = new Quaternion(0.1, -0.2, 0.3, 0.9).normalize();
    const omega = new Vector3D(0.3, -0.5, 0.7);
    const expected = q.multiply(new Quaternion(0.3, -0.5, 0.7, 0)).scale(0.5);

    expectQ(q.kinematics(omega as never), arr(expected), 14);
  });
});
