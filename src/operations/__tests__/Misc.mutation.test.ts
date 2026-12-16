import { BoxMuller, EulerAngles, Matrix, Random, RandomGaussianSource, SingularMatrixError, Vector3D } from '../../main';

const TWO_PI = 2 * Math.PI;

describe('EulerAngles mutation hardening', () => {
  const roll = 0.3;
  const pitch = -0.5;
  const yaw = 1.1;
  const e = new EulerAngles(roll as never, pitch as never, yaw as never);

  it('dcm321 equals Rx(roll) * Ry(pitch) * Rz(yaw) (3-2-1 sequence)', () => {
    const oracle = Matrix.rotX(roll as never).multiply(Matrix.rotY(pitch as never)).multiply(Matrix.rotZ(yaw as never));
    const got = e.dcm321();

    got.elements.forEach((row, i) => row.forEach((v, j) => expect(v).toBeCloseTo(oracle.elements[i][j], 14)));
  });

  it('rotateVector321 applies dcm321', () => {
    const oracle = Matrix.rotX(roll as never).multiply(Matrix.rotY(pitch as never)).multiply(Matrix.rotZ(yaw as never)).multiplyVector3D(new Vector3D(1, 2, 3));
    const got = e.rotateVector321(new Vector3D(1, 2, 3));

    expect(got.x).toBeCloseTo(oracle.x, 13);
    expect(got.y).toBeCloseTo(oracle.y, 13);
    expect(got.z).toBeCloseTo(oracle.z, 13);
  });

  it('fromDcm321 inverts dcm321 and clamps an out-of-range sine of pitch', () => {
    const back = EulerAngles.fromDcm321(e.dcm321());

    expect(back.roll).toBeCloseTo(roll, 13);
    expect(back.pitch).toBeCloseTo(pitch, 13);
    expect(back.yaw).toBeCloseTo(yaw, 13);
    const clamped = EulerAngles.fromDcm321(new Matrix([[1, 0, -1.0000001], [0, 1, 0], [0, 0, 1]]));

    expect(clamped.pitch).toBeCloseTo(Math.PI / 2, 12);
    const clampedLow = EulerAngles.fromDcm321(new Matrix([[1, 0, 1.0000001], [0, 1, 0], [0, 0, 1]]));

    expect(clampedLow.pitch).toBeCloseTo(-Math.PI / 2, 12);
  });

  it('degree getters and aliases', () => {
    expect(e.rollDegrees).toBeCloseTo(0.3 * (180 / Math.PI), 12);
    expect(e.pitchDegrees).toBeCloseTo(-0.5 * (180 / Math.PI), 12);
    expect(e.yawDegrees).toBeCloseTo(1.1 * (180 / Math.PI), 12);
    expect(e.phiDegrees).toBe(e.rollDegrees);
    expect(e.thetaDegrees).toBe(e.pitchDegrees);
    expect(e.psiDegrees).toBe(e.yawDegrees);
    expect([e.phi, e.theta, e.psi]).toEqual([roll, pitch, yaw]);
  });

  it('toString prints degrees with the requested precision', () => {
    const d = EulerAngles.fromDegrees(10 as never, -20 as never, 30 as never);

    expect(d.toString()).toBe('Euler(roll: 10.000000°, pitch: -20.000000°, yaw: 30.000000°)');
    expect(d.toString(1)).toBe('Euler(roll: 10.0°, pitch: -20.0°, yaw: 30.0°)');
  });
});

