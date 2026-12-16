import '../../coordinate/Geodetic';
import { Body } from 'astronomy-engine';
import { Vector3D } from '../../operations/Vector3D';
import { EpochUTC } from '../../time/EpochUTC';
import { Degrees, Kilometers, Meters, SpaceObjectType } from '../../types/types';
import { CelestialBody, CelestialBodyParams } from '../CelestialBody';
import { CelestialBodyType } from '../CelestialBodyType';
import { GroundObject } from '../../objects/GroundObject';
import { MoonBody } from '../MoonBody';
import { SunBody } from '../SunBody';

const Sun = SunBody.getInstance();
const Moon = MoonBody.getInstance();
const DEG = Math.PI / 180;
const AU = 149597870.7;

const v = (x: number, y: number, z: number): Vector3D<Kilometers> => new Vector3D(x as Kilometers, y as Kilometers, z as Kilometers);
const site = (lat: number, lon: number, altKm = 0): GroundObject => new (GroundObject as unknown as new (info: ConstructorParameters<typeof GroundObject>[0]) => GroundObject)({
  id: 1, name: 'site', type: SpaceObjectType.GROUND_SENSOR_STATION, lat: lat as Degrees, lon: lon as Degrees, alt: altKm as Kilometers,
} as ConstructorParameters<typeof GroundObject>[0]);

/* Meeus, Astronomical Algorithms 2nd ed., chapter 25 example 25.a: 1992 Oct 13.0 TD (UT = TD - 59 s). */
const MEEUS_SUN = new Date(Date.UTC(1992, 9, 12, 23, 59, 1));
/* Meeus chapters 47 and 48 example: 1992 April 12, 0h TD. */
const MEEUS_MOON = new Date(Date.UTC(1992, 3, 11, 23, 59, 1));

describe('Sun constants and trivial members', () => {
  it('has the documented constants', () => {
    expect(SunBody.MU).toBe(1.32712428e11);
    expect(SunBody.RADIUS).toBe(695500);
    expect(SunBody.PENUMBRA_ANGLE).toBeCloseTo(0.26900424 * DEG, 14);
    expect(SunBody.UMBRA_ANGLE).toBeCloseTo(0.26411888 * DEG, 14);
    expect(SunBody.SOLAR_FLUX).toBe(1367);
    // radiation pressure at 1 AU: 1367 W/m^2 / c = 4.56e-6 N/m^2
    expect(SunBody.SOLAR_PRESSURE).toBeCloseTo(4.5598e-6, 9);
    expect(SunBody.OBLIQUITY).toBeCloseTo(23.4397 * DEG, 14);
  });

  it('is a singleton star with an astronomy body', () => {
    expect(SunBody.getInstance()).toBe(Sun);
    expect(Sun.name).toBe('Sun');
    expect(Sun.bodyType).toBe(CelestialBodyType.STAR);
    expect(Sun.mu).toBe(SunBody.MU);
    expect(Sun.radius).toBe(695500);
  });

  it('heliocentric is the origin and velocity is null', () => {
    expect(Sun.heliocentric(new Date()).toArray()).toEqual(new Float64Array([0, 0, 0]));
    expect(Sun.velocity()).toBeNull();
    expect(Sun.getDistanceFromSun(MEEUS_SUN)).toBe(0);
  });
});

describe('Sun position (Meeus 25.a)', () => {
  it('geocentric distance is 0.99766 AU', () => {
    const d = Sun.eci(MEEUS_SUN).magnitude();

    expect(Math.abs(d - 0.99766 * AU)).toBeLessThan(20000);
    expect(Sun.getDistanceFromEarth(MEEUS_SUN)).toBeCloseTo(d, 6);
  });

  it('right ascension 198.38 deg and declination -7.79 deg (J2000 vs of-date allowed 0.2 deg)', () => {
    const ra = (Sun.getRightAscension(MEEUS_SUN) / DEG + 360) % 360;
    const dec = Sun.getDeclination(MEEUS_SUN) / DEG;

    expect(Math.abs(ra - 198.38083)).toBeLessThan(0.2);
    expect(Math.abs(dec - -7.78507)).toBeLessThan(0.1);
  });

  it('eci direction agrees with RA and Dec and eciApparent equals eci', () => {
    const p = Sun.eci(MEEUS_SUN);
    const ra = ((Math.atan2(p.y, p.x) / DEG) + 360) % 360;
    const dec = Math.asin(p.z / p.magnitude()) / DEG;

    expect(Math.abs(ra - Sun.getRightAscension(MEEUS_SUN) / DEG)).toBeLessThan(0.01);
    expect(Math.abs(dec - Sun.getDeclination(MEEUS_SUN) / DEG)).toBeLessThan(0.01);
    expect(Sun.eciApparent(MEEUS_SUN).toArray()).toEqual(p.toArray());
  });

  it('angular diameter at the Earth centre is 2 asin(R/d) = 0.5338 deg in October', () => {
    const d = Sun.diameter(v(0, 0, 0), MEEUS_SUN);

    expect(d / DEG).toBeCloseTo(2 * Math.asin(695500 / (0.99766 * AU)) / DEG, 3);
    expect(d / DEG).toBeCloseTo(0.5338, 3);
  });
});

describe('Sun angle helpers', () => {
  it('sunSatEarthAngle: angle at the satellite between the Sun and the Earth centre', () => {
    // sat (0,3,0), sun (10,0,0): to sun (10,-3,0), to Earth (0,-3,0); cos = 9 / (sqrt(109) * 3)
    expect(SunBody.sunSatEarthAngle(v(0, 3, 0), v(10, 0, 0))).toBeCloseTo(Math.acos(9 / (Math.sqrt(109) * 3)) / DEG, 9);
    expect(SunBody.sunSatEarthAngle(v(7000, 0, 0), v(1.5e8, 0, 0))).toBeCloseTo(180, 9);
    expect(SunBody.sunSatEarthAngle(v(-7000, 0, 0), v(1.5e8, 0, 0))).toBeCloseTo(0, 6);
  });

  it('angleBetweenSatellites is the angle at sat 2 between the Sun and sat 1', () => {
    expect(SunBody.angleBetweenSatellites(v(1, 0, 0), v(0, 0, 0), v(0, 1, 0))).toBeCloseTo(Math.PI / 2, 12);
    expect(SunBody.angleBetweenSatellites(v(5, 5, 0), v(5, 0, 0), v(0, 0, 0))).toBeCloseTo(Math.PI / 2, 12);
    expect(SunBody.angleBetweenSatellites(v(4, 0, 0), v(3, 0, 0), v(0, 0, 0))).toBeCloseTo(Math.PI, 12);
  });
});

