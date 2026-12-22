import '../../coordinate/Geodetic';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PropagatorType } from '../../enums/PropagatorType';
import { ForceModel } from '../../force/ForceModel';
import { Vector3D } from '../../operations/Vector3D';
import { DormandPrince54Propagator } from '../../propagator/DormandPrince54Propagator';
import { RungeKutta4Propagator } from '../../propagator/RungeKutta4Propagator';
import { RungeKutta89Propagator } from '../../propagator/RungeKutta89Propagator';
import { Sgp4 } from '../../sgp4/sgp4';
import { EpochUTC } from '../../time/EpochUTC';
import { ecef2rae, eci2ecef, jday } from '../../transforms/index';
import type { Degrees, GreenwichMeanSiderealTime, Kilometers, TleLine1, TleLine2 } from '../../types/types';
import { GroundStation } from '../GroundStation';
import { Satellite } from '../Satellite';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
const date = new Date('2022-07-22T12:00:00Z');

afterEach(() => {
  vi.restoreAllMocks();
});

const pv = (x: number, y: number, z: number) => ({ position: new Vector3D(x, y, z), velocity: new Vector3D(0, 0, 0) });

const mockPair = (a: Satellite, b: Satellite, p1: ReturnType<typeof pv> | null, p2: ReturnType<typeof pv> | null) => {
  (vi.spyOn(a as never, 'propagateTeme_') as unknown as { mockReturnValue: (v: unknown) => void }).mockReturnValue(p1 as never);
  (vi.spyOn(b as never, 'propagateTeme_') as unknown as { mockReturnValue: (v: unknown) => void }).mockReturnValue(p2 as never);
};

describe('Satellite.sunAngleTo partial coincidence and null handling', () => {
  const a = new Satellite({ tle1, tle2 });
  const b = new Satellite({ tle1, tle2 });
  const sun = new Vector3D(1.5e8, 2e7, -3e7) as Vector3D<Kilometers>;

  const expected = (p1: number[], p2: number[]) => {
    const u = [sun.x - p2[0], sun.y - p2[1], sun.z - p2[2]];
    const v = [p1[0] - p2[0], p1[1] - p2[1], p1[2] - p2[2]];
    const dot = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];

    return Math.acos(dot / (Math.hypot(...u) * Math.hypot(...v)));
  };

  it.each([
    ['x and y equal', [7000, 100, 50], [7000, 100, 900]],
    ['x and z equal', [7000, 100, 50], [7000, 900, 50]],
    ['y and z equal', [7000, 100, 50], [8000, 100, 50]],
    ['only x equal', [7000, 100, 50], [7000, 800, 900]],
    ['only y equal', [7000, 100, 50], [8000, 100, 900]],
    ['only z equal', [7000, 100, 50], [8000, 800, 50]],
  ])('returns the finite angle when %s', (_name, p1, p2) => {
    mockPair(a, b, pv(p1[0], p1[1], p1[2]), pv(p2[0], p2[1], p2[2]));
    const r = a.sunAngleTo(b, sun, date);

    expect(Number.isNaN(r)).toBe(false);
    expect(r).toBeCloseTo(expected(p1, p2), 9);
  });

  it('returns NaN only when all three coordinates coincide', () => {
    mockPair(a, b, pv(7000, 100, 50), pv(7000, 100, 50));
    expect(a.sunAngleTo(b, sun, date)).toBeNaN();
  });

  it('throws when only the first or only the second position is unavailable', () => {
    mockPair(a, b, null, pv(7000, 100, 50));
    expect(() => a.sunAngleTo(b, sun, date)).toThrow('Cannot determine satellite positions');
    mockPair(a, b, pv(7000, 100, 50), null);
    expect(() => a.sunAngleTo(b, sun, date)).toThrow('Cannot determine satellite positions');
  });
});

describe('Satellite.findClosestApproach ties', () => {
  it('keeps the first of equally distant samples', () => {
    const a = new Satellite({ tle1, tle2 });
    const b = new Satellite({ tle1, tle2 });

    vi.spyOn(a, 'toRIC').mockReturnValue({ range: 5 } as never);
    const r = a.findClosestApproach(b, date, 10, 2);

    expect(r.offset).toBe(0);
    expect(r.distance).toBe(5);
  });
});

