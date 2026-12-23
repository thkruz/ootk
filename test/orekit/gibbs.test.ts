import { describe, expect, it } from 'vitest';
import { EpochUTC, GibbsIOD, Kilometers, Seconds, Vector3D } from '../../src/main';

const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const solver = new GibbsIOD(398600.4415);
const position = (x: number, y: number, z: number) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);

describe('Gibbs orbit determination', () => {
  // At -0.0625, 0 and +0.078125 s, even conversion to metres changes the fitted conic.
  // Reference velocities are from the original Gibbs equations evaluated at 70 digits
  // on the binary64 positions in km. Orekit 14 IodGibbs uses SI inputs.
  it('retains the small area of an inclined GEO arc', () => {
    const { velocity } = solver.solve(
      position(3358.100592944866, 34102.472899406406, 24512.312943602734),
      position(3357.984765542851, 34102.39108720397, 24512.44284670428),
      position(3357.839981192022, 34102.28882095251, 24512.605224863575),
      epoch, epoch.roll(0.078125 as Seconds),
    );
    const reference = new Vector3D<number>(-1.8532360955157468, -1.3089988733026898, 2.0784422942601593);

    expect(reference.distance(velocity)).toBeLessThan(1e-9);
  });

  it('preserves radial changes even when the three LEO radii round to 7000 km', () => {
    const { velocity } = solver.solve(
      position(5308.840543157562, 4562.478721849179, 0),
      position(5308.533131933557, 4562.836397150757, 0),
      position(5308.148834016119, 4563.283462150179, 0),
      epoch, epoch.roll(0.078125 as Seconds),
    );
    const reference = new Vector3D<number>(-4.918772337714914, 5.722639089037122, 0);

    expect(reference.distance(velocity)).toBeLessThan(1e-10);
  });

  it('agrees with Orekit 14 IodGibbs over a 576 s eccentric arc', () => {
    const { velocity } = solver.solve(
      position(-14034.765843234503, -9937.095275335467, 15718.978573997245),
      position(-14578.125944933343, -10894.652628033433, 15817.024443783046),
      position(-15219.298356971021, -12063.090592506996, 15898.402124306389),
      epoch, epoch.roll(320 as Seconds),
    );
    const orekit = new Vector3D<number>(-2.068287943413425, -3.700648190213777, 0.323544383940116);

    expect(orekit.distance(velocity)).toBeLessThan(1e-11);
  });
});