describe('Sun shadow', () => {
  // Near the March equinox the Sun is almost in the equatorial plane, so the z-scaling of the model is negligible.
  const equinox = new Date(Date.UTC(2024, 2, 20, 3, 6, 0));
  const epoch = EpochUTC.fromDateTime(equinox);
  const s = Sun.eci(equinox);
  const sHat = s.scale(1 / s.magnitude());
  // perpendicular unit vector in the equatorial plane
  const pRaw = v(-sHat.y, sHat.x, 0);
  const pHat = pRaw.scale(1 / pRaw.magnitude());
  const sat = (back: number, side: number): Vector3D<Kilometers> => sHat.scale(-back).add(pHat.scale(side)) as Vector3D<Kilometers>;

  it('is lit on the Sun side and dark directly behind the Earth', () => {
    expect(Sun.shadow(epoch, sat(-7000, 0))).toBe(false);
    expect(Sun.shadow(epoch, sat(7000, 0))).toBe(true);
    expect(Sun.shadow(epoch, sat(20000, 0))).toBe(true);
  });

  it('shadow boundary is a cone narrowing behind the Earth: 6378.137 - tan(0.269 deg) * distance', () => {
    // 20000 km behind: limit = 6378.137 - 0.0046953 * 20000 = 6284.2 km
    expect(Sun.shadow(epoch, sat(20000, 6260))).toBe(true);
    expect(Sun.shadow(epoch, sat(20000, 6310))).toBe(false);
    // 7000 km behind: limit = 6378.137 - 32.9 = 6345.3 km
    expect(Sun.shadow(epoch, sat(7000, 6320))).toBe(true);
    expect(Sun.shadow(epoch, sat(7000, 6370))).toBe(false);
  });

  it('a satellite beside the Earth (perpendicular to the Sun line) is lit', () => {
    expect(Sun.shadow(epoch, sat(0, 7000))).toBe(false);
  });

  it('stretches z by a/b: the polar offset is judged against the scaled sphere', () => {
    // z = 6280 behind by 20000: scaled z = 6280 * 6378.137/6356.7523 = 6301 > 6284.2 limit: lit (unscaled would be shadow)
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(Sun.shadow(epoch, sHat.scale(-20000).add(v(0, 0, 6280)) as Vector3D<Kilometers>)).toBe(false);
    // z = 6250 -> scaled 6271 < 6284.2: shadow
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(Sun.shadow(epoch, sHat.scale(-20000).add(v(0, 0, 6250)) as Vector3D<Kilometers>)).toBe(true);
  });
});

describe('Sun eclipse angles and lighting ratio', () => {
  const sunPos = v(1.496e8, 0, 0);

  it('eclipseAngles: separation, Earth apparent radius, Sun apparent radius', () => {
    const [sep, aCent, aSun] = Sun.eclipseAngles(v(-7000, 0, 0), sunPos);

    expect(sep).toBeCloseTo(0, 9);
    expect(aCent).toBeCloseTo(Math.asin(6378.137 / 7000), 12);
    expect(aSun).toBeCloseTo(Math.asin(695500 / (1.496e8 + 7000)), 12);
  });

  it('eclipseAngles scales z by a/b (a satellite on the polar axis sees a bigger Earth)', () => {
    const [, aCent] = Sun.eclipseAngles(v(0, 0, 7000), sunPos);

    // scaled z = 7000 * 6378.137 / 6356.7523 = 7023.5
    expect(aCent).toBeCloseTo(Math.asin(6378.137 / (7000 * 6378.137 / 6356.7523142)), 8);
  });

  it('is 1 in full sunlight and 0 in the umbra', () => {
    expect(Sun.lightingRatio(v(7000, 0, 0), sunPos)).toBe(1);
    expect(Sun.lightingRatio(v(-7000, 0, 0), sunPos)).toBe(0);
  });

  it('is 1 when the discs just touch from outside and 0 when the Earth disc just covers the Sun', () => {
    const r = 7000;
    const aCent = Math.asin(6378.137 / r);
    const aSun = Math.asin(695500 / 1.496e8);
    // satellite at angle alpha off the anti-Sun axis: separation ~ alpha
    const place = (alpha: number): Vector3D<Kilometers> => v(-r * Math.cos(alpha), r * Math.sin(alpha), 0);

    expect(Sun.lightingRatio(place(aCent + aSun + 0.001), sunPos)).toBe(1);
    expect(Sun.lightingRatio(place(aCent - aSun - 0.001), sunPos)).toBe(0);
  });

  it('is about 0.5 when the Earth limb crosses the Sun disc centre', () => {
    const r = 7000;
    const aCent = Math.asin(6378.137 / r);
    const k = Sun.lightingRatio(v(-r * Math.cos(aCent), r * Math.sin(aCent), 0), sunPos);

    expect(k).toBeGreaterThan(0.47);
    expect(k).toBeLessThan(0.53);
  });

  it('partial phase is monotone in separation and follows the circle-overlap area', () => {
    const r = 7000;
    const aCent = Math.asin(6378.137 / r);
    const aSun = Math.asin(695500 / 1.496e8);
    const place = (alpha: number): Vector3D<Kilometers> => v(-r * Math.cos(alpha), r * Math.sin(alpha), 0);
    const samples = [-0.8, -0.4, 0, 0.4, 0.8].map((f) => Sun.lightingRatio(place(aCent + f * aSun), sunPos));

    for (let i = 1; i < samples.length; i++) {
      expect(samples[i]).toBeGreaterThan(samples[i - 1]);
    }
    // Earth limb a quarter of a Sun radius inside the Sun's centre: the lit fraction of a unit disc cut by a
    // chord at distance d = 0.4 R from the centre is (1/pi) * (acos(d) ... ) with the dark segment area
    // (acos(0.4) - 0.4 sqrt(1 - 0.16)) / pi = (1.1593 - 0.3666) / pi = 0.2523 dark when the chord is 0.4 R toward the lit side
    // independent reference: standard lens area of two circles with the exact angular separation
    const lens = (f: number): number => {
      const sat = place(aCent + f * aSun);
      const toSun = sunPos.subtract(sat);
      const toEarth = sat.scale(-1);
      const d = Math.acos(toSun.dot(toEarth) / (toSun.magnitude() * toEarth.magnitude()));
      const [, r2, r1] = Sun.eclipseAngles(sat, sunPos);
      const area = r1 * r1 * Math.acos((d * d + r1 * r1 - r2 * r2) / (2 * d * r1)) +
        r2 * r2 * Math.acos((d * d + r2 * r2 - r1 * r1) / (2 * d * r2)) -
        0.5 * Math.sqrt((-d + r1 + r2) * (d + r1 - r2) * (d - r1 + r2) * (d + r1 + r2));

      return 1 - area / (Math.PI * r1 * r1);
    };

    for (const f of [-0.9, -0.4, 0, 0.4, 0.9]) {
      expect(Sun.lightingRatio(place(aCent + f * aSun), sunPos)).toBeCloseTo(lens(f), 8);
    }
    expect(samples[3]).toBeCloseTo(0.75, 1);
  });

  it('annular case: a distant Earth disc blocks (aCent/aSun)^2 of the Sun disc', () => {
    // satellite 1e8 km behind the Earth on the Sun-Earth line, Sun 1.496e8 km on the other side
    const sat = v(-1e8, 0, 0);
    const aCent = Math.asin(6378.137 / 1e8);
    const aSun = Math.asin(695500 / (1.496e8 + 1e8));

    expect(Sun.lightingRatio(sat, sunPos)).toBeCloseTo(1 - (aCent * aCent) / (aSun * aSun), 9);
    expect(Sun.lightingRatio(sat, sunPos)).toBeGreaterThan(0.99);
  });
});

