/**
 * @file Mutation-strengthening tests for GoodingIOD.
 * Truth comes from the Kepler propagator that generated the synthetic observations.
 */
import { ClassicalElements, DEG2RAD, Degrees, Kilometers, Radians, Vector3D } from '@src/main';
import { GroundStation } from '../../objects/GroundStation';
import { RadecTopocentric } from '@src/observation';
import { ObservationOptical } from '@src/observation/ObservationOptical';
import { GoodingIOD, LambertIOD } from '@src/orbit-determination';
import { OrbitDeterminationError } from '@src/errors';
import { KeplerPropagator } from '@src/propagator/KeplerPropagator';
import { EpochUTC } from '@src/time';

function scenario(sma: number, ecc: number, incDeg: number, epochs: string[], lat = 41.75, lon = -70.54) {
  const prop = new KeplerPropagator(new ClassicalElements({
    epoch: EpochUTC.fromDateTimeString(epochs[0]),
    semimajorAxis: sma as Kilometers,
    eccentricity: ecc,
    inclination: incDeg * DEG2RAD as Radians,
    argPerigee: 0 as Radians,
    rightAscension: 43 * DEG2RAD as Radians,
    trueAnomaly: 0 as Radians,
  }));
  const sensor = new GroundStation({ lat: lat as Degrees, lon: lon as Degrees, alt: 0.1 as Kilometers });
  const ts = epochs.map((e) => EpochUTC.fromDateTimeString(e));
  const truth = ts.map((t) => prop.propagate(t));
  const sites = ts.map((t) => sensor.toJ2000(t.toDateTime()));
  const obs = ts.map((t, i) => new ObservationOptical(sites[i], RadecTopocentric.fromStateVector(truth[i], sites[i])));
  const range = (i: number) => truth[i].position.subtract(sites[i].position).magnitude();

  return { obs, truth, range, ts };
}

