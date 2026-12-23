import { expect, it, vi } from 'vitest';
import {
  DormandPrince54Propagator, EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond,
  RungeKutta89Propagator, Seconds, Sun, Vector3D,
} from '../../src/main';

const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00.000Z');
const day = epoch.roll(86400 as Seconds);

it('advances the J2-only orbit within 1 mm of Orekit after one day', () => {
  // EME2000, EGM96 C20, IERS 2010 simple EOP. Independent ERFA pole and Cartesian J2 control.
  const start = new J2000(
    epoch,
    new Vector3D(-5014.912859218134, 2255.9274657555065, 4067.5401002712347) as Vector3D<Kilometers>,
    new Vector3D(-3.9010329908867707, -6.449091176277113, -1.2072696513850714) as Vector3D<KilometersPerSecond>,
  );
  const force = new ForceModel().setEarthGravity(2, 0);
  const solver = new RungeKutta89Propagator(start, force);
  const reference = new Vector3D(346.0488438706563, -5808.727167835964, -3607.048566930071) as Vector3D<Kilometers>;

  expect(solver.propagate(day).position.distance(reference)).toBeLessThan(1e-6);
  expect(new RungeKutta89Propagator(start, force, undefined, { advancementOrder: 8 }).advancementOrder).toBe(8);
});

// Orekit 14 Cartesian DP853 with a 1 s cap, point gravity, 500 kg, 10 m², Cr 1.2.
// The reference used a 5 s apparent Sun table and independent circular overlap in scaled WGS84 space.
const polar = new J2000(
  epoch,
  new Vector3D(1899.155990883626, -153.696586980425, -7110.757639915566) as Vector3D<Kilometers>,
  new Vector3D(-7.045094018881473, 0.6196442220274883, -1.8712133681254546) as Vector3D<KilometersPerSecond>,
);
const reference = new Vector3D(2566.9563249786617, -212.49490448628276, -6898.220479425278) as Vector3D<Kilometers>;
const radiation = () => new ForceModel().setGravity().setSolarRadiationPressure(500, 10, 1.2);

it('resolves polar eclipse crossings in both time directions', () => {
  const solver = new RungeKutta89Propagator(polar, radiation());

  solver.propagate(epoch.roll(5554 as Seconds));
  solver.propagate(epoch.roll(21600 as Seconds));
  const end = solver.propagate(day);

  expect(end.position.distance(reference)).toBeLessThan(1e-6);
  const reverse = new RungeKutta89Propagator(end, radiation());

  expect(reverse.propagate(epoch).position.distance(polar.position)).toBeLessThan(2e-6);
});

it('refines illumination changes in the Dormand-Prince integrator', () => {
  const solver = new DormandPrince54Propagator(polar, radiation());

  solver.propagate(epoch.roll(5554 as Seconds));
  solver.propagate(epoch.roll(21600 as Seconds));
  expect(solver.propagate(day).position.distance(reference)).toBeLessThan(4e-6);
});

// BeiDou C26, seeded from the first hour of the 2021-04-28 18 GPS CODE MGEX arc.
// Orekit 14 DP853, 1 s maximum step, 5 s Sun/Moon samples, direct circular segment
// overlap in scaled WGS84 coordinates. The previous sparse output missed a 121 µm
// displacement because the 3147–3600 s trial started and ended in full sunlight.
it('resolves a grazing eclipse between fully lit outputs on the CODE C26 arc', () => {
  const t = EpochUTC.fromDateTimeString('2021-04-28T18:59:42.000Z');
  const start = new J2000(
    t,
    new Vector3D(-18891.84980730032, -8814.69118255073, -18542.98120398124) as Vector3D<Kilometers>,
    new Vector3D(-0.18174348545045405, -3.3332527138407286, 1.7735495796884493) as Vector3D<KilometersPerSecond>,
  );
  const target = new Vector3D(13560.25480346818, -9139.35179440134, 22602.911893298186) as Vector3D<Kilometers>;
  const run = (outputs: number[]) => {
    const model = new ForceModel().setEarthGravity(8, 8).setThirdBodyGravity({ sun: true, moon: true })
      .setSolarRadiationPressure(500, 10, 1.2);
    const solver = new RungeKutta89Propagator(start, model);

    for (const sec of outputs) {
      solver.propagate(t.roll(sec as Seconds));
    }

    return solver.state.position;
  };
  const sparse = run([900, 3600, 10800, 18000]);
  const split = run([900, 3347, 3600, 10800, 18000]);

  expect(sparse.distance(target)).toBeLessThan(1e-8);
  expect(sparse.distance(split)).toBeLessThan(1e-8);
});

// Nearly straight motion across the limb. Closest approach is 13 s into a 60 s
// step. The endpoints and midpoint are all sunlit, even on the grazing track.
it.each([1, -1])('checks off-center grazing without slowing a clear pass (direction %i)', (direction) => {
  const sun = new Vector3D(149597870, 0, 0) as Vector3D<Kilometers>;
  const mock = vi.spyOn(Sun, 'eciApparent').mockReturnValue(sun);

  try {
    for (const Integrator of [RungeKutta89Propagator, DormandPrince54Propagator]) {
      for (const y of [6509.25, 6510]) {
        const position = (s: number) => new Vector3D(-28000, y, (s - 13) * 7) as Vector3D<Kilometers>;
        const start = new J2000(epoch, position(0), new Vector3D(0, 0, 7 * direction) as Vector3D<KilometersPerSecond>);
        const model = new ForceModel().setSolarRadiationPressure(500, 10, 1.2);
        const stages = vi.spyOn(model, 'derivative');
        const solver = new Integrator(start, model);

        expect([0, 30, 60].map((s) => Sun.lightingRatio(position(s), sun))).toEqual([1, 1, 1]);
        expect(Sun.lightingRatio(position(13), sun) < 1).toBe(y === 6509.25);
        solver.propagate(epoch.roll(60 * direction as Seconds));
        // Only a grazing trial should retry with a one-second step.
        expect(stages.mock.calls.some(([s]) => s.epoch.difference(epoch) === direction)).toBe(y === 6509.25);
      }
    }
  } finally {
    mock.mockRestore();
  }
});