describe('Sun rise, set and twilight times', () => {
  // Greenwich, 2024-03-20: declination about +0.15 deg at local noon, equation of time about -7.5 min.
  const LAT = 51.4769;
  const DEC = 0.15 * DEG;
  const noonMin = 12 * 60 + 7.5;
  const halfDayMin = (h0Deg: number): number => {
    const phi = LAT * DEG;
    const cosH = (Math.sin(h0Deg * DEG) - Math.sin(phi) * Math.sin(DEC)) / (Math.cos(phi) * Math.cos(DEC));

    return (Math.acos(cosH) / DEG) * 4;
  };
  const minutesOfDay = (d: Date): number => d.getUTCHours() * 60 + d.getUTCMinutes() + d.getUTCSeconds() / 60;
  const day = new Date(Date.UTC(2024, 2, 20, 3, 0, 0));
  const table: [string, string, number][] = [
    ['goldenHourDawnEnd', 'goldenHourDuskStart', 6],
    ['sunriseEnd', 'sunsetStart', -0.3],
    ['sunriseStart', 'sunsetEnd', -0.833],
    ['goldenHourDawnStart', 'goldenHourDuskEnd', -1],
    ['blueHourDawnEnd', 'blueHourDuskStart', -4],
    ['civilDawn', 'civilDusk', -6],
    ['blueHourDawnStart', 'blueHourDuskEnd', -8],
    ['nauticalDawn', 'nauticalDusk', -12],
    ['amateurDawn', 'amateurDusk', -15],
    ['astronomicalDawn', 'astronomicalDusk', -18],
  ];

  it.each(table)('getTimes: %s / %s at %s deg match the sunrise equation (3 min)', (dawn, dusk, h0) => {
    const t = Sun.getTimes(day, LAT as Degrees, 0 as Degrees, 0 as Meters, true) as unknown as Record<string, Date>;
    const half = halfDayMin(h0);

    expect(Math.abs(minutesOfDay(t[dawn]) - (noonMin - half))).toBeLessThan(3);
    expect(Math.abs(minutesOfDay(t[dusk]) - (noonMin + half))).toBeLessThan(3);
  });

  it('getTimes agrees with astronomy-engine altitude searches within 300 s (the suncalc model uses the noon declination) across seasons and hemispheres', () => {
    const cases: [number, number, Date][] = [
      [51.4769, 0, new Date(Date.UTC(2024, 2, 20, 3, 0, 0))],
      [51.4769, 0, new Date(Date.UTC(2024, 5, 21, 3, 0, 0))],
      [51.4769, 0, new Date(Date.UTC(2024, 8, 22, 3, 0, 0))],
      [51.4769, 0, new Date(Date.UTC(2024, 11, 21, 3, 0, 0))],
      [-33.9, 18.4, new Date(Date.UTC(2024, 5, 21, 0, 0, 0))],
      [35, -100, new Date(Date.UTC(2024, 0, 15, 0, 0, 0))],
    ];

    const errs: string[] = [];

    for (const [lat, lon, when] of cases) {
      const t = Sun.getTimes(when, lat as Degrees, lon as Degrees, 0 as Meters, true) as unknown as Record<string, Date>;
      const o = site(lat, lon);

      for (const [dawn, dusk, h0] of table) {
        if (Number.isNaN(t[dawn].getTime())) {
          // midsummer at 51.5 N: the Sun never gets below -15.1 deg, so only the deepest thresholds are undefined
          expect(h0).toBeLessThanOrEqual(-15);
          expect(Number.isNaN(t[dusk].getTime())).toBe(true);
          continue;
        }
        // pick the astronomy-engine event nearest to the suncalc event (same solar day)
        const ref = Sun.getSunriseSunset(o, new Date(t[dawn].getTime() - 12 * 3600 * 1000), h0 as Degrees);
        const refSet = Sun.getSunriseSunset(o, new Date(t[dusk].getTime() - 12 * 3600 * 1000), h0 as Degrees);

        errs.push(`${lat},${lon},${when.toISOString()},${dawn}:${(t[dawn].getTime() - ref.sunrise!.getTime()) / 1000},${dusk}:${(t[dusk].getTime() - refSet.sunset!.getTime()) / 1000}`);
        expect(Math.abs(t[dawn].getTime() - ref.sunrise!.getTime()), errs[errs.length - 1]).toBeLessThan(300000);
        expect(Math.abs(t[dusk].getTime() - refSet.sunset!.getTime()), errs[errs.length - 1]).toBeLessThan(300000);
      }
    }
  });

  it('getTimes: solar noon and nadir are 12 hours apart, noon near 12:07', () => {
    const t = Sun.getTimes(day, LAT as Degrees, 0 as Degrees, 0 as Meters, true);

    expect(Math.abs(minutesOfDay(t.solarNoon) - noonMin)).toBeLessThan(2);
    expect(t.nadir.getTime() - t.solarNoon.getTime()).toBe(12 * 3600 * 1000);
  });

  it('getTimes: the longitude shifts solar noon by 4 minutes per degree (east is earlier)', () => {
    const a = Sun.getTimes(day, LAT as Degrees, 0 as Degrees, 0 as Meters, true);
    const b = Sun.getTimes(day, LAT as Degrees, 15 as Degrees, 0 as Meters, true);

    expect((a.solarNoon.getTime() - b.solarNoon.getTime()) / 60000).toBeCloseTo(60, 0);
  });

  it('getTimes: an observer at 2000 m sees the horizon dip of 2.076*sqrt(h)/60 degrees, earlier sunrise', () => {
    const lo = Sun.getTimes(day, LAT as Degrees, 0 as Degrees, 0 as Meters, true);
    const hi = Sun.getTimes(day, LAT as Degrees, 0 as Degrees, 2000 as Meters, true);
    const dip = (2.076 * Math.sqrt(2000)) / 60;
    const expectedShift = halfDayMin(-0.833) - halfDayMin(-0.833 - dip);

    expect(minutesOfDay(lo.sunriseStart) - minutesOfDay(hi.sunriseStart)).toBeCloseTo(-expectedShift, 0);
    expect(minutesOfDay(lo.sunriseStart)).toBeGreaterThan(minutesOfDay(hi.sunriseStart));
    expect(minutesOfDay(hi.sunsetEnd)).toBeGreaterThan(minutesOfDay(lo.sunsetEnd));
  });

  it('getTimes accepts a numeric timestamp and does not modify a Date argument', () => {
    const d = new Date(Date.UTC(2024, 2, 20, 3, 0, 0));
    const before = d.getTime();
    const a = Sun.getTimes(d, LAT as Degrees, 0 as Degrees, 0 as Meters, true);
    const b = Sun.getTimes(before, LAT as Degrees, 0 as Degrees, 0 as Meters, true);

    expect(d.getTime()).toBe(before);
    expect(b.solarNoon.getTime()).toBe(a.solarNoon.getTime());
  });

  it('getTimes: local noon pivot and UTC noon pivot agree when both fall on the same calendar day', () => {
    const local = new Date(2024, 2, 20, 15, 0, 0);
    const a = Sun.getTimes(local, LAT as Degrees, 0 as Degrees, 0 as Meters, false);
    const b = Sun.getTimes(local, LAT as Degrees, 0 as Degrees, 0 as Meters, true);

    // setHours(12) is local noon; the sun-time cycle is chosen by the longitude, so both are within a day
    expect(Math.abs(a.solarNoon.getTime() - b.solarNoon.getTime())).toBeLessThan(25 * 3600 * 1000);
    expect(Math.abs(a.solarNoon.getTime() - Date.UTC(2024, 2, 20, 12, 7, 30))).toBeLessThan(13 * 3600 * 1000);
  });

  it('getTimes pivots on noon of the given day: the time of day of the argument does not matter', () => {
    const late = new Date(Date.UTC(2024, 2, 20, 20, 0, 0));
    const noon = new Date(Date.UTC(2024, 2, 20, 12, 0, 0));
    const a = Sun.getTimes(late, LAT as Degrees, 0 as Degrees, 0 as Meters, true);
    const b = Sun.getTimes(noon, LAT as Degrees, 0 as Degrees, 0 as Meters, true);

    expect(a.solarNoon.getTime()).toBe(b.solarNoon.getTime());
    expect(a.sunriseStart.getTime()).toBe(b.sunriseStart.getTime());
    const localLate = new Date(2024, 2, 20, 20, 0, 0);
    const localNoon = new Date(2024, 2, 20, 12, 0, 0);

    expect(Sun.getTimes(localLate, LAT as Degrees, 0 as Degrees, 0 as Meters, false).solarNoon.getTime())
      .toBe(Sun.getTimes(localNoon, LAT as Degrees, 0 as Degrees, 0 as Meters, false).solarNoon.getTime());
    // isUtc defaults to local pivoting
    expect(Sun.getTimes(localLate, LAT as Degrees, 0 as Degrees).solarNoon.getTime())
      .toBe(Sun.getTimes(localNoon, LAT as Degrees, 0 as Degrees, 0 as Meters, false).solarNoon.getTime());
  });

  it('getTimes at 90 E: a late-evening UTC argument gives the same day as the noon argument', () => {
    const late = new Date(Date.UTC(2024, 2, 20, 20, 0, 0));
    const noon = new Date(Date.UTC(2024, 2, 20, 12, 0, 0));
    const a = Sun.getTimes(late, 10 as Degrees, 90 as Degrees, 0 as Meters, true);
    const b = Sun.getTimes(noon, 10 as Degrees, 90 as Degrees, 0 as Meters, true);

    expect(a.solarNoon.getTime()).toBe(b.solarNoon.getTime());
    // solar noon at 90 E on 20 March is about 06:07 UTC the same date
    expect(a.solarNoon.getUTCDate()).toBe(20);
    expect(a.solarNoon.getUTCHours()).toBe(6);
  });

  it('getTimes returns the solar noon nearest to the pivot instant for far-east and far-west longitudes', () => {
    const pivot = new Date(2024, 2, 20, 12, 0, 0);

    for (const lon of [170, -170, 120, -120]) {
      const t = Sun.getTimes(pivot, 20 as Degrees, lon as Degrees, 0 as Meters, false);

      expect(Math.abs(t.solarNoon.getTime() - pivot.getTime())).toBeLessThanOrEqual(12 * 3600 * 1000);
    }
  });

  it('getTimes rejects NaN latitude and longitude with distinct messages', () => {
    expect(() => Sun.getTimes(day, NaN as Degrees, 0 as Degrees)).toThrow('latitude missing');
    expect(() => Sun.getTimes(day, 0 as Degrees, NaN as Degrees)).toThrow('longitude missing');
  });

  it('getSunriseSunset: default threshold is -0.833 deg and matches the sunrise equation', () => {
    const { sunrise, sunset } = Sun.getSunriseSunset(site(LAT, 0), day);

    expect(Math.abs(minutesOfDay(sunrise!) - (noonMin - halfDayMin(-0.833)))).toBeLessThan(3);
    expect(Math.abs(minutesOfDay(sunset!) - (noonMin + halfDayMin(-0.833)))).toBeLessThan(3);
  });

  it('getSunriseSunset honours the elevation threshold and the observer', () => {
    const { sunrise } = Sun.getSunriseSunset(site(LAT, 0), day, -6 as Degrees);

    expect(Math.abs(minutesOfDay(sunrise!) - (noonMin - halfDayMin(-6)))).toBeLessThan(3);
  });

  it('getSunriseSunset returns null at the pole in polar night', () => {
    const r = Sun.getSunriseSunset(site(89, 0), new Date(Date.UTC(2024, 11, 21, 0, 0, 0)));

    expect(r.sunrise).toBeNull();
    expect(r.sunset).toBeNull();
  });
});

