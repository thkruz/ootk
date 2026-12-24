import { describe, expect, it } from 'vitest';
import { EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, Vector3D } from '../../src/main';

// EME2000 to ITRF, km and km/s. Orekit 14 non-interpolating IERS 2010 transform
// with simple EOP and ERFA xys06a/era00/pom00 with independently interpolated
// finals2000A data. The two samples around the 2016 leap straddle the UTC step.
const samples = [
  {
    iso: '1980-01-06T02:34:56.125Z',
    input: [
      [7000, -1200, 2300],
      [1.25, 6.8, -2.1],
    ],
    orekit: [
      [-6363.252120201191, -3164.1108586883443, 2286.356255854623],
      [2.7755302568349114, -5.761197241140749, -2.102764145325377],
    ],
    erfa: [
      [-6363.252120189837, -3164.1108587239078, 2286.3562558370036],
      [2.775530256860483, -5.761197241120896, -2.1027641453463333],
    ],
  },
  {
    iso: '2000-01-01T12:00:00.000Z',
    input: [
      [-4000, 24500, 9300],
      [-2.4, -1, 2.8],
    ],
    orekit: [
      [-24819.24207711819, 515.6122747216783, 9299.428299608648],
      [0.585108262488671, -0.7317548060627157, 2.80009098722947],
    ],
    erfa: [
      [-24819.242077102048, 515.6122747237464, 9299.428299651601],
      [0.5851082624937283, -0.731754806063128, 2.8000909872292055],
    ],
  },
  {
    iso: '2016-12-31T23:59:59.875Z',
    input: [
      [42164, 0, 0],
      [0, 3.07466, 0],
    ],
    orekit: [
      [-7769.055390023447, -41442.00651881896, 69.0654828015738],
      [0.000016403525018631626, -0.0000033158244075366384, -0.00014442123374817996],
    ],
    erfa: [
      [-7769.055390032033, -41442.006518817245, 69.06548286231288],
      [0.000016403525025854293, -0.0000033158244087116984, -0.0001444212336992916],
    ],
  },
  {
    iso: '2017-01-01T00:00:00.125Z',
    input: [
      [4000, -42000, -800],
      [-3.1, -0.28, 0.01],
    ],
    orekit: [
      [-42017.83337118414, 3809.89353473784, -791.4480686479895],
      [0.574101748977379, 6.162487369072669, 0.004939248513626557],
    ],
    erfa: [
      [-42017.83337118353, 3809.893534745714, -791.4480686428999],
      [0.5741017489786175, 6.162487369072568, 0.004939248509156386],
    ],
  },
  {
    iso: '2024-04-09T12:34:56.789Z',
    input: [
      [-2580, -6760, -1100],
      [1, -1.5, 7.1],
    ],
    orekit: [
      [-5337.748182476694, -4883.491506763558, -1106.3250172688383],
      [-0.15092861572797142, -1.3928145049575054, 7.102267983725267],
    ],
    erfa: [
      [-5337.748182466015, -4883.491506778291, -1106.3250172553505],
      [-0.15092861571567318, -1.3928145049479603, 7.102267983727473],
    ],
  },
  {
    iso: '2026-03-07T13:45:12.250Z',
    input: [
      [0, 0, 42164],
      [3.07466, 0, 0],
    ],
    orekit: [
      [-106.00285168755325, 19.461644111069763, 42163.8622595208],
      [3.016905961086875, -0.5925577590012472, 0.007858217099039742],
    ],
    erfa: [
      [-106.00285170750364, 19.461644083756443, 42163.86225952076],
      [3.016905961085177, -0.592557758998307, 0.007858217100077756],
    ],
  },
];

const position = ([x, y, z]: number[]) => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const velocity = ([x, y, z]: number[]) =>
  new Vector3D(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);

describe('IERS 2010 with observed Earth orientation', () => {
  it.each(samples)('matches Orekit and ERFA in both directions at $iso', ({ iso, input, orekit, erfa }) => {
    const epoch = EpochUTC.fromDateTimeString(iso);
    const inertial = new J2000(epoch, position(input[0]), velocity(input[1]));
    const fixed = inertial.toITRF();

    for (const [r, v] of [orekit, erfa]) {
      const reference = new ITRF(epoch, position(r), velocity(v));
      const inverse = reference.toJ2000();
      const rotated = ITRF.rotateToJ2000(reference.position, epoch);

      expect(fixed.position.distance(reference.position)).toBeLessThan(1e-6);
      expect(fixed.velocity.distance(reference.velocity)).toBeLessThan(1e-9);
      expect(inverse.position.distance(inertial.position)).toBeLessThan(1e-6);
      expect(inverse.velocity.distance(inertial.velocity)).toBeLessThan(1e-9);
      expect(rotated.distance(inertial.position)).toBeLessThan(1e-6);
    }
  });
});
