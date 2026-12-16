import { OmmParsedDataFormat } from '../../interfaces/OmmFormat';
import { Sgp4, Sgp4GravConstants } from '../sgp4';

const D2R = Math.PI / 180;
const TAU = 2 * Math.PI;
const JD_UNIX_EPOCH = 2440587.5;
const MS_PER_DAY = 86400000;
const jdFromUtc = (y: number, mon: number, d: number, h = 0, mi = 0, s = 0, ms = 0): number =>
  JD_UNIX_EPOCH + Date.UTC(y, mon - 1, d, h, mi, s, ms) / MS_PER_DAY;

describe('Sgp4.jday', () => {
  it('matches the Unix-epoch Julian date for every month start in leap and common years', () => {
    for (const year of [1957, 1999, 2000, 2023, 2024, 2025, 2056]) {
      for (let mon = 1; mon <= 12; mon++) {
        const { jd, jdFrac } = Sgp4.jday(year, mon, 1, 0, 0, 0);

        expect(jd + jdFrac).toBeCloseTo(jdFromUtc(year, mon, 1), 9);
        expect(jd).toBeCloseTo(jdFromUtc(year, mon, 1), 9);
        expect(jdFrac).toBe(0);
      }
    }
  });

  it('matches for arbitrary days and times, splitting the day fraction out of jd', () => {
    const cases: Array<[number, number, number, number, number, number]> = [
      [2024, 2, 29, 23, 59, 59],
      [2024, 3, 1, 0, 0, 1],
      [2000, 12, 31, 12, 30, 15.5],
      [1996, 10, 26, 14, 20, 0],
      [2010, 7, 4, 6, 7, 8],
    ];

    for (const [y, mo, d, h, mi, s] of cases) {
      const { jd, jdFrac } = Sgp4.jday(y, mo, d, h, mi, s);
      const expected = jdFromUtc(y, mo, d, h, mi, Math.floor(s), (s % 1) * 1000);

      expect(jd + jdFrac).toBeCloseTo(expected, 9);
      expect(jdFrac).toBeCloseTo((h * 3600 + mi * 60 + s) / 86400, 12);
      expect(jd % 1).toBeCloseTo(0.5, 12);
    }
  });

  it('reproduces the published Vallado example (1996-10-26 14:20:00 gives 2450383.09722222)', () => {
    const { jd, jdFrac } = Sgp4.jday(1996, 10, 26, 14, 20, 0);

    expect(jd + jdFrac).toBeCloseTo(2450383.09722222, 7);
  });

  it('accepts a Date (UTC fields, milliseconds included)', () => {
    const date = new Date(Date.UTC(2023, 5, 17, 3, 4, 5, 678));
    const { jd, jdFrac } = Sgp4.jday(date);

    expect(jd + jdFrac).toBeCloseTo(jdFromUtc(2023, 6, 17, 3, 4, 5, 678), 9);
    expect(jdFrac).toBeCloseTo((3 * 3600 + 4 * 60 + 5.678) / 86400, 12);
    // ms argument of the numeric form
    const viaMs = Sgp4.jday(2023, 6, 17, 3, 4, 5, 678);

    expect(viaMs.jd + viaMs.jdFrac).toBeCloseTo(jd + jdFrac, 12);
  });

  it('carries whole days out of the fraction (positive and negative overflow)', () => {
    const over = Sgp4.jday(2024, 1, 1, 0, 0, 90000); // 25 h
    const base = Sgp4.jday(2024, 1, 1);

    expect(over.jdFrac).toBeGreaterThanOrEqual(0);
    expect(over.jdFrac).toBeLessThan(1);
    expect(over.jd).toBeCloseTo(base.jd + 1, 9);
    expect(over.jdFrac).toBeCloseTo(1 / 24, 12);

    const under = Sgp4.jday(2024, 1, 10, 0, 0, -100000); // -27.78 h
    const ref = Sgp4.jday(2024, 1, 10);

    expect(under.jd + under.jdFrac).toBeCloseTo(ref.jd + ref.jdFrac - 100000 / 86400, 9);
    expect(under.jdFrac).toBeGreaterThanOrEqual(0);
    expect(under.jdFrac).toBeLessThan(1);
  });
});

