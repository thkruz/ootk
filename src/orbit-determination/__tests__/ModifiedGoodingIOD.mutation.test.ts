import { ClassicalElements, DEG2RAD, Degrees, J2000, Kilometers, KilometersPerSecond, Radians, Seconds, Vector3D } from '@src/main';
import { GroundStation } from '../../objects/GroundStation';
import { RadecTopocentric } from '@src/observation';
import { ObservationOptical } from '@src/observation/ObservationOptical';
import { GoodingIOD } from '@src/orbit-determination/GoodingIOD';
import { ModifiedGoodingIOD } from '@src/orbit-determination';
import { OrbitDeterminationError } from '../../errors';
import { KeplerPropagator } from '@src/propagator/KeplerPropagator';
import { EpochUTC } from '@src/time';

const t0 = EpochUTC.fromDateTimeString('2025-11-22T02:00:00.000Z');
const truth = new KeplerPropagator(new ClassicalElements({
  epoch: t0,
  semimajorAxis: 42_164 as Kilometers,
  eccentricity: 0.0001,
  inclination: 4.5 * DEG2RAD as Radians,
  argPerigee: 0 as Radians,
  rightAscension: 43 * DEG2RAD as Radians,
  trueAnomaly: 0 as Radians,
}));
const sensor = new GroundStation({ lat: 41.75 as Degrees, lon: -70.54 as Degrees, alt: 0.1 as Kilometers });

const obsAt = (minutes: number): ObservationOptical => {
  const t = new EpochUTC((t0.posix + minutes * 60) as Seconds);
  const site = sensor.toJ2000(t.toDateTime());

  return new ObservationOptical(site, RadecTopocentric.fromStateVector(truth.propagate(t), site));
};

// The Gooding seed is now near exact, so the simplex has nothing to improve. Tests that need the
// simplex to do real work run it from a deliberately displaced seed (30 km, 2 m/s off the truth).
const withPerturbedSeed = <T>(fn: () => T): T => {
  const original = GoodingIOD.prototype.estimate;
  const spy = vi.spyOn(GoodingIOD.prototype, 'estimate').mockImplementation(function (this: GoodingIOD, ...args: Parameters<GoodingIOD['estimate']>) {
    const seed = original.apply(this, args);

    return new J2000(
      seed.epoch,
      seed.position.add(new Vector3D(30 as Kilometers, -20 as Kilometers, 10 as Kilometers)),
      seed.velocity.add(new Vector3D(0.002 as KilometersPerSecond, -0.001 as KilometersPerSecond, 0.001 as KilometersPerSecond)),
    );
  });

  try {
    return fn();
  } finally {
    spy.mockRestore();
  }
};

