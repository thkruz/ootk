import { Degrees, GroundStation, Kilometers, Satellite, Sgp4, TleLine1, TleLine2, ecef2rae, eci2ecef, eci2lla } from '../../main';

const tle1 = '1 06251U 62025E   06176.82412014  .00008885  00000-0  12808-3 0  3985' as TleLine1;
const tle2 = '2 06251  58.0579  54.0425 0030035 139.1568 221.1854 15.56387291  6774' as TleLine2;

describe('Satellite elapsed minutes', () => {
  it('matches the Orekit 14 TEME position before the TLE epoch across coordinate paths', () => {
    const sat = new Satellite({ tle1, tle2 });
    const date = new Date('2006-06-25T13:35:07.318Z');
    // Orekit 14 TLEPropagator at -371.6110349333333 minutes, IERS 1996 GMST with UTC as UT1.
    const expected = { x: 4184.061216011428, y: 5316.522852694686, z: -632.7508152874218 } as const;
    const position = sat.eci(date)!.position;
    const gmst = 39.74696837803156 % (2 * Math.PI);
    const site = new GroundStation({ lat: 0 as Degrees, lon: -75 as Degrees, alt: 0.1 as Kilometers });
    const fixed = eci2ecef(expected as typeof position, gmst);

    expect(Math.hypot(position.x - expected.x, position.y - expected.y, position.z - expected.z)).toBeLessThan(1e-7);
    const ecef = sat.ecef(date)!;

    expect(Math.hypot(ecef.x - fixed.x, ecef.y - fixed.y, ecef.z - fixed.z)).toBeLessThan(1e-6);
    expect(sat.lla(date)!.alt).toBeCloseTo(eci2lla(expected as typeof position, gmst).alt, 7);
    expect(sat.rae(site, date)!.rng).toBeCloseTo(ecef2rae(site.llaAt(date)!, fixed).rng, 5);
  });

  it('preserves the TLE fractional day when crossing a leap year boundary', () => {
    const sat = new Satellite({ tle1: tle1.replace('06176.82412014', '24366.99999999') as TleLine1, tle2 });
    const actual = sat.eci(new Date('2025-01-01T00:00:00.000Z'))!.position;
    const expected = Sgp4.propagate(sat.satrec, 0.000864 / 60).position as typeof actual;

    expect(actual.x).toBeCloseTo(expected.x, 7);
    expect(actual.y).toBeCloseTo(expected.y, 7);
  });
});