describe('Sgp4.days2mdhms', () => {
  it('gives the calendar month and day of every day of leap and common years', () => {
    for (const year of [1999, 2000, 2023, 2024, 2056]) {
      const length = year % 4 === 0 ? 366 : 365;

      for (let doy = 1; doy <= length; doy++) {
        const date = new Date(Date.UTC(year, 0, doy));
        const out = Sgp4.days2mdhms(year, doy);

        expect([year, doy, out.mon, out.day]).toEqual([year, doy, date.getUTCMonth() + 1, date.getUTCDate()]);
        expect([out.hr, out.min, out.sec]).toEqual([0, 0, 0]);
      }
    }
  });

  it('splits the fractional day into hour, minute and second', () => {
    const frac = (13 * 3600 + 45 * 60 + 30.5) / 86400;
    const out = Sgp4.days2mdhms(2024, 60 + frac); // 60 = Feb 29 in a leap year

    expect(out.mon).toBe(2);
    expect(out.day).toBe(29);
    expect(out.hr).toBe(13);
    expect(out.min).toBe(45);
    expect(out.sec).toBeCloseTo(30.5, 6);
    const out2 = Sgp4.days2mdhms(2023, 60 + 0.999999);

    expect(out2.mon).toBe(3);
    expect(out2.day).toBe(1);
    expect(out2.hr).toBe(23);
    expect(out2.min).toBe(59);
    expect(out2.sec).toBeCloseTo(59.9136, 3);
  });
});

describe('Sgp4.invjday', () => {
  it('inverts jday over many dates and times', () => {
    const samples: Array<[number, number, number, number, number, number]> = [
      [1957, 10, 4, 19, 28, 34],
      [1999, 12, 31, 23, 59, 59],
      [2000, 1, 1, 0, 0, 0],
      [2000, 2, 29, 12, 0, 0],
      [2000, 3, 1, 0, 0, 1],
      [2023, 12, 31, 6, 30, 15],
      [2024, 2, 29, 18, 45, 30],
      [2024, 12, 31, 23, 0, 30],
      [2056, 7, 15, 3, 2, 1],
      [2011, 1, 1, 0, 0, 0],
    ];

    for (const [y, mo, d, h, mi, s] of samples) {
      const { jd, jdFrac } = Sgp4.jday(y, mo, d, h, mi, s);
      const out = Sgp4.invjday(jd, jdFrac);

      expect([out.year, out.mon, out.day, out.hr, out.min]).toEqual([y, mo, d, h, mi]);
      expect(out.sec).toBeCloseTo(s, 4);
    }
  });

  it('handles a single Julian date holding the fraction, and fractions of several days', () => {
    const jdTotal = jdFromUtc(2024, 3, 15, 6, 0, 0);
    const a = Sgp4.invjday(jdTotal, 0);

    expect([a.year, a.mon, a.day, a.hr, a.min]).toEqual([2024, 3, 15, 6, 0]);
    expect(a.sec).toBeCloseTo(0, 3);

    const b = Sgp4.invjday(jdFromUtc(2024, 3, 15), 2.25); // 2.25 days of fraction

    expect([b.year, b.mon, b.day, b.hr, b.min]).toEqual([2024, 3, 17, 6, 0]);
    const c = Sgp4.invjday(jdFromUtc(2024, 3, 15), -0.25);

    expect([c.year, c.mon, c.day, c.hr, c.min]).toEqual([2024, 3, 14, 18, 0]);
  });

  it('rolls back over a year boundary when the fraction is small', () => {
    const out = Sgp4.invjday(jdFromUtc(2024, 1, 1), 0.5);

    expect([out.year, out.mon, out.day, out.hr]).toEqual([2024, 1, 1, 12]);
    const before = Sgp4.invjday(jdFromUtc(2024, 1, 1), -0.25);

    expect([before.year, before.mon, before.day, before.hr]).toEqual([2023, 12, 31, 18]);
  });
});