describe('GoodingIOD mutation: accuracy and outputs', () => {
  it.each([
    [42_164, 0.001, 3.4],
    [26_560, 0.1, 120],
  ])('keeps all three ranges consistent on a 4.5 second arc at a = %i km', (a, e, i) => {
    const { obs, truth, range } = scenario(a, e, i, ['2025-11-22T02:00:00.000Z', '2025-11-22T02:00:02.000Z', '2025-11-22T02:00:04.500Z']);
    const iod = new GoodingIOD();
    const state = iod.solve(obs[0], obs[1], obs[2], range(0) * 1.01 as Kilometers, range(2) * 0.99 as Kilometers);

    // Range is weakly constrained by just 4.5 s of angles. A mixed iterate
    // previously produced velocity errors above 1 km/s on both orbits.
    expect(state.velocity.distance(truth[1].velocity)).toBeLessThan(5e-4);
    expect(state.position.distance(truth[1].position)).toBeLessThan(0.1);
  });

  const geo = scenario(42_164, 0.0001, 4.5, ['2025-11-22T02:00:00.000Z', '2025-11-22T02:05:00.000Z', '2025-11-22T02:10:00.000Z']);

  it('returns the state at the middle epoch and recovers it closely', () => {
    const iod = new GoodingIOD();
    const state = iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers);

    expect(state.epoch.posix).toBeCloseTo(geo.ts[1].posix, 6);
    expect(state.position.distance(geo.truth[1].position)).toBeLessThan(1);
    expect(state.velocity.distance(geo.truth[1].velocity)).toBeLessThan(2e-3);
  });

  it('range accessors give the true slant ranges in km', () => {
    const iod = new GoodingIOD();

    iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers);
    expect(Math.abs(iod.getRange1() - geo.range(0))).toBeLessThan(1);
    expect(Math.abs(iod.getRange2() - geo.range(1))).toBeLessThan(1);
    expect(Math.abs(iod.getRange3() - geo.range(2))).toBeLessThan(1);
  });

  it('converges with unequal guesses in either order (normalizing radius is the larger)', () => {
    for (const [r1, r3] of [[36_000, 41_000], [41_000, 36_000]]) {
      const iod = new GoodingIOD();
      const state = iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2], r1 as Kilometers, r3 as Kilometers);

      expect(state.position.distance(geo.truth[1].position)).toBeLessThan(1);
      expect(Math.abs(iod.getRange1() - geo.range(0))).toBeLessThan(1);
      expect(Math.abs(iod.getRange3() - geo.range(2))).toBeLessThan(1);
    }
  });

  it('solve() equals estimate() with the same guesses', () => {
    const a = new GoodingIOD().estimate(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_500 as Kilometers);
    const b = new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_500 as Kilometers);

    expect(a.position.distance(b.position)).toBe(0);
    expect(a.velocity.distance(b.velocity)).toBe(0);
  });

  it('seeds missing guesses from Gauss IOD', () => {
    const iod = new GoodingIOD();
    const state = iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2]);

    expect(state.position.distance(geo.truth[1].position)).toBeLessThan(5);
    expect(Math.abs(iod.getRange2() - geo.range(1))).toBeLessThan(5);
  });

  it('uses a supplied guess for one range and Gauss for the other', () => {
    const iod = new GoodingIOD();
    const state = iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, null);

    expect(state.position.distance(geo.truth[1].position)).toBeLessThan(5);
  });

  it('uses the given mu', () => {
    const iod = new GoodingIOD(398_600.4418);
    const state = iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers);

    expect(state.velocity.distance(geo.truth[1].velocity)).toBeLessThan(2e-3);
  });

  it('LEO tracking arc', () => {
    const leo = scenario(7_200, 0.01, 45, ['2025-01-01T00:00:00.000Z', '2025-01-01T00:00:20.000Z', '2025-01-01T00:00:40.000Z'], 40, -75);
    const iod = new GoodingIOD();
    const state = iod.estimate(leo.obs[0], leo.obs[1], leo.obs[2], 7_000 as Kilometers, 7_300 as Kilometers);

    expect(Math.abs(iod.getRange1() - leo.range(0))).toBeLessThan(5);
    expect(Math.abs(iod.getRange3() - leo.range(2))).toBeLessThan(5);
    expect(state.position.distance(leo.truth[1].position)).toBeLessThan(5);
  });

  it('throws a Gooding error with diagnostics when the range problem does not converge', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let caught: unknown;

    try {
      new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers, 3);
    } catch (e) {
      caught = e;
    }
    const lines = warn.mock.calls.map((c) => String(c[0]));

    warn.mockRestore();

    expect(caught).toBeInstanceOf(OrbitDeterminationError);
    expect((caught as OrbitDeterminationError).algorithm).toBe('Gooding');
    expect((caught as Error).message).toBe(
      'Gooding IOD failed to converge after 100 iterations. Try different initial range estimates or check observation quality.',
    );
    expect(lines[0]).toBe('Gooding IOD convergence diagnostics:');
    expect(lines.some((l) => l.includes('Iterations: 100/100'))).toBe(true);
    expect(lines.some((l) => l.includes('Target tolerance: 1.000e-14'))).toBe(true);
    expect(lines.some((l) => l.includes('rho1:') && l.includes('km'))).toBe(true);
    expect(lines.some((l) => l.includes('rho2:'))).toBe(true);
    expect(lines.some((l) => l.includes('rho3:'))).toBe(true);
    expect(lines.some((l) => l.includes('Final residual:'))).toBe(true);
  });

  it('does not warn when it converges', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers);
    const n = warn.mock.calls.length;

    warn.mockRestore();
    expect(n).toBe(0);
  });

  it('reports an ill-conditioned Jacobian when the predicted middle point does not depend on the ranges', () => {
    // a constant prediction off line of sight 2: zero derivatives, so a singular Jacobian
    const spy = vi.spyOn(GoodingIOD.prototype as unknown as { getPositionOnLoS2_: () => Vector3D }, 'getPositionOnLoS2_')
      .mockReturnValue(new Vector3D(0.3, 0.2, 0.1));

    expect(() => new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers))
      .toThrow('Jacobian determinant is near zero - system is ill-conditioned');
    spy.mockRestore();
  });

  it('turns an integrator failure on absurdly large guesses into a Gooding error', () => {
    let err: unknown = null;

    try {
      new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 1e9 as Kilometers, 1e9 as Kilometers);
    } catch (e) {
      err = e;
    }
    expect(err).toBeInstanceOf(OrbitDeterminationError);
    expect((err as OrbitDeterminationError).algorithm).toBe('Gooding');
    expect((err as Error).message).toMatch(/could not propagate the transfer orbit/u);
  });

  it('rejects an impossible multi-revolution request', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    expect(() => new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 38_000 as Kilometers, 38_000 as Kilometers, 3))
      .toThrow(/failed to converge/u);
    warn.mockRestore();
  });

  it('does not accept a degenerate Gauss start (three identical observations)', () => {
    let caught: unknown;

    try {
      new GoodingIOD().estimate(geo.obs[0], geo.obs[0], geo.obs[0]);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(OrbitDeterminationError);
    expect((caught as OrbitDeterminationError).algorithm).toBe('Gooding');
  });

  it('supplied guesses never consult Gauss IOD (degenerate observations fail in the range solver instead)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let msg = '';

    try {
      new GoodingIOD().estimate(geo.obs[0], geo.obs[0], geo.obs[0], 38_000 as Kilometers, 38_000 as Kilometers);
    } catch (e) {
      msg = (e as Error).message;
    }
    warn.mockRestore();
    expect(msg).toMatch(/^Degenerate geometry/u);
  });

  it('a one-sided guess still consults Gauss for the missing range', () => {
    for (const [a, b] of [[null, 38_000], [38_000, null]]) {
      let msg = '';

      try {
        new GoodingIOD().estimate(geo.obs[0], geo.obs[0], geo.obs[0], a as Kilometers | null, b as Kilometers | null);
      } catch (e) {
        msg = (e as Error).message;
      }
      expect(msg).toBe('Gauss IOD failed to provide initial estimate for Gooding IOD');
    }
  });

  it('recovers from guesses too small for a Lambert solution (reseeds from the lines of sight)', () => {
    const iod = new GoodingIOD();
    const state = iod.estimate(geo.obs[0], geo.obs[1], geo.obs[2], 1 as Kilometers, 1 as Kilometers);

    expect(state.position.distance(geo.truth[1].position)).toBeLessThan(5);
    expect(Math.abs(iod.getRange2() - geo.range(1))).toBeLessThan(5);
  });

  /** GEO arc whose middle right ascension is off by [noise] rad, so no unperturbed orbit exists. */
  const noisy = (noise: number) => {
    const prop = new KeplerPropagator(new ClassicalElements({
      epoch: geo.ts[0],
      semimajorAxis: 42_164 as Kilometers,
      eccentricity: 0.0001,
      inclination: 4.5 * DEG2RAD as Radians,
      argPerigee: 0 as Radians,
      rightAscension: 43 * DEG2RAD as Radians,
      trueAnomaly: 0 as Radians,
    }));
    const sensor = new GroundStation({ lat: 41.75 as Degrees, lon: -70.54 as Degrees, alt: 0.1 as Kilometers });

    return geo.ts.map((t, i) => {
      const site = sensor.toJ2000(t.toDateTime());
      const rd = RadecTopocentric.fromStateVector(prop.propagate(t), site);
      const ra = (rd.rightAscension + (i === 1 ? noise : 0)) as Radians;

      return new ObservationOptical(site, new RadecTopocentric(rd.epoch, ra, rd.declination, rd.range));
    });
  };
  const losResidual = (state: { position: Vector3D<Kilometers> }, o: ObservationOptical) => {
    const c = state.position.subtract(o.site.position).normalize();

    return c.cross(o.observation.lineOfSight() as Vector3D<Kilometers>).magnitude();
  };

  it.each([0.002, 0.02])('noisy arc (RA error %f rad) converges to a point on line of sight 2', (noise) => {
    const o = noisy(noise);
    const state = new GoodingIOD().solve(o[0], o[1], o[2], 38_000 as Kilometers, 38_000 as Kilometers);

    // the returned point at t2 lies on the second line of sight, to the solver tolerance
    expect(losResidual(state, o[1])).toBeLessThan(1e-8);
  });

  it('reports non-convergence after the Halley phase when the residual never settles', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const o = noisy(0.002);
    const real = LambertIOD.solve.bind(LambertIOD);
    let calls = 0;

    // 1e-8 relative jitter on the transverse velocity: far below any physical effect, far above the 1e-14 criterion
    const lambert = vi.spyOn(LambertIOD, 'solve').mockImplementation((...a: Parameters<typeof LambertIOD.solve>) => {
      calls++;
      const ok = real(...a);

      a[5][1] *= 1 + 1e-8 * Math.sin(1.7 * calls * calls);

      return ok;
    });

    expect(() => new GoodingIOD().solve(o[0], o[1], o[2], 38_000 as Kilometers, 38_000 as Kilometers))
      .toThrow(/failed to converge after 100 iterations/u);
    const iterLine = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes('Iterations'));

    warn.mockRestore();
    lambert.mockRestore();
    expect(iterLine).toBe('  Iterations: 100/100');
  });
});

