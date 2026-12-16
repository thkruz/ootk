/**
 * @file Mutation-strengthening tests for GoodingIOD.
 * Truth comes from the Kepler propagator that generated the synthetic observations.
 */
import { ClassicalElements, DEG2RAD, Degrees, Kilometers, Radians, Vector3D } from '@src/main';
import { GroundStation } from '../../objects/GroundStation';
import { RadecTopocentric } from '@src/observation';
import { ObservationOptical } from '@src/observation/ObservationOptical';
import { GoodingIOD } from '@src/orbit-determination';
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

  it('reports an ill-conditioned Jacobian for absurdly large guesses', () => {
    expect(() => new GoodingIOD().solve(geo.obs[0], geo.obs[1], geo.obs[2], 1e9 as Kilometers, 1e9 as Kilometers))
      .toThrow('Jacobian determinant is near zero - system is ill-conditioned');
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
    expect(msg).toMatch(/^Gooding IOD failed to converge after 100 iterations/u);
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

  it.each([0.002, 0.005])('slowly converging noisy arc (RA error %f rad) finishes on the Halley iterations', (noise) => {
    const o = noisy(noise);
    const state = new GoodingIOD().solve(o[0], o[1], o[2], 38_000 as Kilometers, 38_000 as Kilometers);

    // the returned point at t2 lies on the second line of sight, to the solver tolerance
    expect(losResidual(state, o[1])).toBeLessThan(1e-8);
  });

  it('reports non-convergence for an inconsistent arc after the Halley phase', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const o = noisy(0.008);

    expect(() => new GoodingIOD().solve(o[0], o[1], o[2], 38_000 as Kilometers, 38_000 as Kilometers))
      .toThrow(/failed to converge after 100 iterations/u);
    const iterLine = warn.mock.calls.map((c) => String(c[0])).find((l) => l.includes('Iterations'));

    warn.mockRestore();
    expect(iterLine).toBe('  Iterations: 100/100');
  });
});