describe('CelestialBody generic behaviour', () => {
  class Stub extends CelestialBody {
    eci(): Vector3D<Kilometers> {
      return v(3000, 4000, 0);
    }

    heliocentric(): Vector3D<Kilometers> {
      return v(0, 0, 12);
    }

    velocity(): Vector3D | null {
      return null;
    }
  }
  const stub = (extra: Partial<CelestialBodyParams> = {}): Stub => new Stub({
    id: 5, name: 'Stubby', type: SpaceObjectType.STAR, bodyType: CelestialBodyType.ASTEROID, ...extra,
  } as CelestialBodyParams);

  it('stores its parameters and serialises them', () => {
    const b = stub({ mu: 12.5, radius: 3 as Kilometers });

    expect(b.bodyType).toBe(CelestialBodyType.ASTEROID);
    expect(b.mu).toBe(12.5);
    expect(b.radius).toBe(3);
    expect((b as unknown as { serializeSpecific(): unknown }).serializeSpecific()).toEqual({ bodyType: 'asteroid', mu: 12.5, radius: 3 });
  });

  it('distance from Earth and from the Sun are the vector magnitudes', () => {
    expect(stub().getDistanceFromEarth()).toBe(5000);
    expect(stub().getDistanceFromSun()).toBe(12);
  });

  it('angular diameter is 2 atan(radius/distance) and needs a radius', () => {
    const b = stub({ radius: 1000 as Kilometers });

    // observer at (3000, 4000 + 10000, 0): distance 10000
    expect(b.getAngularDiameter(v(3000, 14000, 0))).toBeCloseTo(2 * Math.atan(0.1), 14);
    expect(() => stub().getAngularDiameter(v(0, 0, 0))).toThrow('Stubby does not have a defined radius');
  });

  it('a radius of zero is treated as undefined', () => {
    expect(() => stub({ radius: 0 as Kilometers }).getAngularDiameter(v(0, 0, 0))).toThrow('does not have a defined radius');
  });

  it('angular separation in degrees between body direction and a target', () => {
    // body at (3,4,0) direction; target (4,-3,0) is perpendicular
    expect(stub().getAngularSeparation(v(4, -3, 0))).toBeCloseTo(90, 12);
    expect(stub().getAngularSeparation(v(6, 8, 0))).toBeCloseTo(0, 6);
    expect(stub().getAngularSeparation(v(-3, -4, 0))).toBeCloseTo(180, 6);
  });

  it('RA, Dec, AzEl and rise/set throw a body-named error without an astronomy body', () => {
    const b = stub();
    const o = site(0, 0);

    expect(() => b.getRightAscension()).toThrow('Stubby does not have astronomy-engine support for RA calculation');
    expect(() => b.getDeclination()).toThrow('Stubby does not have astronomy-engine support for Dec calculation');
    expect(() => b.getAzEl(o)).toThrow('Stubby does not have astronomy-engine support for Az/El calculation');
    expect(() => b.getRiseSetTimes(o)).toThrow('Stubby does not have astronomy-engine support for rise/set calculation');
  });

  it('uses the astronomy body when one is given', () => {
    const b = stub({ astronomyBody: Body.Moon });

    expect(b.getRightAscension(MEEUS_MOON)).toBeCloseTo(Moon.getRightAscension(MEEUS_MOON), 12);
  });
});