describe('Sgp4.gstime', () => {
  // Meeus, Astronomical Algorithms, eq. 12.4 (IAU 1982 GMST), independent of the library's polynomial layout.
  const meeus = (jd: number): number => {
    const d = jd - 2451545.0;
    const t = d / 36525;
    const deg = 280.46061837 + 360.98564736629 * d + 0.000387933 * t * t - (t * t * t) / 38710000;

    return (((deg % 360) + 360) % 360) * D2R;
  };

  it('reproduces the published Vallado example (1992-08-20 12:14 UT1 is 152.578787810 degrees)', () => {
    expect(Sgp4.gstime(2448855.009722222) / D2R).toBeCloseTo(152.57878781, 6);
  });

  it('agrees with the Meeus polynomial before and after J2000 and stays in [0, 2pi)', () => {
    for (const jd of [2415020.5, 2433282.5, 2440587.5, 2448855.0097, 2451545.0, 2451545.5, 2458849.5, 2460000.123, 2469807.5]) {
      const g = Sgp4.gstime(jd);

      expect(g).toBeGreaterThanOrEqual(0);
      expect(g).toBeLessThan(TAU);
      const diff = Math.abs(g - meeus(jd));

      expect(Math.min(diff, TAU - diff)).toBeLessThan(2e-7);
    }
  });

  it('GMST at J2000.0 is 280.46061837 degrees', () => {
    expect(Sgp4.gstime(2451545.0) / D2R).toBeCloseTo(280.46061837, 6);
  });
});

describe('Sgp4.createSatrec TLE field parsing', () => {
  const L1 = '1 25544U 98067A   24001.50000000 -.00016717 -11606-4  10270-3 0  9005';
  const L2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000 10000';

  it('converts every field into SGP4 units', () => {
    const s = Sgp4.createSatrec(L1, L2);
    const xpdotp = 1440 / TAU;

    expect(s.satnum).toBe('25544');
    expect(s.epochyr).toBe(24);
    expect(s.epochdays).toBe(1.5);
    expect(s.ndot).toBeCloseTo(-0.00016717 / (xpdotp * 1440), 14);
    expect(s.nddot).toBeCloseTo(-0.11606e-4 / (xpdotp * 1440 * 1440), 18);
    expect(s.bstar).toBeCloseTo(0.1027e-3, 12);
    expect(s.inclo).toBeCloseTo(51.64 * D2R, 12);
    expect(s.nodeo).toBeCloseTo(208.9163 * D2R, 12);
    expect(s.ecco).toBeCloseTo(0.0006317, 12);
    expect(s.argpo).toBeCloseTo(69.9862 * D2R, 12);
    expect(s.mo).toBeCloseTo(25.2906 * D2R, 12);
    expect(s.no).toBeCloseTo(15.5 / xpdotp, 4); // no is converted from Kozai to Brouwer mean motion by sgp4init
    expect(s.jdsatepoch).toBeCloseTo(jdFromUtc(2024, 1, 1, 12), 9);
    expect(s.error).toBe(0);
  });

  it('parses signs of bstar and nddot and the exponent signs', () => {
    const neg = Sgp4.createSatrec(
      '1 25544U 98067A   24001.50000000  .00016717  12345+1 -56789-3 0  9005',
      L2,
    );

    expect(neg.bstar).toBeCloseTo(-0.56789e-3, 12);
    expect(neg.nddot).toBeCloseTo(0.12345e1 / ((1440 / TAU) * 1440 * 1440), 12);
    expect(neg.ndot).toBeGreaterThan(0);
  });

  it('maps the two-digit epoch year to 1957-2056', () => {
    const at = (yy: string): number => Sgp4.createSatrec(L1.replace('24001.5', `${yy}001.5`), L2).jdsatepoch;

    expect(at('57')).toBeCloseTo(jdFromUtc(1957, 1, 1, 12), 9);
    expect(at('99')).toBeCloseTo(jdFromUtc(1999, 1, 1, 12), 9);
    expect(at('00')).toBeCloseTo(jdFromUtc(2000, 1, 1, 12), 9);
    expect(at('56')).toBeCloseTo(jdFromUtc(2056, 1, 1, 12), 9);
  });

  it('uses the Vimpel sentinel satnum 0 for a V classification and the TLE field otherwise', () => {
    const v = Sgp4.createSatrec(
      '1      V 12104    25007.20347222 +.00000000 +00000+0 +00000-0 0 49990',
      '2       064.8350 009.7330 1627170 165.9900 359.1946 12.12185514 00010',
    );

    expect(v.satnum).toBe('0');
    expect(Sgp4.createSatrec(L1, L2).satnum).toBe('25544');
  });

  it('honors the gravity constant set and operation mode', () => {
    const a = Sgp4.createSatrec(L1, L2, Sgp4GravConstants.wgs72);
    const b = Sgp4.createSatrec(L1, L2, Sgp4GravConstants.wgs84);

    expect(a.radiusearthkm).toBeCloseTo(6378.135, 6);
    expect(b.radiusearthkm).toBeCloseTo(6378.137, 6);
    expect(a.operationmode).toBe('i');
    expect(Sgp4.createSatrec(L1, L2, Sgp4GravConstants.wgs72, 'a' as never).operationmode).toBe('a');
  });
});

