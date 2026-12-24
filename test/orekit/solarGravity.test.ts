import { describe, expect, it } from 'vitest';
import {
  EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond, RungeKutta89Propagator,
  Seconds, ThirdBodyGravity, Vector3D,
} from '../../src/main';

// Orekit 14, GCRF, DE440 ThirdBodyAttraction, Cartesian DP853, six hours.
// Matched Earth and Sun GM (398600.4418 and 132712428000 km³/s²).
// Independently checked with direct DE440 interpolation and SciPy DOP853.
const epoch = EpochUTC.fromDateTimeString('2024-04-09T12:00:00.000Z');
const mu = 398600.4418;
const cases = [
  {
    radius: 7000, inclination: Math.PI / 3,
    acceleration: new Vector3D<number>(4.571911292787504e-10, 2.421073853595271e-10, 1.0494621832764044e-10),
    position: new Vector3D<number>(-1914.161456910882, -3366.6011418693342, -5831.121395398719),
    velocity: new Vector3D<number>(7.258441122827473, -1.0317416496332779, -1.7870269283988816),
    mm: 0.3, umPerSec: 0.3,
  },
  {
    radius: 26560, inclination: Math.PI / 3,
    acceleration: new Vector3D<number>(1.7349891428549338e-9, 9.18842985994099e-10, 3.9829060345995445e-10),
    position: new Vector3D<number>(-26558.787376095508, -118.35121427500114, -205.015147084243),
    velocity: new Vector3D<number>(0.03454273440121179, -1.936918890363239, -3.3548289236496553),
    mm: 2, umPerSec: 0.4,
  },
  {
    radius: 42164, inclination: 0,
    acceleration: new Vector3D<number>(2.754644082495045e-9, 1.458939913716037e-9, 6.324062625532259e-10),
    position: new Vector3D<number>(-180.97225406771898, 42164.00296489141, 0.11394140808561268),
    velocity: new Vector3D<number>(-3.0745823436111364, -0.013204159121614921, 6.620223183357876e-6),
    mm: 10, umPerSec: 1,
  },
];

describe('Geometric solar gravity', () => {
  it.each(cases)('matches the solar tide and six-hour arc at $radius km', (reference) => {
    const { radius, inclination } = reference;
    const speed = Math.sqrt(mu / radius);
    const initial = new J2000(
      epoch,
      new Vector3D(radius, 0, 0) as Vector3D<Kilometers>,
      new Vector3D(0, speed * Math.cos(inclination), speed * Math.sin(inclination)) as Vector3D<KilometersPerSecond>,
    );
    const tide = new ThirdBodyGravity(false, true).acceleration(initial);
    const model = new ForceModel().setGravity(mu).setThirdBodyGravity({ sun: true });
    const solver = new RungeKutta89Propagator(initial, model, 1e-12);
    const result = solver.propagate(epoch.roll(21600 as Seconds));

    expect(tide.distance(reference.acceleration)).toBeLessThan(3e-14);
    expect(reference.position.distance(result.position)).toBeLessThan(reference.mm * 1e-6);
    expect(reference.velocity.distance(result.velocity)).toBeLessThan(reference.umPerSec * 1e-9);
  });
});
