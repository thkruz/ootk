import { describe, expect, it } from 'vitest';
import { Earth, EpochUTC, J2000, Kilometers, KilometersPerSecond, TEME, Vector3D } from '../../src/main';

// Each direction starts from these same vectors. Velocities are rotated as vectors, without frame rates.
const position = new Vector3D(7000 as Kilometers, -1200 as Kilometers, 2300 as Kilometers);
const velocity = new Vector3D(1.25 as KilometersPerSecond, 6.8 as KilometersPerSecond, -2.1 as KilometersPerSecond);

// ERFA rz(eqeq94, pnm80) and Orekit 14 EME2000/TEME transformVector, no EOP.
// Orekit omits the complementary terms before 1997. OOTK uses ERFA's continuous convention.
const cases = [
  {
    date: '1980-01-06T00:00:00Z',
    erfa: [
      [6999.053960953085, -1231.1874367339587, 2286.355428907626],
      [1.2762673085528171, 6.794266550310438, -2.102756238952112],
      [7000.779943053555, -1168.8092779097253, 2313.647566249274],
      [1.2237019864068293, 6.805615868250118, -2.0972949488057564],
    ],
  },
  {
    date: '2000-01-01T12:00:00Z',
    erfa: [
      [7000.061738495372, -1199.9356887781364, 2299.845647005401],
      [1.2499436828569197, 6.799941198678907, -2.100223912871042],
      [6999.938257361102, -1200.064315543261, 2300.154349536594],
      [1.250056311130606, 6.800058795053599, -2.0997760839710344],
    ],
    ore: [
      [7000.06173837475, -1199.9356887577264, 2299.845647383181],
      [1.2499436829670367, 6.799941198660311, -2.1002239128657076],
      [6999.938257481737, -1200.0643155636608, 2300.15434915882],
      [1.2500563110205007, 6.8000587950721885, -2.0997760839763733],
    ],
  },
  {
    date: '2016-12-31T23:59:59Z',
    erfa: [
      [7000.7313921971645, -1173.2843676672946, 2311.528448211855],
      [1.2275797754519058, 6.804617694498092, -2.0982673629985515],
      [6999.148145230083, -1226.7121172284253, 2288.4716783406434],
      [1.2723996360486132, 6.7952971824479675, -2.10176958023425],
    ],
    ore: [
      [7000.731391957825, -1173.2843676966368, 2311.5284489218484],
      [1.2275797756859754, 6.804617694502531, -2.098267362847238],
      [6999.148145467281, -1226.7121172000043, 2288.471677630442],
      [1.272399635814116, 6.795297182444499, -2.101769580387453],
    ],
  },
  {
    date: '2020-04-03T00:00:00Z',
    erfa: [
      [7000.901676767727, -1168.2934039563347, 2313.539762896448],
      [1.2232477977658478, 6.805601159098365, -2.0976076107174983],
      [6998.928540267113, -1231.7021287900936, 2286.4621479850484],
      [1.2767218817090902, 6.794277741939709, -2.1024441020269307],
    ],
    ore: [
      [7000.901676731972, -1168.2934038577164, 2313.539763054432],
      [1.2232477978185647, 6.805601158982202, -2.0976076110636392],
      [6998.928540302037, -1231.7021288881533, 2286.4621478253166],
      [1.276721881657557, 6.794277742056328, -2.102444101681353],
    ],
  },
  {
    date: '2026-03-07T06:00:00Z',
    erfa: [
      [7001.002506677844, -1159.1175218358503, 2317.8460846362636],
      [1.2155330677147584, 6.807309345270479, -2.096549269415135],
      [6998.712546723162, -1240.876559041213, 2282.1586389998934],
      [1.2844146150800175, 6.7924888701159665, -2.103538458388519],
    ],
    ore: [
      [7001.002506695275, -1159.1175219319584, 2317.846084535555],
      [1.2155330677254503, 6.807309345322733, -2.0965492692392727],
      [6998.7125467069145, -1240.876558945501, 2282.15863910176],
      [1.2844146150686395, 6.792488870063836, -2.103538458563811],
    ],
  },
];

function distance(v: Vector3D, [x, y, z]: number[]): number {
  return Math.hypot(v.x - x, v.y - y, v.z - z);
}

describe('TEME equation of the equinoxes', () => {
  it.each(cases)('matches independent rotations in both directions on $date', ({ date, erfa, ore }) => {
    const epoch = EpochUTC.fromDateTime(new Date(date));
    const forward = new J2000(epoch, position, velocity).toTEME();
    const reverse = new TEME(epoch, position, velocity).toJ2000();

    for (const ref of [erfa, ore]) {
      if (ref) {
        expect(distance(forward.position, ref[0])).toBeLessThan(1e-6);
        expect(distance(forward.velocity, ref[1])).toBeLessThan(1e-9);
        expect(distance(reverse.position, ref[2])).toBeLessThan(1e-6);
        expect(distance(reverse.velocity, ref[3])).toBeLessThan(1e-9);
      }
    }
  });

  it.each(cases)('reduces to GMST and Earth spin with the legacy model on $date', ({ date }) => {
    const epoch = EpochUTC.fromDateTime(new Date(date));
    const fixed = new TEME(epoch, position, velocity).toJ2000().toITRF({ model: 'legacy' });
    const c = Math.cos(epoch.gmstAngle());
    const s = Math.sin(epoch.gmstAngle());
    const x = c * position.x + s * position.y;
    const y = c * position.y - s * position.x;
    const vx = c * velocity.x + s * velocity.y + Earth.rotation.z * y;
    const vy = c * velocity.y - s * velocity.x - Earth.rotation.z * x;

    expect(distance(fixed.position, [x, y, position.z])).toBeLessThan(1e-10);
    expect(distance(fixed.velocity, [vx, vy, velocity.z])).toBeLessThan(1e-13);
  });
});