describe('ModifiedGoodingIOD recovers a known GEO orbit from angles only', () => {
  const obs = [0, 5, 10].map(obsAt);

  it('the solution at the middle observation epoch is within 5 km and 5 m/s of the truth', () => {
    const sol = new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers);
    const ref = truth.propagate(sol.epoch);

    expect(Math.abs(sol.epoch.posix - (t0.posix + 300))).toBeLessThan(1e-6);
    expect(sol.position.subtract(ref.position).magnitude()).toBeLessThan(5);
    expect(sol.velocity.subtract(ref.velocity).magnitude()).toBeLessThan(0.005);
  });

  it('the recovered orbit has the right size and plane', () => {
    const sol = new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers);
    const el = sol.toClassicalElements();

    expect(el.semimajorAxis).toBeGreaterThan(42_164 - 100);
    expect(el.semimajorAxis).toBeLessThan(42_164 + 100);
    expect(el.inclinationDegrees).toBeCloseTo(4.5, 0);
  });

  it('fewer than three observations (zero, one, two) are rejected with OrbitDeterminationError', () => {
    const iod = new ModifiedGoodingIOD();

    expect(() => iod.solve([])).toThrow(OrbitDeterminationError);
    expect(() => iod.solve([obs[0]])).toThrow(/At least 3 observations/u);
    expect(() => iod.solve([obs[0], obs[1]])).toThrow(/At least 3 observations/u);
    try {
      iod.solve([obs[0], obs[1]]);
      expect.unreachable('should throw');
    } catch (e) {
      expect((e as OrbitDeterminationError).algorithm).toBe('ModifiedGooding');
      expect((e as Error).message).toBe('At least 3 observations required for Gooding IOD');
    }
  });

  it('a larger observation set (five, middle index 2) is accepted and still recovers the orbit', () => {
    const five = [0, 3, 6, 9, 12].map(obsAt);
    const sol = new ModifiedGoodingIOD().solve(five, 42_000 as Kilometers, 42_000 as Kilometers);

    expect(Math.abs(sol.epoch.posix - (t0.posix + 360))).toBeLessThan(1e-6);
    expect(sol.position.subtract(truth.propagate(sol.epoch).position).magnitude()).toBeLessThan(5);
  });

  it('a custom mu changes the dynamics and therefore the solution', () => {
    const a = new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers);
    const b = new ModifiedGoodingIOD(398_600.4418 * 0.9).solve(obs, 42_000 as Kilometers, 42_000 as Kilometers);

    expect(a.velocity.subtract(b.velocity).magnitude()).toBeGreaterThan(1e-4);
  });

  it('maxIter bounds the work: one iteration cannot reach the accuracy of the full run', () => {
    const full = withPerturbedSeed(() => new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers));
    const one = withPerturbedSeed(() => new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers, { maxIter: 1 }));
    const err = (s: typeof full) => s.position.subtract(truth.propagate(s.epoch).position).magnitude();

    expect(err(one)).toBeGreaterThanOrEqual(err(full));
  });

  it('passes the range guesses, nRev and direction through to the Gooding estimate', () => {
    const spy = vi.spyOn(GoodingIOD.prototype, 'estimate');

    // only the arguments handed to Gooding matter here; later stages may fail for a wrong direction
    try {
      new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_100 as Kilometers, { maxIter: 1, nRev: 0, direction: false });
    } catch { /* ignored */ }
    try {
      new ModifiedGoodingIOD().solve(obs, undefined, undefined, { maxIter: 1 });
    } catch { /* ignored */ }
    const [withGuess, withoutGuess] = spy.mock.calls;

    spy.mockRestore();
    expect(withGuess.slice(3)).toEqual([42_000, 42_100, 0, false]);
    expect(withoutGuess.slice(3)).toEqual([null, null, 0, true]);
  });

  it('prints nothing by default and one line per simplex iteration with printIter', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);

    new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers, { maxIter: 3 });
    const quiet = spy.mock.calls.length;

    spy.mockClear();
    new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers, { maxIter: 3, printIter: true });
    const loud = spy.mock.calls.length;

    spy.mockRestore();
    expect(quiet).toBe(0);
    expect(loud).toBeGreaterThan(0);
    expect(loud).toBeLessThanOrEqual(4);
  });

  it('the default options (no options argument) are the documented ones: converged, silent', () => {
    const spy = vi.spyOn(console, 'log').mockImplementation(() => undefined);
    const sol = new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers);
    const n = spy.mock.calls.length;

    spy.mockRestore();
    expect(n).toBe(0);
    expect(sol.position.subtract(truth.propagate(sol.epoch).position).magnitude()).toBeLessThan(5);
  });

  it('a tight tolerance is at least as accurate as a loose one', () => {
    const err = (s: ReturnType<ModifiedGoodingIOD['solve']>) => s.position.subtract(truth.propagate(s.epoch).position).magnitude();
    const loose = withPerturbedSeed(() => new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers, { tolerance: 10 }));
    const tight = withPerturbedSeed(() => new ModifiedGoodingIOD().solve(obs, 42_000 as Kilometers, 42_000 as Kilometers, { tolerance: 1e-9 }));

    // a tolerance of 10 stops on the displaced seed (about 27 km off); 1e-9 converges to about 3.8 km
    expect(err(tight)).toBeLessThan(err(loose) - 10);
  });
});
