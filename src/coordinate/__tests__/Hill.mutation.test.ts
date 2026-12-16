import { Thrust } from '../../force/Thrust';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, MetersPerSecond, Seconds, Vector3D } from '../../main';
import { Waypoint } from '../../maneuver/Waypoint';
import { Hill } from '../Hill';

const MU = 398600.4415;
const epoch = EpochUTC.fromDateTimeString('2024-01-01T00:00:00.000Z');
const A = 7000;
const N = Math.sqrt(MU / A ** 3);
const km = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const kms = (x: number, y: number, z: number) => new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);
const origin = new J2000(epoch, km(A, 0, 0), kms(0, Math.sqrt(MU / A), 0)); // circular equatorial, a = 7000
const near = (v: Vector3D<number>, x: number, y: number, z: number, d = 10) => {
  expect(v.x).toBeCloseTo(x, d);
  expect(v.y).toBeCloseTo(y, d);
  expect(v.z).toBeCloseTo(z, d);
};

describe('Hill mutation tests', () => {
  describe('transitionMatrix (Clohessy-Wiltshire, hand-evaluated at n t = pi/2 and pi)', () => {
    const n = 0.001;

    it('is the identity at t = 0', () => {
      const m = Hill.transitionMatrix(0, n).elements;

      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          expect(m[r][c]).toBeCloseTo(r === c ? 1 : 0, 12);
        }
      }
    });

    it('matches the closed form at n t = pi/2 (sin = 1, cos = 0)', () => {
      const m = Hill.transitionMatrix(Math.PI / 2 / n, n).elements;
      const P = Math.PI / 2;
      const expected = [
        [4, 0, 0, 1 / n, 2 / n, 0],
        [6 * (1 - P), 1, 0, -2 / n, (4 - 3 * P) / n, 0],
        [0, 0, 0, 0, 0, 1 / n],
        [3 * n, 0, 0, 0, 2, 0],
        [-6 * n, 0, 0, -2, -3, 0],
        [0, 0, -n, 0, 0, 0],
      ];

      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          expect(m[r][c]).toBeCloseTo(expected[r][c], 6);
        }
      }
    });

    it('matches the closed form at n t = pi (sin = 0, cos = -1)', () => {
      const m = Hill.transitionMatrix(Math.PI / n, n).elements;
      const expected = [
        [7, 0, 0, 0, 4 / n, 0],
        [-6 * Math.PI, 1, 0, -4 / n, -3 * Math.PI / n, 0],
        [0, 0, -1, 0, 0, 0],
        [0, 0, 0, -1, 0, 0],
        [-12 * n, 0, 0, 0, -7, 0],
        [0, 0, 0, 0, 0, -1],
      ];

      for (let r = 0; r < 6; r++) {
        for (let c = 0; c < 6; c++) {
          expect(m[r][c]).toBeCloseTo(expected[r][c], 6);
        }
      }
    });
  });

  describe('constructors', () => {
    it('fromState: yDot = -3/2 n x, z and zDot from the node velocity and offset time', () => {
      const h = Hill.fromState(origin, 2 as Kilometers, 5 as Kilometers, 0.001 as KilometersPerSecond, 300 as Seconds);

      expect(h.semimajorAxis).toBeCloseTo(A, 6);
      expect(h.meanMotion).toBeCloseTo(N, 12);
      near(h.position, 2, 5, (0.001 / N) * Math.sin(-N * 300), 12);
      near(h.velocity, 0, -1.5 * 2 * N, 0.001 * Math.cos(-N * 300), 12);
      expect(h.epoch).toBe(origin.epoch);
    });

    it('fromNmc: y = range + translation, xDot = range n / 2', () => {
      const h = Hill.fromNmc(origin, 10 as Kilometers, 0.002 as KilometersPerSecond, 100 as Seconds, 4);

      near(h.position, 0, 14, (0.002 / N) * Math.sin(-N * 100), 12);
      near(h.velocity, 10 * N * 0.5, 0, 0.002 * Math.cos(-N * 100), 12);
      // default translation is zero
      near(Hill.fromNmc(origin, 10 as Kilometers, 0.002 as KilometersPerSecond, 100 as Seconds).position, 0, 10, (0.002 / N) * Math.sin(-N * 100), 12);
    });

    it('fromPerch: in-track range only, zero in-plane velocity', () => {
      const h = Hill.fromPerch(origin, 12 as Kilometers, 0.002 as KilometersPerSecond, 100 as Seconds);

      near(h.position, 0, 12, (0.002 / N) * Math.sin(-N * 100), 12);
      near(h.velocity, 0, 0, 0.002 * Math.cos(-N * 100), 12);
    });
  });

  describe('semimajorAxis setter and period', () => {
    it('updates mean motion and period consistently', () => {
      const h = new Hill(epoch, km(0, 0, 0), kms(0, 0, 0), 7000 as Kilometers);

      expect(h.period).toBeCloseTo(2 * Math.PI * Math.sqrt(7000 ** 3 / MU), 6);
      h.semimajorAxis = 8000 as Kilometers;
      expect(h.semimajorAxis).toBe(8000);
      expect(h.meanMotion).toBeCloseTo(Math.sqrt(MU / 8000 ** 3), 12);
      expect(h.period).toBeCloseTo(2 * Math.PI * Math.sqrt(8000 ** 3 / MU), 6);
    });
  });

  describe('toJ2000 (inverse of the RSW offsets)', () => {
    it('zero relative state returns the origin state', () => {
      const j = new Hill(epoch, km(0, 0, 0), kms(0, 0, 0), A as Kilometers).toJ2000(origin);

      near(j.position, A, 0, 0, 9);
      near(j.velocity, 0, Math.sqrt(MU / A), 0, 12);
      expect(j.epoch).toBe(epoch);
    });

    it('a radial offset of +10 km at rest scales the position and the tangential velocity by (r+10)/r', () => {
      const j = new Hill(epoch, km(10, 0, 0), kms(0, 0, 0), A as Kilometers).toJ2000(origin);
      const s = (A + 10) / A;

      near(j.position, A + 10, 0, 0, 9);
      near(j.velocity, 0, Math.sqrt(MU / A) * s, 0, 12);
    });

    it('an in-track offset rotates the position by y / r about the orbit normal, keeping the radius', () => {
      const y = 70;
      const lam = y / A;
      const j = new Hill(epoch, km(0, y, 0), kms(0, 0, 0), A as Kilometers).toJ2000(origin);

      near(j.position, A * Math.cos(lam), A * Math.sin(lam), 0, 9);
      // velocity rotates with it
      const v = Math.sqrt(MU / A);

      near(j.velocity, -v * Math.sin(lam), v * Math.cos(lam), 0, 12);
    });

    it('a cross-track offset tilts the position out of the plane by z / r', () => {
      const z = 70;
      const phi = z / A;
      const j = new Hill(epoch, km(0, 0, z), kms(0, 0, 0), A as Kilometers).toJ2000(origin);

      near(j.position, A * Math.cos(phi), 0, A * Math.sin(phi), 9);
    });

    it('radial and cross-track relative velocities add in the right components', () => {
      const j = new Hill(epoch, km(0, 0, 0), kms(0.01, 0, 0.02), A as Kilometers).toJ2000(origin);

      near(j.velocity, 0.01, Math.sqrt(MU / A), 0.02, 12);
    });

    it('relative in-track velocity adds yDot to the angular rate, scaled by 1/r times r', () => {
      const j = new Hill(epoch, km(0, 0, 0), kms(0, 0.01, 0), A as Kilometers).toJ2000(origin);

      near(j.velocity, 0, Math.sqrt(MU / A) + 0.01, 0, 12);
    });
  });

  describe('toJ2000 with combined offsets and a radial origin velocity (spherical-coordinate derivation)', () => {
    // Independent reference: position r (cos phi cos lam, cos phi sin lam, sin phi) in the origin RSW frame,
    // velocity = rdot e_r + r cos(phi) lamdot e_lam + r phidot e_phi
    const expectSpherical = (originState: J2000, rel: Hill, vRsw: [number, number, number]) => {
      const R = originState.position.magnitude();
      const r = R + rel.position.x;
      const lam = rel.position.y / R;
      const phi = rel.position.z / R;
      const rdot = rel.velocity.x + vRsw[0];
      const lamdot = rel.velocity.y / R + vRsw[1] / R;
      const phidot = rel.velocity.z / R;
      const er = [Math.cos(phi) * Math.cos(lam), Math.cos(phi) * Math.sin(lam), Math.sin(phi)];
      const el = [-Math.sin(lam), Math.cos(lam), 0];
      const ep = [-Math.sin(phi) * Math.cos(lam), -Math.sin(phi) * Math.sin(lam), Math.cos(phi)];
      const j = rel.toJ2000(originState);
      const P = er.map((c) => r * c);
      const V = er.map((c, k) => rdot * c + r * Math.cos(phi) * lamdot * el[k] + r * phidot * ep[k]);

      // RSW frame of the origin is the identity map here (origin at +X, velocity along +Y, zero cross-track)
      near(j.position, P[0], P[1], P[2], 9);
      near(j.velocity, V[0], V[1], V[2], 11);
    };

    it('in-track and cross-track offsets together, with relative velocity', () => {
      const rel = new Hill(epoch, km(3, 140, 90), kms(0.004, -0.003, 0.002), A as Kilometers);

      expectSpherical(origin, rel, [0, Math.sqrt(MU / A), 0]);
    });

    it('origin with a radial velocity adds it to the radial rate of the offset point', () => {
      const ecc = new J2000(epoch, km(A, 0, 0), kms(0.5, 7.4, 0));
      const rel = new Hill(epoch, km(3, 140, 90), kms(0.004, -0.003, 0.002), A as Kilometers);

      expectSpherical(ecc, rel, [0.5, 7.4, 0]);
    });
  });

  describe('transition and propagate', () => {
    const h0 = new Hill(epoch, km(0.5, -2, 0.3), kms(0.0002, -0.0003, 0.0004), A as Kilometers);

    it('transition applies the CW matrix to [r; v] and rolls the epoch', () => {
      const t = 600;
      const h = h0.transition(t as Seconds);
      const sn = Math.sin(N * t);
      const cs = Math.cos(N * t);
      const [x, y, z] = [0.5, -2, 0.3];
      const [xd, yd, zd] = [0.0002, -0.0003, 0.0004];

      near(h.position, (4 - 3 * cs) * x + (sn / N) * xd + (2 * (1 - cs) / N) * yd,
        6 * (sn - N * t) * x + y - (2 * (1 - cs) / N) * xd + ((4 * sn - 3 * N * t) / N) * yd,
        cs * z + (sn / N) * zd, 12);
      near(h.velocity, 3 * N * sn * x + cs * xd + 2 * sn * yd,
        -6 * N * (1 - cs) * x - 2 * sn * xd + (4 * cs - 3) * yd,
        -N * sn * z + cs * zd, 12);
      expect(h.epoch.posix - epoch.posix).toBeCloseTo(t, 6);
      expect(h.semimajorAxis).toBe(A);
    });

    it('forward then backward transition returns the initial state', () => {
      const back = h0.transition(900 as Seconds).transition(-900 as Seconds);

      near(back.position, 0.5, -2, 0.3, 9);
      near(back.velocity, 0.0002, -0.0003, 0.0004, 12);
    });

    it('propagate(newEpoch) equals transition(delta) and works backwards in time', () => {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const fwd = h0.propagate(epoch.roll(500));
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const bwd = h0.propagate(epoch.roll(-500));

      near(fwd.position, h0.transition(500 as Seconds).position.x, h0.transition(500 as Seconds).position.y, h0.transition(500 as Seconds).position.z, 12);
      near(bwd.position, h0.transition(-500 as Seconds).position.x, h0.transition(-500 as Seconds).position.y, h0.transition(-500 as Seconds).position.z, 12);
      expect(bwd.epoch.posix - epoch.posix).toBeCloseTo(-500, 6);
    });

    it('transitionWithMatrix / propagateWithMatrix use the supplied matrix', () => {
      const stm = Hill.transitionMatrix(120, N);
      const a = h0.transitionWithMatrix(stm, 120 as Seconds);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const b = h0.propagateWithMatrix(stm, epoch.roll(120));
      const c = h0.transition(120 as Seconds);

      near(a.position, c.position.x, c.position.y, c.position.z, 12);
      near(b.velocity, c.velocity.x, c.velocity.y, c.velocity.z, 12);
      expect(a.epoch.posix - epoch.posix).toBeCloseTo(120, 6);
      expect(b.epoch.posix - epoch.posix).toBeCloseTo(120, 6);
    });

    it('a drift-free relative orbit (yDot = -2 n x) stays bounded over several periods', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(0, -2 * N * 1, 0), A as Kilometers);
      const end = h.transition((5 * 2 * Math.PI / N) as Seconds);

      near(end.position, 1, 0, 0, 6);
    });
  });

  describe('ephemeris', () => {
    it('includes both end points (stop >= current) and steps by the given step', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(0, 0, 0), A as Kilometers);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const eph = h.ephemeris(epoch, epoch.roll(120), 60 as Seconds);

      expect(eph).toHaveLength(3);
      expect(eph.map((e) => Math.round(e.epoch.posix - epoch.posix))).toEqual([0, 60, 120]);
    });

    it('defaults to a 60 second step', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(0, 0, 0), A as Kilometers);

      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      expect(h.ephemeris(epoch, epoch.roll(180))).toHaveLength(4);
    });

    it('is empty when stop precedes start', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(0, 0, 0), A as Kilometers);

      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      expect(h.ephemeris(epoch.roll(10), epoch)).toHaveLength(0);
    });
  });

  describe('maneuver and maneuverOrigin', () => {
    const h0 = new Hill(epoch, km(1, 2, 3), kms(0.001, 0.002, 0.003), A as Kilometers);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const thrust = new Thrust(epoch.roll(200), 1 as MetersPerSecond, 2 as MetersPerSecond, 3 as MetersPerSecond);

    it('maneuver propagates to the burn time and adds deltaV (m/s to km/s)', () => {
      const pre = h0.transition(200 as Seconds);
      const out = h0.maneuver(thrust);

      near(out.position, pre.position.x, pre.position.y, pre.position.z, 12);
      near(out.velocity, pre.velocity.x + 0.001, pre.velocity.y + 0.002, pre.velocity.z + 0.003, 12);
      expect(out.semimajorAxis).toBe(A);
    });

    it('maneuverOrigin subtracts deltaV and changes the origin semimajor axis from the in-track burn', () => {
      const pre = h0.transition(200 as Seconds);
      const out = h0.maneuverOrigin(thrust);
      const vFinal = Math.sqrt(MU / A) - 0.002;

      near(out.position, pre.position.x, pre.position.y, pre.position.z, 12);
      near(out.velocity, pre.velocity.x - 0.001, pre.velocity.y - 0.002, pre.velocity.z - 0.003, 12);
      expect(out.semimajorAxis).toBeCloseTo(MU / (vFinal * vFinal), 6);
    });
  });

  describe('nextRadialTangent', () => {
    it('advances to the next time the radial velocity is zero (xDot = 0)', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(0.0005, -0.0003, 0), A as Kilometers);
      const next = h.nextRadialTangent();

      expect(next.epoch.posix).toBeGreaterThan(h.epoch.posix);
      expect(next.epoch.posix - h.epoch.posix).toBeLessThanOrEqual(h.period / 2 + 1e-6);
      expect(next.velocity.x).toBeCloseTo(0, 10);
    });

    it('with xDot = 0 and no in-track pull it advances half a period (NaN branch)', () => {
      const h = new Hill(epoch, km(0, 0, 0), kms(0, 0, 0), A as Kilometers);
      const next = h.nextRadialTangent();

      expect(next.epoch.posix - h.epoch.posix).toBeCloseTo(h.period / 2, 3);
    });

    it('an exactly zero first solution (xDot = 0, x != 0) is shifted by half a period', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(0, 0, 0), A as Kilometers);

      expect(h.nextRadialTangent().epoch.posix - h.epoch.posix).toBeCloseTo(h.period / 2, 3);
    });

    it('a negative first solution is shifted by half a period', () => {
      // atan(-xDot / (3 n x + 2 yDot)) < 0 for xDot > 0 with positive denominator: t' = negative, then + P/2
      const h = new Hill(epoch, km(1, 0, 0), kms(0.0005, 0, 0), A as Kilometers);
      const t0 = Math.atan(-0.0005 / (3 * N * 1)) / N;
      const next = h.nextRadialTangent();

      expect(t0).toBeLessThan(0);
      expect(next.epoch.posix - h.epoch.posix).toBeCloseTo(t0 + h.period / 2, 3);
      expect(next.velocity.x).toBeCloseTo(0, 10);
    });

    it('a positive first solution is used unchanged', () => {
      const h = new Hill(epoch, km(1, 0, 0), kms(-0.0005, 0, 0), A as Kilometers);
      const t0 = Math.atan(0.0005 / (3 * N * 1)) / N;

      expect(t0).toBeGreaterThan(0);
      expect(h.nextRadialTangent().epoch.posix - h.epoch.posix).toBeCloseTo(t0, 3);
    });
  });

  describe('solveManeuver', () => {
    const h0 = new Hill(epoch, km(1, 2, 3), kms(0, 0, 0), A as Kilometers);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const target = epoch.roll(1200);
    const w = new Waypoint(target, km(0, 0, 0));

    it('burn applied at the epoch carries the state to the waypoint', () => {
      const t = h0.solveManeuver(w);
      const after = h0.maneuver(t).propagate(target);

      near(after.position, 0, 0, 0, 8);
      expect(t.center).toBe(epoch);
    });

    it('thrust components are returned in m/s with x radial, y in-track, z cross-track', () => {
      const t = h0.solveManeuver(w);
      const dv = h0.maneuver(t).velocity.subtract(h0.transition(0 as Seconds).velocity);

      expect(t.radial).toBeCloseTo(dv.x * 1000, 9);
      expect(t.intrack).toBeCloseTo(dv.y * 1000, 9);
      expect(t.crosstrack).toBeCloseTo(dv.z * 1000, 9);
    });

    it('ignoreCrosstrack zeroes only the cross-track component', () => {
      const full = h0.solveManeuver(w);
      const flat = h0.solveManeuver(w, true);

      expect(full.crosstrack).not.toBe(0);
      expect(flat.crosstrack).toBe(0);
      expect(flat.radial).toBeCloseTo(full.radial, 12);
      expect(flat.intrack).toBeCloseTo(full.intrack, 12);
    });
  });

  describe('maneuverSequence', () => {
    const h0 = new Hill(epoch, km(1, 2, 3), kms(0, 0, 0), A as Kilometers);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const wps = [new Waypoint(epoch.roll(1200), km(0, 0, 0)), new Waypoint(epoch.roll(2400), km(0, 0, 0))];

    it('returns one solved burn per waypoint, in time order, followed by post maneuvers', () => {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const post = new Thrust(epoch.roll(5000), 1 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const seq = h0.maneuverSequence(epoch.roll(100), wps, [], [post]);

      expect(seq).toHaveLength(3);
      expect(seq[2]).toBe(post);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      expect(seq[0].center.posix).toBeCloseTo(epoch.roll(100).posix, 6);
    });

    it('applies only pre-maneuvers between the epoch and the pivot, sorted by time', () => {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const early = new Thrust(epoch.roll(10), 1 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const late = new Thrust(epoch.roll(60), 0 as MetersPerSecond, 1 as MetersPerSecond, 0 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const beyond = new Thrust(epoch.roll(500), 1 as MetersPerSecond, 1 as MetersPerSecond, 1 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const before = new Thrust(epoch.roll(-10), 1 as MetersPerSecond, 1 as MetersPerSecond, 1 as MetersPerSecond);
      const pre = [late, beyond, early, before];
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const seq = h0.maneuverSequence(epoch.roll(100), [wps[0]], pre);

      expect(seq.slice(0, 2)).toEqual([early, late]);
      expect(seq).toHaveLength(3);
      expect(pre).toHaveLength(4); // input not mutated
      expect(pre[0]).toBe(late);
    });

    it('a pre-maneuver exactly at the epoch and one exactly at the pivot are both kept', () => {
      const atEpoch = new Thrust(epoch, 1 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const atPivot = new Thrust(epoch.roll(100), 0 as MetersPerSecond, 1 as MetersPerSecond, 0 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const seq = h0.maneuverSequence(epoch.roll(100), [], [atPivot, atEpoch]);

      expect(seq).toEqual([atEpoch, atPivot]);
    });

    it('pre-maneuvers are applied to the state before the waypoint burns are solved', () => {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const pre = new Thrust(epoch.roll(10), 0 as MetersPerSecond, 2 as MetersPerSecond, 1 as MetersPerSecond);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const withPre = h0.maneuverSequence(epoch.roll(100), [wps[0]], [pre]);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const without = h0.maneuverSequence(epoch.roll(100), [wps[0]]);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const expected = h0.maneuver(pre).propagate(epoch.roll(100)).solveManeuver(wps[0]);

      expect(withPre).toHaveLength(2);
      expect(withPre[1].intrack).toBeCloseTo(expected.intrack, 9);
      expect(withPre[1].radial).toBeCloseTo(expected.radial, 9);
      expect(withPre[1].crosstrack).toBeCloseTo(expected.crosstrack, 9);
      expect(Math.abs(withPre[1].intrack - without[0].intrack)).toBeGreaterThan(1e-3);
    });

    it('sequence of burns reaches the final waypoint', () => {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      const seq = h0.maneuverSequence(epoch.roll(100), wps);
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      let state = h0.propagate(epoch.roll(100));

      for (const m of seq) {
        state = state.maneuver(m);
      }
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      near(state.propagate(epoch.roll(2400)).position, 0, 0, 0, 7);
    });
  });

  it('toString lists name, epoch, and position/velocity with 6 and 9 decimals', () => {
    const h = new Hill(epoch, km(1.5, 2.25, 3), kms(0.001, 0.002, 0.003), A as Kilometers);
    const s = h.toString();

    expect(s.split('\n')).toHaveLength(4);
    expect(s).toContain('[Hill]');
    expect(s).toContain(`Epoch: ${epoch}`);
    expect(s).toContain('1.500000');
    expect(s).toContain('0.001000000');
    expect(h.name).toBe('Hill');
  });
});