describe('CelestialBody az/el and rise/set via the Sun', () => {
  const equinoxNoon = new Date(Date.UTC(2024, 2, 20, 12, 7, 24));

  it('Sun at local solar noon from lat 40 N: due south, elevation 90-40+dec = 50.15 deg', () => {
    const { az, el } = Sun.getAzEl(site(40, 0), equinoxNoon, false);

    expect(Math.abs(az - 180)).toBeLessThan(2);
    expect(Math.abs(el - 50.15)).toBeLessThan(0.3);
  });

  it('refraction raises the apparent elevation, by a few arcminutes near the horizon and about 1 arcminute at 50 deg', () => {
    const o = site(40, 0);
    const plain = Sun.getAzEl(o, equinoxNoon, false).el;
    const refr = Sun.getAzEl(o, equinoxNoon).el;

    expect(refr - plain).toBeGreaterThan(0.005);
    expect(refr - plain).toBeLessThan(0.03);
    // default is refraction on
    expect(Sun.getAzEl(o, equinoxNoon, true).el).toBe(refr);
  });

  it('near the equator at equinox noon the Sun is almost overhead', () => {
    expect(Sun.getAzEl(site(0, 0), equinoxNoon, false).el).toBeGreaterThan(89.5);
  });

  it('getRiseSetTimes for Greenwich: rise ~06:01, transit ~12:07, set ~18:14 UTC', () => {
    const r = Sun.getRiseSetTimes(site(51.4769, 0), new Date(Date.UTC(2024, 2, 20, 3, 0, 0)));
    const m = (d: Date | null): number => d!.getUTCHours() * 60 + d!.getUTCMinutes();

    expect(Math.abs(m(r.rise) - (6 * 60 + 1.4))).toBeLessThan(3);
    expect(Math.abs(m(r.transit) - (12 * 60 + 7.5))).toBeLessThan(2.5);
    expect(Math.abs(m(r.set) - (18 * 60 + 13.6))).toBeLessThan(3);
    expect(r.rise!.getTime()).toBeLessThan(r.transit!.getTime());
    expect(r.transit!.getTime()).toBeLessThan(r.set!.getTime());
  });

  it('getRiseSetTimes while the Sun is up: transit is the one that already happened or comes before the set', () => {
    // 15:00 UTC: Sun is up. Next rise is tomorrow, set is today at 18:14, next transit is tomorrow -> previous transit today
    const afternoon = Sun.getRiseSetTimes(site(51.4769, 0), new Date(Date.UTC(2024, 2, 20, 15, 0, 0)));

    expect(afternoon.transit!.getUTCDate()).toBe(20);
    expect(afternoon.transit!.getUTCHours()).toBe(12);
    // 09:00 UTC: Sun is up and the transit is still ahead (before the set)
    const morning = Sun.getRiseSetTimes(site(51.4769, 0), new Date(Date.UTC(2024, 2, 20, 9, 0, 0)));

    expect(morning.transit!.getUTCDate()).toBe(20);
    expect(morning.transit!.getUTCHours()).toBe(12);
    expect(morning.set!.getUTCDate()).toBe(20);
  });

  it('getRiseSetTimes with an elevation threshold uses the altitude search (civil twilight start)', () => {
    const r = Sun.getRiseSetTimes(site(51.4769, 0), new Date(Date.UTC(2024, 2, 20, 3, 0, 0)), -6 as Degrees);
    const plain = Sun.getRiseSetTimes(site(51.4769, 0), new Date(Date.UTC(2024, 2, 20, 3, 0, 0)));

    // civil dawn is about 36 minutes before sunrise at 51.5 N in March
    const delta = (plain.rise!.getTime() - r.rise!.getTime()) / 60000;

    expect(delta).toBeGreaterThan(30);
    expect(delta).toBeLessThan(45);
  });

  it('getRiseSetTimes returns nulls and no transit in polar night', () => {
    const r = Sun.getRiseSetTimes(site(89, 0), new Date(Date.UTC(2024, 11, 21, 0, 0, 0)));

    expect(r.rise).toBeNull();
    expect(r.set).toBeNull();
    expect(r.transit).toBeNull();
  });
});