/**
 * Round e: Lambert-failure paths (forced by a spy on the inner Lambert solve), long-way rejection and diagnostics.
 */
describe('GoodingIOD mutation round e: injected Lambert failures', () => {
  const geo = scenario(42_164, 0.0001, 4.5, ['2025-11-22T02:00:00.000Z', '2025-11-22T02:05:00.000Z', '2025-11-22T02:10:00.000Z']);
  const R = 38_000 as Kilometers;

  afterEach(() => {
    vi.restoreAllMocks();
  });

  /** Fail the n-th (1-based) Lambert call, pass the rest through; returns the message the solver threw. */
  const failCall = (n: number, run: () => unknown, jitter = 0) => {
    vi.restoreAllMocks();
    const real = LambertIOD.solve.bind(LambertIOD);
    let calls = 0;

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.spyOn(LambertIOD, 'solve').mockImplementation((...a: Parameters<typeof LambertIOD.solve>) => {
      calls++;

      if (calls === n) {
        return false;
      }
      const ok = real(...a);

      if (jitter) {
        a[5][1] *= 1 + jitter * Math.sin(1.7 * calls * calls);
      }

      return ok;
    });
    try {
      run();
    } catch (e) {
      return { message: (e as Error).message, algorithm: (e as OrbitDeterminationError).algorithm, calls };
    }

    return { message: '', algorithm: '', calls };
  };

  it.each([
    [2, 'Lambert solver failed during derivative computation (x-dx)'],
    [3, 'Lambert solver failed during derivative computation (x+dx)'],
    [4, 'Lambert solver failed during derivative computation (y-dy)'],
    [5, 'Lambert solver failed during derivative computation (y+dy)'],
  ])('a Lambert failure on call %i of the first iteration throws a Gooding error', (n, msg) => {
    const r = failCall(n, () => new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], R, R));

    expect(r.message).toBe(msg);
    expect(r.algorithm).toBe('Gooding');
  });

  /** GEO arc whose middle right ascension is off by 0.002 rad. With jitter on the Lambert output it never settles and runs the Halley phase. */
  const noisyArc = () => {
    const prop = new KeplerPropagator(new ClassicalElements({
      epoch: geo.ts[0],
      semimajorAxis: 42_164 as Kilometers,
      eccentricity: 0.0001,
      inclination: 4.5 * DEG2RAD as Radians,
      argPerigee: 0 as Radians,
      rightAscension: 43 * DEG2RAD as Radians,
      trueAnomaly: 0 as Radians,
    }));
    const sensor = new GroundStation({ lat: 41.75 as Degrees, lon: -70.54 as Degrees, alt: 0.1 as Kilometers });

    return geo.ts.map((t, i) => {
      const site = sensor.toJ2000(t.toDateTime());
      const rd = RadecTopocentric.fromStateVector(prop.propagate(t), site);

      return new ObservationOptical(site, new RadecTopocentric(rd.epoch, (rd.rightAscension + (i === 1 ? 0.002 : 0)) as Radians, rd.declination, rd.range));
    });
  };

  it('Halley iterations evaluate two more Lambert solutions, and their failures are reported', () => {
    const o = noisyArc();
    const run = () => new GoodingIOD().solve(o[0], o[1], o[2], R, R);
    const total = failCall(1e9, run, 1e-8).calls;

    // 50 Newton iterations of 5 Lambert calls, 50 Halley ones of 7: the last two calls are the cross terms
    expect(total).toBe(600);
    const a = failCall(total - 1, run, 1e-8);
    const b = failCall(total, run, 1e-8);

    expect(a.message).toBe('Lambert solver failed during Halley derivative computation (x+dx, y+dy)');
    expect(b.message).toBe('Lambert solver failed during Halley derivative computation (x-dx, y-dy)');
    expect(a.algorithm).toBe('Gooding');
    expect(b.algorithm).toBe('Gooding');
  });

  it('a failed Lambert solution reseeds both ranges at the closest approach of the two lines of sight', () => {
    // observers at two distant stations: well-separated, converging lines of sight with positive closest-approach ranges
    const stationA = new GroundStation({ lat: 41.75 as Degrees, lon: -70.54 as Degrees, alt: 0.1 as Kilometers });
    const stationB = new GroundStation({ lat: -20 as Degrees, lon: 120 as Degrees, alt: 0.1 as Kilometers });
    const sites = [stationA, stationA, stationB].map((st, i) => st.toJ2000(geo.ts[i].toDateTime()));
    const o = sites.map((site, i) => new ObservationOptical(site, RadecTopocentric.fromStateVector(geo.truth[i], site)));
    const real = LambertIOD.solve.bind(LambertIOD);
    const args: number[][] = [];

    vi.spyOn(LambertIOD, 'solve').mockImplementation((...a: Parameters<typeof LambertIOD.solve>) => {
      args.push([a[0], a[1]]);

      return args.length === 1 ? false : real(...a);
    });
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    let state: { position: Vector3D<Kilometers> } | null = null;

    try {
      state = new GoodingIOD().solve(o[0], o[1], o[2], 30_000 as Kilometers, 41_000 as Kilometers);
    } catch {
      // only the reseed is asserted below
    }

    // closest approach of the lines s1 + a e1 and s3 + b e3 (least squares), in units of the normalizing radius (the larger guess)
    const norm = 41_000;
    const e1 = o[0].observation.lineOfSight() as Vector3D<Kilometers>;
    const e3 = o[2].observation.lineOfSight() as Vector3D<Kilometers>;
    const w = o[2].site.position.subtract(o[0].site.position);
    const c = e1.dot(e3);
    const a = (w.dot(e1) - c * w.dot(e3)) / (1 - c * c);
    const b = (c * w.dot(e1) - w.dot(e3)) / (1 - c * c);

    expect(a).toBeGreaterThan(0);
    expect(b).toBeGreaterThan(0);
    expect(args[1][0]).toBeCloseTo(o[0].site.position.add(e1.scale(a) as Vector3D<Kilometers>).magnitude() / norm, 9);
    expect(args[1][1]).toBeCloseTo(o[2].site.position.add(e3.scale(b) as Vector3D<Kilometers>).magnitude() / norm, 9);
    expect(args[0][0]).not.toBeCloseTo(args[1][0], 2);
    if (state) {
      expect(state.position.distance(geo.truth[1].position)).toBeLessThan(5);
    }
  });

  it('the Jacobian failure is a Gooding error', () => {
    let algorithm = '';

    try {
      new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 1e9 as Kilometers, 1e9 as Kilometers);
    } catch (e) {
      algorithm = (e as OrbitDeterminationError).algorithm ?? '';
    }
    expect(algorithm).toBe('Gooding');
  });

  it('diagnostics report the ranges in kilometers (normalized range times the normalizing radius)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);

    // jittered Lambert output: the iteration never settles, the ranges stay near the true slant ranges
    const real = LambertIOD.solve.bind(LambertIOD);
    let calls = 0;

    vi.spyOn(LambertIOD, 'solve').mockImplementation((...a: Parameters<typeof LambertIOD.solve>) => {
      calls++;
      const ok = real(...a);

      a[5][1] *= 1 + 1e-8 * Math.sin(1.7 * calls * calls);

      return ok;
    });
    expect(() => new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], R, R)).toThrow(/failed to converge/u);
    const lines = warn.mock.calls.map((c) => String(c[0]));
    const km = (key: string) => Number((/ (\d+\.\d{2}) km$/u).exec(lines.find((l) => l.startsWith(`  ${key}:`)) ?? '')?.[1]);

    expect(lines.filter((l) => (/^ {2}rho[123]: \d+\.\d{2} km$/u).test(l))).toHaveLength(3);
    expect(Math.abs(km('rho1') - geo.range(0))).toBeLessThan(50);
    expect(Math.abs(km('rho2') - geo.range(1))).toBeLessThan(50);
    expect(Math.abs(km('rho3') - geo.range(2))).toBeLessThan(50);
  });

  it('the long-way transfer is not the short-way solution of a short prograde arc', () => {
    const t0 = Date.UTC(2025, 0, 1);
    const iso = (s: number) => new Date(t0 + s * 1000).toISOString();
    const leo = scenario(7_000, 0.001, 51, [iso(0), iso(300), iso(600)], 40, -75);
    const short = new GoodingIOD().solve(leo.obs[0], leo.obs[1], leo.obs[2], leo.range(0) as Kilometers, leo.range(2) as Kilometers, 0, true);

    expect(short.position.distance(leo.truth[1].position)).toBeLessThan(0.1);

    let longWay: { position: Vector3D<Kilometers> } | null;

    try {
      longWay = new GoodingIOD().solve(leo.obs[0], leo.obs[1], leo.obs[2], leo.range(0) as Kilometers, leo.range(2) as Kilometers, 0, false);
    } catch {
      longWay = null; // a retrograde 2pi-theta transfer may legitimately fail to converge
    }
    if (longWay) {
      expect(longWay.position.distance(leo.truth[1].position)).toBeGreaterThan(100);
    }
  });
});