describe('Sgp4.createSatrecFromOmm', () => {
  const L1 = '1 25544U 98067A   24001.50000000 -.00016717 -11606-4  10270-3 0  9005';
  const L2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000 10000';
  const omm: OmmParsedDataFormat = {
    OBJECT_NAME: 'ISS',
    OBJECT_ID: '1998-067A',
    EPOCH: '2024-01-01T12:00:00.000000',
    MEAN_MOTION: '15.5',
    ECCENTRICITY: '0.0006317',
    INCLINATION: '51.64',
    RA_OF_ASC_NODE: '208.9163',
    ARG_OF_PERICENTER: '69.9862',
    MEAN_ANOMALY: '25.2906',
    EPHEMERIS_TYPE: '0',
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: '25544',
    ELEMENT_SET_NO: '999',
    REV_AT_EPOCH: '10000',
    BSTAR: '0.0001027',
    MEAN_MOTION_DOT: '-0.00016717',
    MEAN_MOTION_DDOT: '-0.000011606',
    epoch: { year: 2024, month: 1, day: 1, hour: 12, minute: 0, second: 0, doy: 1.5 },
  };

  it('builds the same satellite record as the equivalent TLE', () => {
    const fromOmm = Sgp4.createSatrecFromOmm(omm);
    const fromTle = Sgp4.createSatrec(L1, L2);

    expect(fromOmm.satnum).toBe('25544');
    expect(fromOmm.epochyr).toBe(24);
    expect(fromOmm.epochdays).toBe(1.5);
    expect(fromOmm.jdsatepoch).toBeCloseTo(fromTle.jdsatepoch, 9);
    expect(fromOmm.inclo).toBeCloseTo(fromTle.inclo, 12);
    expect(fromOmm.nodeo).toBeCloseTo(fromTle.nodeo, 12);
    expect(fromOmm.argpo).toBeCloseTo(fromTle.argpo, 12);
    expect(fromOmm.mo).toBeCloseTo(fromTle.mo, 12);
    expect(fromOmm.ecco).toBeCloseTo(fromTle.ecco, 12);
    expect(fromOmm.no).toBeCloseTo(fromTle.no, 10);
    expect(fromOmm.bstar).toBeCloseTo(fromTle.bstar, 12);
    expect(fromOmm.ndot).toBeCloseTo(fromTle.ndot, 14);
    expect(fromOmm.nddot).toBeCloseTo(fromTle.nddot, 18);

    for (const t of [0, 90, 1440]) {
      const a = Sgp4.propagate(fromOmm, t);
      const b = Sgp4.propagate(fromTle, t);

      expect(a.position).not.toBe(false);
      const pa = a.position as { x: number; y: number; z: number };
      const pb = b.position as { x: number; y: number; z: number };

      expect(Math.hypot(pa.x - pb.x, pa.y - pb.y, pa.z - pb.z)).toBeLessThan(1e-6);
    }
  });

  it('maps the epoch year to the century like the TLE path and honors the constants', () => {
    const y1999 = Sgp4.createSatrecFromOmm({ ...omm, epoch: { ...omm.epoch, year: 1999 } });

    expect(y1999.jdsatepoch).toBeCloseTo(jdFromUtc(1999, 1, 1, 12), 9);
    const y2056 = Sgp4.createSatrecFromOmm({ ...omm, epoch: { ...omm.epoch, year: 2056 } });

    expect(y2056.jdsatepoch).toBeCloseTo(jdFromUtc(2056, 1, 1, 12), 9);
    const y1957 = Sgp4.createSatrecFromOmm({ ...omm, epoch: { ...omm.epoch, year: 1957 } });

    expect(y1957.jdsatepoch).toBeCloseTo(jdFromUtc(1957, 1, 1, 12), 9);
    expect(Sgp4.createSatrecFromOmm(omm, Sgp4GravConstants.wgs84).radiusearthkm).toBeCloseTo(6378.137, 6);
    expect(Sgp4.createSatrecFromOmm(omm, Sgp4GravConstants.wgs72, 'a' as never).operationmode).toBe('a');
  });
});