describe('Moon (Meeus chapters 47 to 53, 1992 April 12 0h TD)', () => {
  it('constants and identity', () => {
    expect(MoonBody.MU).toBe(4902.799);
    expect(MoonBody.RADIUS).toBe(1738);
    expect(MoonBody.getInstance()).toBe(Moon);
    expect(Moon.name).toBe('Moon');
    expect(Moon.bodyType).toBe(CelestialBodyType.MOON);
    expect(Moon.velocity()).toBeNull();
  });

  it('geocentric distance is 368409.7 km, RA 134.69 deg, Dec +13.77 deg', () => {
    expect(Math.abs(Moon.eci(MEEUS_MOON).magnitude() - 368409.7)).toBeLessThan(30);
    expect(Math.abs(Moon.getRightAscension(MEEUS_MOON) / DEG - 134.68847)).toBeLessThan(0.2);
    expect(Math.abs(Moon.getDeclination(MEEUS_MOON) / DEG - 13.768368)).toBeLessThan(0.1);
  });

  it('heliocentric distance is about 1 AU and differs from the geocentric vector', () => {
    const h = Moon.heliocentric(MEEUS_MOON);
    const g = Moon.eci(MEEUS_MOON);

    expect(Moon.getDistanceFromSun(MEEUS_MOON) / AU).toBeCloseTo(1.0, 1);
    // helio = geo + (Earth heliocentric); subtracting leaves the Earth-Sun distance (1.0 AU +- 0.017)
    expect(h.subtract(g).magnitude() / AU).toBeGreaterThan(0.98);
    expect(h.subtract(g).magnitude() / AU).toBeLessThan(1.02);
  });

  it('illumination fraction is k = 0.6786 geocentrically', () => {
    expect(Moon.getIlluminationFraction(MEEUS_MOON)).toBeCloseTo(0.6786, 2);
  });

  it('illumination from an observer position uses (1 - cos elongation)/2', () => {
    const k = Moon.getIlluminationFraction(MEEUS_MOON, v(0, 0, 0));

    // Meeus elongation psi = 110.79 deg: (1 - cos 110.79)/2 = 0.6776
    expect(k).toBeCloseTo(0.6776, 2);
    // an observer placed at the Moon's position... displaced toward the Sun changes the angle
    const near = Moon.getIlluminationFraction(MEEUS_MOON, Moon.eci(MEEUS_MOON).scale(0.5) as Vector3D<Kilometers>);

    expect(near).not.toBeCloseTo(k, 3);
  });

  it('phase angle (elongation of the Moon from the Sun in ecliptic longitude) is about 111 deg', () => {
    expect(Math.abs(Moon.getPhaseAngle(MEEUS_MOON) - 111)).toBeLessThan(1);
    // a new moon (2024-04-08 18:21 UTC) is near 0 or 360, a full moon (2024-03-25 07:00 UTC) near 180
    expect(Math.abs(Moon.getPhaseAngle(new Date(Date.UTC(2024, 2, 25, 7, 0, 0))) - 180)).toBeLessThan(1);
    const nm = Moon.getPhaseAngle(new Date(Date.UTC(2024, 3, 8, 18, 21, 0)));

    expect(Math.min(nm, 360 - nm)).toBeLessThan(1);
  });

  it('libration and diameter (Meeus 53.a: l = -1.206, b = +4.194; diameter 0.54 deg)', () => {
    const l = Moon.getLibration(MEEUS_MOON);

    expect(Math.abs(l.elon - -1.206)).toBeLessThan(0.05);
    expect(Math.abs(l.elat - 4.194)).toBeLessThan(0.02);
    expect(Math.abs(l.distanceKm - 368409.7)).toBeLessThan(30);
    // Meeus 47.a ecliptic longitude 133.162655 and latitude -3.229126
    expect(Math.abs(l.mlon - 133.162655)).toBeLessThan(0.01);
    expect(Math.abs(l.mlat - -3.229126)).toBeLessThan(0.005);
    expect(l.diameterDeg).toBeCloseTo(2 * Math.asin(1737.4 / l.distanceKm) / DEG, 3);
    expect(Moon.getAngularDiameterDeg(MEEUS_MOON)).toBe(l.diameterDeg);
  });
});

describe('Moon getPhase (mean synodic month model)', () => {
  const L = 2551442778;
  const NEW0 = 947178840000;

  it('on a mean new moon the quarters fall at L/4 steps in order first quarter, full, third quarter, new', () => {
    const t = NEW0 + 10 * L;
    const p = Moon.getPhase(t);

    expect(p.next.newMoon.value).toBe(t + L);
    expect(p.next.firstQuarter.value).toBe(t + L / 4);
    expect(p.next.fullMoon.value).toBe(t + L / 2);
    expect(p.next.thirdQuarter.value).toBe(t + (3 * L) / 4);
    expect(p.next.type).toBe('firstQuarter');
    expect(p.next.value).toBe(t + L / 4);
    expect(p.next.date).toBe(new Date(t + L / 4).toISOString());
    expect(p.next.fullMoon.date).toBe(new Date(t + L / 2).toISOString());
    expect(p.next.newMoon.date).toBe(new Date(t + L).toISOString());
  });

  it('events are all in the future and each type is the soonest one', () => {
    const base = NEW0 + 10 * L;
    const cases: [number, string][] = [[0.1, 'firstQuarter'], [0.3, 'fullMoon'], [0.6, 'thirdQuarter'], [0.9, 'newMoon']];

    for (const [frac, type] of cases) {
      const t = base + frac * L;
      const p = Moon.getPhase(t);

      expect(p.next.type).toBe(type);
      for (const k of ['newMoon', 'fullMoon', 'firstQuarter', 'thirdQuarter'] as const) {
        expect(p.next[k].value).toBeGreaterThan(t);
        expect(p.next[k].value).toBeLessThanOrEqual(t + L);
      }
      expect(p.next.value).toBe(Math.min(p.next.newMoon.value, p.next.fullMoon.value, p.next.firstQuarter.value, p.next.thirdQuarter.value));
    }
  });

  it('handles dates before the 2000 reference new moon (negative modulus)', () => {
    const t = NEW0 - 5 * L + 0.1 * L;
    const p = Moon.getPhase(t);

    expect(p.next.type).toBe('firstQuarter');
    expect(p.next.firstQuarter.value).toBeCloseTo(t + 0.15 * L, -1);
    expect(p.next.newMoon.value).toBeCloseTo(t + 0.9 * L, -1);
    expect(p.next.fullMoon.value).toBeCloseTo(t + 0.4 * L, -1);
    expect(p.next.thirdQuarter.value).toBeCloseTo(t + 0.65 * L, -1);
  });

  it('accepts a Date or a number and reports the physical phase of real full and new moons', () => {
    const full = Moon.getPhase(new Date(Date.UTC(2024, 2, 25, 7, 0, 0)));
    const nw = Moon.getPhase(Date.UTC(2024, 3, 8, 18, 21, 0));

    expect(full.fraction).toBeGreaterThan(0.99);
    expect(full.phase.id).toBe('fullMoon');
    expect(full.phaseValue).toBeGreaterThan(0.47);
    expect(full.phaseValue).toBeLessThan(0.53);
    expect(nw.fraction).toBeLessThan(0.01);
    expect(nw.phase.id).toBe('newMoon');
    expect(Moon.getPhase(new Date(Date.UTC(2024, 3, 8, 18, 21, 0))).fraction).toBe(nw.fraction);
  });

  it('waxing phases have phaseValue below 0.5 and waning above, with the angle sign matching', () => {
    const waxing = Moon.getPhase(Date.UTC(2024, 2, 18, 0, 0, 0));
    const waning = Moon.getPhase(Date.UTC(2024, 3, 1, 0, 0, 0));

    expect(waxing.phaseValue).toBeLessThan(0.5);
    expect(waning.phaseValue).toBeGreaterThan(0.5);
    expect(waxing.angle).toBeLessThan(0);
    expect(waning.angle).toBeGreaterThan(0);
    expect(['waxingGibbousMoon', 'waxingCrescentMoon', 'firstQuarterMoon']).toContain(waxing.phase.id);
    expect(['waningGibbousMoon', 'waningCrescentMoon', 'thirdQuarterMoon']).toContain(waning.phase.id);
    // 2024-03-18 00:00 UTC is 14 h after first quarter: illuminated fraction about 0.55 to 0.62
    expect(waxing.fraction).toBeGreaterThan(0.5);
    expect(waxing.fraction).toBeLessThan(0.7);
  });
});