describe('Random mutation hardening (LCG: seed = (seed * 9301 + 49297) mod 233280)', () => {
  it('first outputs follow the recurrence for seed 0 and seed 1', () => {
    expect(new Random(0).nextFloat()).toBe(49297 / 233280);
    expect(new Random(1).nextFloat()).toBe(58598 / 233280);
    const r = new Random(0);

    r.nextFloat();
    expect(r.nextFloat()).toBe(((49297 * 9301 + 49297) % 233280) / 233280);
  });

  it('seeds are reduced modulo 233280 and negative seeds wrap into range', () => {
    expect(new Random(233281).nextFloat()).toBe(new Random(1).nextFloat());
    expect(new Random(-1).nextFloat()).toBe(new Random(233279).nextFloat());
    expect(new Random(-233281).nextFloat()).toBe(new Random(233279).nextFloat());
    expect(new Random(5.9).nextFloat()).toBe(new Random(5).nextFloat());
    expect(new Random(Number.NaN).nextFloat()).toBe(new Random(0).nextFloat());
    expect(new Random(Infinity).nextFloat()).toBe(new Random(0).nextFloat());
    expect(new Random(2 * 233280 + 7).nextFloat()).toBe(new Random(7).nextFloat());
  });

  it('nextFloat(max) multiplies by max', () => {
    expect(new Random(0).nextFloat(10)).toBe((49297 / 233280) * 10);
    expect(new Random(0).nextFloat(0.5)).toBe((49297 / 233280) * 0.5);
  });

  it('nextInt floors the scaled value', () => {
    expect(new Random(0).nextInt(1000)).toBe(Math.floor((49297 / 233280) * 1000));
  });

  it('nextBool is strictly greater than one half', () => {
    // seed 139283 produces next state 116640, exactly 0.5
    expect(new Random(139283).nextBool()).toBe(false);
    expect(new Random(0).nextBool()).toBe(false); // 0.2113
    expect(new Random(1).nextBool()).toBe(false); // 0.2512
    // find a seed whose output is above one half
    expect(new Random(2).nextBool()).toBe((((2 * 9301 + 49297) % 233280) / 233280) > 0.5);
    expect(new Random(100000).nextBool()).toBe((((100000 * 9301 + 49297) % 233280) / 233280) > 0.5);
  });
});

describe('BoxMuller mutation hardening', () => {
  const z = (seed: number, count: number): number[] => {
    const rand = new Random(seed);
    const out: number[] = [];

    while (out.length < count) {
      const u1 = 1 - rand.nextFloat();
      const u2 = rand.nextFloat();
      const mag = Math.sqrt(-2 * Math.log(u1));

      out.push(mag * Math.cos(TWO_PI * u2), mag * Math.sin(TWO_PI * u2));
    }

    return out;
  };

  it('emits the cosine/sine pairs of the Box-Muller transform in order, regenerating after each pair', () => {
    const b = new BoxMuller(0, 1, 7);
    const expected = z(7, 6);

    expected.forEach((e) => expect(b.nextGauss()).toBeCloseTo(e, 12));
  });

  it('applies mean and standard deviation to every sample (mu added, not subtracted)', () => {
    const b = new BoxMuller(10, 3, 7);
    const expected = z(7, 4);

    expected.forEach((e) => expect(b.nextGauss()).toBeCloseTo(10 + 3 * e, 11));
    const c = new BoxMuller(-4, 0, 3);

    for (let i = 0; i < 5; i++) {
      expect(c.nextGauss()).toBe(-4);
    }
  });

  it('gaussVector(n) returns exactly n samples from the same stream', () => {
    const v = new BoxMuller(0, 1, 11).gaussVector(5);
    const expected = z(11, 6);

    expect(v.elements.length).toBe(5);
    Array.from(v.elements).forEach((x, i) => expect(x).toBeCloseTo(expected[i], 12));
    expect(new BoxMuller(0, 1, 11).gaussVector(0).elements.length).toBe(0);
  });
});

describe('RandomGaussianSource mutation hardening', () => {
  it('gaussVector(1) is allowed and gaussVector(0) throws', () => {
    const s = new RandomGaussianSource(5);

    expect(s.gaussVector(1).elements.length).toBe(1);
    expect(() => s.gaussVector(0)).toThrow('n must be greater than 0');
    expect(() => s.gaussVector(-2)).toThrow('n must be greater than 0');
  });

  it('gaussSphere returns a point on the sphere of the requested radius', () => {
    const p = new RandomGaussianSource(5).gaussSphere(7);

    expect(p.magnitude()).toBeCloseTo(7, 12);
    expect(new RandomGaussianSource(5).gaussSphere().magnitude()).toBeCloseTo(1, 12);
  });
});

describe('SingularMatrixError', () => {
  it('has its own name, message and Error ancestry', () => {
    const err = new SingularMatrixError('boom');

    expect(err.name).toBe('SingularMatrixError');
    expect(err.message).toBe('boom');
    expect(err).toBeInstanceOf(Error);
    expect(String(err)).toBe('SingularMatrixError: boom');
  });
});