describe('Satellite.createPropagator option pass-through', () => {
  const sat = new Satellite({ tle1, tle2 });
  const at = (s: number) => EpochUTC.fromDateTime(new Date(date.getTime() + s * 1000));
  const noForce = new ForceModel();

  const dist = (p: { position: { x: number; y: number; z: number } }, q: { position: { x: number; y: number; z: number } }) =>
    Math.hypot(p.position.x - q.position.x, p.position.y - q.position.y, p.position.z - q.position.z);

  it('RK4 uses the supplied force model', () => {
    const p = sat.createPropagator(date, { type: PropagatorType.RK4, forceModel: noForce });
    const ref = new RungeKutta4Propagator(sat.toJ2000(date), noForce, 15);
    const gravity = new RungeKutta4Propagator(sat.toJ2000(date), new ForceModel().setGravity(), 15);
    const t = at(300);
    const got = p.propagate(t);

    expect(dist(got, ref.propagate(t))).toBeLessThan(1e-9);
    expect(dist(got, gravity.propagate(at(300)))).toBeGreaterThan(100);
  });

  it('RK4 uses the supplied step size', () => {
    const p = sat.createPropagator(date, { type: PropagatorType.RK4, stepSize: 200 });
    const ref200 = new RungeKutta4Propagator(sat.toJ2000(date), new ForceModel().setGravity(), 200);
    const ref15 = new RungeKutta4Propagator(sat.toJ2000(date), new ForceModel().setGravity(), 15);
    const got = p.propagate(at(6000));

    expect(dist(got, ref200.propagate(at(6000)))).toBeLessThan(1e-9);
    expect(dist(got, ref15.propagate(at(6000)))).toBeGreaterThan(1e-7);
  });

  it('DP54 uses the supplied force model and tolerance', () => {
    const fm = noForce;
    const p = sat.createPropagator(date, { type: PropagatorType.DP54, forceModel: fm, tolerance: 1e-2 });
    const ref = new DormandPrince54Propagator(sat.toJ2000(date), fm, 1e-2);
    const t = at(300);

    expect(dist(p.propagate(t), ref.propagate(t))).toBeLessThan(1e-9);
    const gravity = new DormandPrince54Propagator(sat.toJ2000(date), new ForceModel().setGravity(), 1e-2);

    expect(dist(p.propagate(t), gravity.propagate(at(300)))).toBeGreaterThan(100);
  });

  it('DP54 and RK89 honour a loose tolerance differently from the 1e-9 default', () => {
    const t = at(5400);
    const gravity = () => new ForceModel().setGravity();

    for (const [type, Ctor] of [
      [PropagatorType.DP54, DormandPrince54Propagator],
      [PropagatorType.RK89, RungeKutta89Propagator],
    ] as const) {
      const loose = sat.createPropagator(date, { type, tolerance: 1e-1 }).propagate(t);
      const looseRef = new Ctor(sat.toJ2000(date), gravity(), 1e-1).propagate(at(5400));
      const tightRef = new Ctor(sat.toJ2000(date), gravity(), 1e-9).propagate(at(5400));

      expect(dist(loose, looseRef)).toBeLessThan(1e-9);
      expect(dist(loose, tightRef)).toBeGreaterThan(1e-9);
    }
  });

  it('RK89 uses the supplied force model', () => {
    const p = sat.createPropagator(date, { type: PropagatorType.RK89, forceModel: noForce });
    const ref = new RungeKutta89Propagator(sat.toJ2000(date), noForce, 1e-9);

    expect(dist(p.propagate(at(300)), ref.propagate(at(300)))).toBeLessThan(1e-9);
  });
});

describe('Satellite time variable arguments', () => {
  const sat = new Satellite({ tle1, tle2 });
  const jOf = (dt: Date) =>
    jday(dt.getUTCFullYear(), dt.getUTCMonth() + 1, dt.getUTCDate(), dt.getUTCHours(), dt.getUTCMinutes(), dt.getUTCSeconds()) +
    dt.getUTCMilliseconds() / 86400000;

  it('eci uses a supplied Julian date instead of the one derived from the date', () => {
    const later = new Date(date.getTime() + 600000);
    const viaJ = sat.eci(date, jOf(later))!;
    const direct = Sgp4.propagate(sat.satrec, (jOf(later) - sat.satrec.jdsatepoch) * 1440).position as typeof viaJ.position;

    expect(viaJ.position.x).toBeCloseTo(direct.x, 6);
    expect(viaJ.position.y).toBeCloseTo(direct.y, 6);
    expect(viaJ.position.z).toBeCloseTo(direct.z, 6);
  });

  it('a supplied gmst is kept when the Julian date is derived from the date', () => {
    const gs = new GroundStation({ lat: 35 as Degrees, lon: -100 as Degrees, alt: 0.3 as Kilometers });
    const fresh = new Date('2022-07-22T13:17:11.250Z');
    const odd = (Sgp4.gstime(jOf(fresh)) + 0.7) as GreenwichMeanSiderealTime;
    const viaDerived = sat.rae(gs, fresh, undefined, odd)!;
    const expected = ecef2rae(gs.llaAt(fresh)!, eci2ecef(sat.eci(fresh)!.position, odd));
    const natural = sat.rae(gs, fresh)!;

    expect(viaDerived.az).toBeCloseTo(expected.az, 9);
    expect(viaDerived.el).toBeCloseTo(expected.el, 9);
    expect(Math.abs(viaDerived.az - natural.az)).toBeGreaterThan(1e-3);
  });
});

describe('Satellite explicit catalog number zero stripping', () => {
  it('removes only the leading zeros and keeps zeros inside the number', () => {
    expect(new Satellite({ tle1, tle2, sccNum: '001002' }).sccNum).toBe('1002');
    expect(new Satellite({ tle1, tle2, sccNum: '00100' }).sccNum).toBe('100');
    expect(new Satellite({ tle1, tle2, sccNum: '0100' }).sccNum).toBe('100');
  });

  it('leaves a number without leading zeros unchanged', () => {
    expect(new Satellite({ tle1, tle2, sccNum: '20100' }).sccNum).toBe('20100');
    expect(new Satellite({ tle1, tle2, sccNum: '10' }).sccNum).toBe('10');
  });
});