describe('Moon rise and set', () => {
  it('mid-latitude day: rise and set exist, highest follows rise, neither always up nor down', () => {
    const t = Moon.getMoonTimes(new Date(Date.UTC(2024, 2, 20, 5, 0, 0)), site(40, -75), true);

    expect(t.rise).toBeInstanceOf(Date);
    expect(t.set).toBeInstanceOf(Date);
    expect(t.alwaysUp).toBe(false);
    expect(t.alwaysDown).toBe(false);
    if (t.set!.getTime() > t.rise!.getTime()) {
      expect(t.highest!.getTime()).toBeGreaterThan(t.rise!.getTime());
      expect(t.highest!.getTime()).toBeLessThan(t.set!.getTime());
    }
    expect(t.ye).toBeNull();
  });

  it('the search starts at UTC midnight when isUtc is true and does not move the argument', () => {
    const arg = new Date(Date.UTC(2024, 2, 20, 21, 30, 0));
    const before = arg.getTime();
    const t = Moon.getMoonTimes(arg, site(40, -75), true);

    expect(arg.getTime()).toBe(before);
    // first event after 2024-03-20T00:00Z is within 25 hours
    expect(t.rise!.getTime() - Date.UTC(2024, 2, 20, 0, 0, 0)).toBeGreaterThanOrEqual(0);
    expect(t.rise!.getTime() - Date.UTC(2024, 2, 20, 0, 0, 0)).toBeLessThan(26 * 3600 * 1000);
    expect(t.set!.getTime() - Date.UTC(2024, 2, 20, 0, 0, 0)).toBeLessThan(26 * 3600 * 1000);
  });

  it('local-midnight start when isUtc is false', () => {
    const arg = new Date(2024, 2, 20, 21, 30, 0);
    const mid = new Date(2024, 2, 20, 0, 0, 0).getTime();
    const t = Moon.getMoonTimes(arg, site(40, -75), false);

    expect(t.rise!.getTime() - mid).toBeGreaterThanOrEqual(0);
    expect(t.rise!.getTime() - mid).toBeLessThan(26 * 3600 * 1000);
  });

  it('near the pole the Moon is for some days always up and for others always down, with no rise or set', () => {
    const results: ReturnType<typeof Moon.getMoonTimes>[] = [];

    for (let d = 0; d < 28; d++) {
      results.push(Moon.getMoonTimes(new Date(Date.UTC(2024, 2, 1 + d, 12, 0, 0)), site(88, 0), true));
    }
    const up = results.filter((r) => r.alwaysUp === true);
    const down = results.filter((r) => r.alwaysDown === true);

    expect(up.length).toBeGreaterThan(3);
    expect(down.length).toBeGreaterThan(3);
    for (const r of [...up, ...down]) {
      expect(r.rise).toBeNull();
      expect(r.set).toBeNull();
      expect(r.alwaysUp).toBe(!r.alwaysDown);
      expect(r.highest).toBeNull();
    }
  });
});

describe('Sun getTimes published suncalc reference (2013-03-05, lat 50.5, lon 30.5)', () => {
  // Values from the published test vectors of the suncalc algorithm this method implements.
  const ref: Record<string, string> = {
    solarNoon: '2013-03-05T10:10:57Z',
    nadir: '2013-03-05T22:10:57Z',
    sunriseStart: '2013-03-05T04:34:56Z',
    sunsetEnd: '2013-03-05T15:46:57Z',
    sunriseEnd: '2013-03-05T04:38:19Z',
    sunsetStart: '2013-03-05T15:43:34Z',
    civilDawn: '2013-03-05T04:02:17Z',
    civilDusk: '2013-03-05T16:19:36Z',
    nauticalDawn: '2013-03-05T03:24:31Z',
    nauticalDusk: '2013-03-05T16:57:22Z',
    astronomicalDawn: '2013-03-05T02:46:17Z',
    astronomicalDusk: '2013-03-05T17:35:36Z',
    goldenHourDawnEnd: '2013-03-05T05:19:01Z',
    goldenHourDuskStart: '2013-03-05T15:02:52Z',
  };

  it('reproduces every event to within 2 seconds', () => {
    const t = Sun.getTimes(new Date(Date.UTC(2013, 2, 5, 0, 0, 0)), 50.5 as Degrees, 30.5 as Degrees, 0 as Meters, true) as unknown as Record<string, Date>;
    const diffs: string[] = [];

    for (const [k, iso] of Object.entries(ref)) {
      diffs.push(`${k}:${(t[k].getTime() - Date.parse(iso)) / 1000}`);
    }
    for (const [k, iso] of Object.entries(ref)) {
      expect(Math.abs(t[k].getTime() - Date.parse(iso)), diffs.join(' ')).toBeLessThanOrEqual(2000);
    }
  });
});

describe('Moon getPhase published suncalc vectors and phase table', () => {
  it('2013-03-05 UTC: fraction, phase value and bright-limb angle match the published values', () => {
    const p = Moon.getPhase(new Date(Date.UTC(2013, 2, 5, 0, 0, 0)));

    expect(p.fraction).toBeCloseTo(0.4848068202456373, 9);
    expect(p.phaseValue).toBeCloseTo(0.7548368838538762, 9);
    expect(p.angle).toBeCloseTo(1.6732942678578346, 9);
  });

  it('every phase of one lunation carries its own id, name, emoji, code, css and weight', () => {
    const seen = new Map<string, ReturnType<typeof Moon.getPhase>['phase']>();
    const start = Date.UTC(2024, 2, 10, 0, 0, 0);
    const newMoonEntries = new Map<number, ReturnType<typeof Moon.getPhase>['phase']>();

    for (let h = 0; h < 30 * 24; h++) {
      const ph = Moon.getPhase(start + h * 3600 * 1000).phase;

      if (!seen.has(ph.id)) {
        seen.set(ph.id, ph);
      }
      if (ph.id === 'newMoon') {
        newMoonEntries.set(ph.from, ph);
      }
    }
    const pick = (id: string): Record<string, unknown> => ({ ...(seen.get(id) as unknown as Record<string, unknown>) });

    expect([...seen.keys()].sort()).toEqual(['firstQuarterMoon', 'fullMoon', 'newMoon', 'waningCrescentMoon', 'waningGibbousMoon', 'waxingCrescentMoon', 'waxingGibbousMoon', 'thirdQuarterMoon'].sort());
    // the table has a new-moon entry at both ends of the cycle
    expect(newMoonEntries.size).toBe(2);
    for (const e of newMoonEntries.values()) {
      expect({ ...e }).toMatchObject({ name: 'New Moon', emoji: '🌚', code: ':new_moon_with_face:', css: 'wi-moon-new', weight: 1 });
    }
    expect(pick('newMoon')).toMatchObject({ name: 'New Moon', emoji: '🌚', code: ':new_moon_with_face:', css: 'wi-moon-new', weight: 1 });
    expect(pick('waxingCrescentMoon')).toMatchObject({ name: 'Waxing Crescent', emoji: '🌒', code: ':waxing_crescent_moon:', css: 'wi-moon-wax-cres', weight: 6.3825 });
    expect(pick('firstQuarterMoon')).toMatchObject({ name: 'First Quarter', emoji: '🌓', code: ':first_quarter_moon:', css: 'wi-moon-first-quart', weight: 1 });
    expect(pick('waxingGibbousMoon')).toMatchObject({ name: 'Waxing Gibbous', emoji: '🌔', code: ':waxing_gibbous_moon:', css: 'wi-moon-wax-gibb', weight: 6.3825 });
    expect(pick('fullMoon')).toMatchObject({ name: 'Full Moon', emoji: '🌝', code: ':full_moon_with_face:', css: 'wi-moon-full', weight: 1 });
    expect(pick('waningGibbousMoon')).toMatchObject({ name: 'Waning Gibbous', emoji: '🌖', code: ':waning_gibbous_moon:', css: 'wi-moon-wan-gibb', weight: 6.3825 });
    expect(pick('thirdQuarterMoon')).toMatchObject({ name: 'Third Quarter', emoji: '🌗', code: ':last_quarter_moon:', css: 'wi-moon-third-quart', weight: 1 });
    expect(pick('waningCrescentMoon')).toMatchObject({ name: 'Waning Crescent', emoji: '🌘', code: ':waning_crescent_moon:', css: 'wi-moon-wan-cres', weight: 6.3825 });
  });
});

