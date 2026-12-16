import { DEG2RAD, Earth, Kilometers, Seconds, Vector3D } from '@src/main';
import { OrbitDeterminationError } from '@src/errors';
import { GibbsIOD } from '@src/orbit-determination/GibbsIOD';
import { EpochUTC } from '@src/time';

const R = 7000;
const mu = Earth.mu;
const n = Math.sqrt(mu / R ** 3); // rad/s, circular orbit in the xy plane
const v = (x: number, y: number, z: number): Vector3D<Kilometers> => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const at = (theta: number): Vector3D<Kilometers> => v(R * Math.cos(theta), R * Math.sin(theta), 0);
const t0 = EpochUTC.fromDateTimeString('2026-01-01T00:00:00.000Z');

describe('GibbsIOD mutation targets', () => {
  it('rejects collinear r2 and r3 with a collinearity error naming the method', () => {
    const iod = new GibbsIOD();
    const t2 = t0.roll(60 as Seconds);
    const t3 = t0.roll(120 as Seconds);
    const act = (): unknown => iod.solve(at(0), v(R, 0, 0), v(2 * R, 0, 0), t2, t3);

    expect(act).toThrow(OrbitDeterminationError);
    expect(act).toThrow('Positions 2 and 3 are collinear; the orbit plane is undefined');
    try {
      act();
    } catch (e) {
      expect((e as OrbitDeterminationError).message).toContain('collinear');
      expect((e as OrbitDeterminationError).algorithm).toBe('Gibbs');
    }
  });

  it('accepts r1 out of the r2-r3 plane by 4.5 degrees and rejects 5.5 degrees, with the exact message', () => {
    const iod = new GibbsIOD();
    const dt = 60;
    const t2 = t0.roll(dt as Seconds);
    const t3 = t0.roll((2 * dt) as Seconds);
    const tilt = (deg: number): Vector3D<Kilometers> => {
      const a = deg * DEG2RAD;
      const p = at(0);

      return v(p.x * Math.cos(a), p.y, R * Math.sin(a));
    };
    // r2, r3 lie in the xy plane at angles n*dt and 2*n*dt

    expect(() => iod.solve(tilt(4.5), at(n * dt), at(2 * n * dt), t2, t3)).not.toThrow();
    expect(() => iod.solve(tilt(5.5), at(n * dt), at(2 * n * dt), t2, t3)).toThrow(new OrbitDeterminationError('Orbits are not coplanar', 'Gibbs'));
    expect(() => iod.solve(tilt(-5.5), at(n * dt), at(2 * n * dt), t2, t3)).toThrow('Orbits are not coplanar');
  });

  it('returns the true velocity at t2 whichever time order the samples are given in (sign selection)', () => {
    const iod = new GibbsIOD();
    const dt = 120;
    const vc = Math.sqrt(mu / R); // circular speed, km/s
    // Truth at t2: position at angle n*dt, velocity vc tangent in +theta direction.
    const th2 = n * dt;
    const r2 = at(th2);
    const vTrue = [-vc * Math.sin(th2), vc * Math.cos(th2)];
    const t2 = t0.roll(dt as Seconds);

    // Forward order: r1 at t2-dt, r3 at t2+dt
    const fwd = iod.solve(at(0), r2, at(2 * th2), t2, t0.roll((2 * dt) as Seconds));

    expect(fwd.epoch.difference(t2)).toBeCloseTo(0, 6);
    expect(fwd.position.x).toBeCloseTo(r2.x, 6);
    expect(fwd.position.y).toBeCloseTo(r2.y, 6);
    expect(fwd.velocity.x).toBeCloseTo(vTrue[0], 3);
    expect(fwd.velocity.y).toBeCloseTo(vTrue[1], 3);

    // Reversed order: r1 is the later sample, r3 the earlier one; t3 precedes t2.
    const rev = iod.solve(at(2 * th2), r2, at(0), t2, t0);

    expect(rev.epoch.difference(t2)).toBeCloseTo(0, 6);
    expect(rev.velocity.x).toBeCloseTo(vTrue[0], 3);
    expect(rev.velocity.y).toBeCloseTo(vTrue[1], 3);
    expect(Math.hypot(rev.velocity.x, rev.velocity.y)).toBeCloseTo(vc, 3);
  });
});