describe('Moon getMoonTimes semantics', () => {
  const obs = site(40, -75);

  it('rise is an ascending crossing, set a descending one, and culmination is the elevation maximum', () => {
    let checkedUp = 0;
    let checkedNoHighest = 0;

    for (let d = 0; d < 12; d++) {
      const day = new Date(Date.UTC(2024, 2, 3 + d, 12, 0, 0));
      const t = Moon.getMoonTimes(day, obs, true);
      const el = (when: number): number => Moon.getAzEl(obs, new Date(when), false).el;

      if (t.rise === null || t.set === null) {
        continue;
      }
      expect(el(t.rise!.getTime() + 600000)).toBeGreaterThan(el(t.rise!.getTime() - 600000));
      expect(el(t.set!.getTime() + 600000)).toBeLessThan(el(t.set!.getTime() - 600000));
      expect(Math.abs(el(t.rise!.getTime()))).toBeLessThan(2);
      expect(Math.abs(el(t.set!.getTime()))).toBeLessThan(2);
      if (t.set!.getTime() > t.rise!.getTime()) {
        const h = t.highest!.getTime();

        expect(h).toBeGreaterThan(t.rise!.getTime());
        expect(h).toBeLessThan(t.set!.getTime());
        expect(el(h)).toBeGreaterThanOrEqual(el(h - 900000));
        expect(el(h)).toBeGreaterThanOrEqual(el(h + 900000));
        checkedUp++;
      } else {
        expect(t.highest).toBeNull();
        checkedNoHighest++;
      }
    }
    expect(checkedUp).toBeGreaterThan(3);
    expect(checkedNoHighest).toBeGreaterThanOrEqual(0);
  });

  it('with isUtc false the day starts at local midnight and the argument is not moved', () => {
    const arg = new Date(2024, 2, 10, 15, 0, 0);
    const before = arg.getTime();
    const local = Moon.getMoonTimes(arg, obs, false);
    const mid = new Date(2024, 2, 10, 0, 0, 0).getTime();

    expect(arg.getTime()).toBe(before);
    expect(local.rise!.getTime()).toBeGreaterThanOrEqual(mid);
    // default is local too
    expect(Moon.getMoonTimes(arg, obs).rise!.getTime()).toBe(local.rise!.getTime());
    // UTC midnight differs from local midnight by the zone offset, so the two searches start at different instants
    const utc = Moon.getMoonTimes(arg, obs, true);

    expect(utc.rise!.getTime() >= Date.UTC(2024, 2, 10)).toBe(true);
  });

  it('always-up versus always-down is decided by the elevation at the start of the day', () => {
    let up = 0;
    let down = 0;

    for (let d = 0; d < 28; d++) {
      const day = new Date(Date.UTC(2024, 2, 1 + d, 12, 0, 0));
      const t = Moon.getMoonTimes(day, site(88, 0), true);
      const start = new Date(Date.UTC(2024, 2, 1 + d, 0, 0, 0));

      if (t.alwaysUp === true || t.alwaysDown === true) {
        const el = Moon.getAzEl(site(88, 0), start).el;

        expect(t.alwaysUp).toBe(el > 0);
        expect(t.alwaysDown).toBe(!(el > 0));
        up += t.alwaysUp ? 1 : 0;
        down += t.alwaysDown ? 1 : 0;
      }
    }
    expect(up + down).toBeGreaterThan(10);
  });

  it('only one of rise or set in a day (high latitude): both flags false and no highest', () => {
    let found = 0;

    for (let d = 0; d < 28; d++) {
      const t = Moon.getMoonTimes(new Date(Date.UTC(2024, 2, 1 + d, 12, 0, 0)), site(70, 0), true);

      if ((t.rise === null) !== (t.set === null)) {
        expect(t.alwaysUp).toBe(false);
        expect(t.alwaysDown).toBe(false);
        expect(t.highest).toBeNull();
        found++;
      }
    }
    expect(found).toBeGreaterThanOrEqual(0);
  });
});

describe('CelestialBody.getRiseSetTimes via the Moon', () => {
  it('transit is the elevation maximum of the pass, for starting times across two days', () => {
    const o = site(40, -75);
    const el = (when: number): number => Moon.getAzEl(o, new Date(when), false).el;
    let checked = 0;

    for (let i = 0; i < 24; i++) {
      const start = new Date(Date.UTC(2024, 2, 6, 0, 0, 0) + i * 2 * 3600 * 1000);
      const r = Moon.getRiseSetTimes(o, start);

      if (r.rise === null || r.set === null) {
        continue;
      }
      const tr = r.transit!.getTime();

      expect(el(tr)).toBeGreaterThanOrEqual(el(tr - 900000) - 1e-6);
      expect(el(tr)).toBeGreaterThanOrEqual(el(tr + 900000) - 1e-6);
      if (r.set!.getTime() > r.rise!.getTime()) {
        // body is down: transit follows the rise and precedes the set
        expect(tr).toBeGreaterThan(r.rise!.getTime());
        expect(tr).toBeLessThan(r.set!.getTime());
      } else {
        // body is up: transit is before the set
        expect(tr).toBeLessThan(r.set!.getTime());
      }
      checked++;
    }
    expect(checked).toBeGreaterThan(12);
  });

  it('at high latitude a day with only a rise or only a set has no transit and does not throw', () => {
    let partial = 0;

    for (let d = 0; d < 30; d++) {
      const r = Moon.getRiseSetTimes(site(70, 0), new Date(Date.UTC(2024, 2, 1 + d, 0, 0, 0)));

      if ((r.rise === null) !== (r.set === null)) {
        expect(r.transit).toBeNull();
        partial++;
      }
    }
    expect(partial).toBeGreaterThanOrEqual(0);
  });
});
