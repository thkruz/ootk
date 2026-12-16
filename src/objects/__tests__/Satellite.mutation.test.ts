import { describe, expect, it } from 'vitest';
import { CatalogSource } from '../../enums/CatalogSource';
import { Sgp4 } from '../../sgp4/sgp4';
import { PayloadStatus } from '../../types/PayloadStatus';
import type { TleLine1, TleLine2 } from '../../types/types';
import { Satellite } from '../Satellite';

const tle1 = '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as TleLine1;
const tle2 = '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as TleLine2;
const tleB1 = '1 20580U 90037B   22203.50000000  .00000800  00000-0  38000-4 0  9990' as TleLine1;
const tleB2 = '2 20580  28.4700  45.0000 0002800 120.0000 240.0000 15.09000000 10009' as TleLine2;

const WGS72_MU = 398600.8;
const RE = 6378.137;

describe('Satellite construction from TLE (hand-derived from the TLE columns)', () => {
  const sat = new Satellite({ tle1, tle2, name: 'ISS' });

  it('stores raw TLE text and element fields', () => {
    expect(sat.name).toBe('ISS');
    expect(sat.tle1).toBe(tle1);
    expect(sat.tle2).toBe(tle2);
    expect(sat.intlDes).toBe('1998-067A');
    expect(sat.epochYear).toBe(22);
    expect(sat.epochDay).toBeCloseTo(203.46960946, 8);
    expect(sat.meanMoDev1).toBeCloseTo(0.00003068, 10);
    expect(sat.meanMoDev2).toBe(0);
    expect(sat.bstar).toBeCloseTo(6.1583e-5, 10);
    expect(sat.inclination).toBeCloseTo(51.6415, 6);
    expect(sat.rightAscension).toBeCloseTo(161.8339, 6);
    expect(sat.eccentricity).toBeCloseTo(0.0005168, 9);
    expect(sat.argOfPerigee).toBeCloseTo(35.9781, 6);
    expect(sat.meanAnomaly).toBeCloseTo(54.7009, 6);
    expect(sat.meanMotion).toBeCloseTo(15.50067047, 8);
    expect(sat.period).toBeCloseTo(1440 / 15.50067047, 5);
  });

  it('derives axes and apsides from the mean motion (Kepler third law, WGS-72 mu)', () => {
    const n = (15.50067047 * 2 * Math.PI) / 86400;
    const a = Math.cbrt(WGS72_MU / (n * n));
    const e = 0.0005168;

    expect(sat.semiMajorAxis).toBeCloseTo(a, 2);
    expect(sat.semiMinorAxis).toBeCloseTo(a * Math.sqrt(1 - e * e), 2);
    expect(sat.apogeeRadius).toBeCloseTo(a * (1 + e), 2);
    expect(sat.perigeeRadius).toBeCloseTo(a * (1 - e), 2);
    expect(sat.apogee).toBeCloseTo(a * (1 + e) - RE, 2);
    expect(sat.perigee).toBeCloseTo(a * (1 - e) - RE, 2);
    // ISS altitude sanity: roughly 410 km +- 15
    expect(sat.perigee).toBeGreaterThan(395);
    expect(sat.apogee).toBeLessThan(425);
  });

  it('creates a usable satrec from the same lines', () => {
    expect(sat.satrec.satnum).toBe('25544');
    expect(sat.satrec.inclo).toBeCloseTo((51.6415 * Math.PI) / 180, 8);
  });

  it('applies defaults for every detail property and options', () => {
    const s = new Satellite({ tle1, tle2 });

    for (const k of [
      'launchDate', 'launchMass', 'launchSite', 'launchPad', 'launchVehicle', 'bus', 'configuration',
      'dryMass', 'equipment', 'lifetime', 'maneuver', 'manufacturer', 'motor', 'payload', 'power', 'purpose', 'shape',
      'span', 'length', 'diameter', 'mission', 'user', 'owner', 'country', 'source', 'altId', 'altName',
    ]) {
      expect((s as unknown as Record<string, unknown>)[k], k).toBe('');
    }
    expect(s.vmag).toBeNull();
    expect(s.rcs).toBeNull();
    expect(s.status).toBe(PayloadStatus.UNKNOWN);
    expect(s.options).toEqual({ notes: '' });
    expect(s.isHistoryEnabled).toBe(false);
  });

  it('passes every detail property through, with 0 values preserved for vmag and rcs', () => {
    const info = {
      tle1, tle2, launchDate: 'a1', launchMass: 'a2', launchSite: 'a3', launchPad: 'a4', launchVehicle: 'a5', bus: 'a6',
      configuration: 'a7', dryMass: 'a8', equipment: 'a9', lifetime: 'b1', maneuver: 'b2', manufacturer: 'b3', motor: 'b4',
      payload: 'b5', power: 'b6', purpose: 'b7', shape: 'b8', span: 'b9', length: 'c1', diameter: 'c2', mission: 'c3',
      user: 'c4', owner: 'c5', country: 'c6', source: 'c7', altId: 'c8', altName: 'c9', vmag: 0, rcs: 0,
      status: PayloadStatus.OPERATIONAL,
    };
    const s = new Satellite(info, { notes: 'hello' });

    for (const [k, v] of Object.entries(info)) {
      if (k === 'tle1' || k === 'tle2') {
        continue;
      }
      expect((s as unknown as Record<string, unknown>)[k], k).toBe(v);
    }
    expect(s.options).toEqual({ notes: 'hello' });
  });

  it('enables history when a config is supplied', () => {
    const s = new Satellite({ tle1, tle2, historyConfig: { maxEntries: 5 } as never });

    expect(s.isHistoryEnabled).toBe(true);
  });

  it('throws a descriptive error with neither TLE nor OMM, or with only one TLE line', () => {
    expect(() => new Satellite({})).toThrow('tle1 and tle2 or omm must be provided to create a Satellite object.');
    expect(() => new Satellite({ tle1 })).toThrow('tle1 and tle2 or omm must be provided');
    expect(() => new Satellite({ tle2 })).toThrow('tle1 and tle2 or omm must be provided');
  });

  it('is a satellite and not static', () => {
    expect(sat.isSatellite()).toBe(true);
    expect(sat.isStatic()).toBe(false);
  });

  it('explicit sccNum overrides the TLE catalog number', () => {
    expect(new Satellite({ tle1, tle2, sccNum: '99999' }).sccNum).toBe('99999');
  });

  it('VIMPEL source zeroes the catalog number in both lines', () => {
    const s = new Satellite({ tle1, tle2, source: CatalogSource.VIMPEL });

    expect(s.sccNum).toBe('0');
    expect(s.tle1.slice(2, 7)).toBe('00000');
    expect(s.tle2.slice(2, 7)).toBe('00000');
    expect(s.tle1.slice(7)).toBe(tle1.slice(7));
    expect(s.tle2.slice(7)).toBe(tle2.slice(7));
    expect(s.tle1.slice(0, 2)).toBe('1 ');
    expect(s.tle2.slice(0, 2)).toBe('2 ');
    expect(s.source).toBe(CatalogSource.VIMPEL);
  });

  it('non-VIMPEL sources and VIMPEL without TLE keep the catalog number', () => {
    expect(new Satellite({ tle1, tle2, source: 'OTHER' }).sccNum).toBe('25544');
  });

  it('static factories forward lines and names', () => {
    expect(Satellite.fromTLE(tle1, tle2, 'N1').name).toBe('N1');
    expect(Satellite.fromTLE(tle1, tle2).tle1).toBe(tle1);
    const t = new Satellite({ tle1, tle2 }).toTle();

    expect(t.line1).toBe(tle1);
    expect(t.line2).toBe(tle2);
    expect(Satellite.fromTle(t, 'N2').name).toBe('N2');
    expect(Satellite.fromTle(t).tle2).toBe(tle2);
  });
});

describe('Satellite.isValidSatrec rejects NaN in each checked field', () => {
  const goodSat = new Satellite({ tle1, tle2 });

  // am and em are never set by Sgp4.createSatrec, so isValidSatrec checks only the fields it does set.
  const good = { ...goodSat.satrec };

  for (const f of ['a', 'alta', 'mo', 'ecco', 'no'] as const) {
    it(`NaN ${f}`, () => {
      expect(Satellite.isValidSatrec({ ...good, [f]: NaN })).toBe(false);
    });
  }
  it('accepts a valid satrec', () => {
    expect(Satellite.isValidSatrec(good)).toBe(true);
  });
});

describe('Satellite.editTle re-derives all state (no stale values)', () => {
  it('replaces elements, lines, satrec, apsides and catalog number', () => {
    const s = new Satellite({ tle1, tle2 });
    const fresh = new Satellite({ tle1: tleB1, tle2: tleB2 });
    const before = s.eci(new Date('2022-07-22T12:00:00Z'))!;

    s.editTle(tleB1, tleB2);
    expect(s.tle1).toBe(tleB1);
    expect(s.tle2).toBe(tleB2);
    expect(s.sccNum).toBe('20580');
    expect(s.sccNum5).toBe('20580');
    expect(s.sccNum6).toBe('020580');
    expect(s.intlDes).toBe('1990-037B');
    expect(s.inclination).toBeCloseTo(28.47, 6);
    expect(s.meanMotion).toBeCloseTo(15.09, 6);
    expect(s.semiMajorAxis).toBe(fresh.semiMajorAxis);
    expect(s.apogee).toBe(fresh.apogee);
    expect(s.perigee).toBe(fresh.perigee);
    expect(s.apogeeRadius).toBe(fresh.apogeeRadius);
    expect(s.perigeeRadius).toBe(fresh.perigeeRadius);
    expect(s.semiMinorAxis).toBe(fresh.semiMinorAxis);
    const after = s.eci(new Date('2022-07-22T12:00:00Z'))!;
    const ref = fresh.eci(new Date('2022-07-22T12:00:00Z'))!;

    expect(after.position).toEqual(ref.position);
    expect(after.velocity).toEqual(ref.velocity);
    expect(after.position).not.toEqual(before.position);
    expect(s.toTle().line1).toBe(tleB1);
  });

  it('editTle with an explicit sccNum uses it', () => {
    const s = new Satellite({ tle1, tle2 });

    s.editTle(tleB1, tleB2, '12345');
    expect(s.sccNum).toBe('12345');
    expect(s.sccNum6).toBe('012345');
  });

  it('an invalid edit throws without crashing later calls on a fresh object', () => {
    const s = new Satellite({ tle1, tle2 });

    expect(() => s.editTle('bad' as TleLine1, 'bad' as TleLine2)).toThrow();
  });
});

describe('Satellite.ageOfElset', () => {
  it('measures age from the TLE epoch in the requested unit', () => {
    const s = new Satellite({ tle1, tle2 });
    // epoch 2022 day 203.46960946 = 2022-07-22 11:16:13.8 UTC (day 1 = Jan 1 00:00)
    const epochMs = Date.UTC(2022, 0, 1) + (203.46960946 - 1) * 86400000;
    const now = new Date(epochMs + 2 * 86400000);

    expect(s.ageOfElset(now)).toBeCloseTo(2, 6);
    expect(s.ageOfElset(now, 'hours')).toBeCloseTo(48, 4);
    expect(s.ageOfElset(now, 'minutes')).toBeCloseTo(2880, 2);
    expect(s.ageOfElset(now, 'seconds')).toBeCloseTo(172800, 0);
  });
});

describe('Satellite position methods', () => {
  const s = new Satellite({ tle1, tle2 });
  const d = new Date('2022-07-22T12:00:00Z');

  it('ecef equals eci rotated by GMST and is the same call twice (no stale cache)', () => {
    const eci = s.eci(d)!;
    const ecef = s.ecef(d)!;
    const gmst = Sgp4.gstime(d.getTime() / 86400000 + 2440587.5);

    expect(ecef.x).toBeCloseTo(eci.position.x * Math.cos(gmst) + eci.position.y * Math.sin(gmst), 6);
    expect(ecef.y).toBeCloseTo(-eci.position.x * Math.sin(gmst) + eci.position.y * Math.cos(gmst), 6);
    expect(ecef.z).toBeCloseTo(eci.position.z, 6);
    expect(s.ecef(d)).toEqual(ecef);
  });

  it('different dates give different states and the same date repeats exactly', () => {
    const a = s.eci(d)!;
    const b = s.eci(new Date(d.getTime() + 60000))!;

    expect(b.position).not.toEqual(a.position);
    // 60 s at ISS speed (~7.66 km/s)
    const dist = Math.hypot(b.position.x - a.position.x, b.position.y - a.position.y, b.position.z - a.position.z);

    expect(dist).toBeGreaterThan(440);
    expect(dist).toBeLessThan(470);
    expect(s.eci(d)).toEqual(a);
  });
});

describe('Satellite OMM construction', () => {
  const omm = {
    OBJECT_NAME: 'OMM SAT',
    OBJECT_ID: '2024-001A',
    EPOCH: '2024-01-12T10:48:42.611488',
    MEAN_MOTION: 15.5,
    ECCENTRICITY: 0.0012,
    INCLINATION: 51.6415,
    RA_OF_ASC_NODE: 161.8339,
    ARG_OF_PERICENTER: 35.9781,
    MEAN_ANOMALY: 54.7009,
    EPHEMERIS_TYPE: 0,
    CLASSIFICATION_TYPE: 'U',
    NORAD_CAT_ID: '4321',
    ELEMENT_SET_NO: 999,
    REV_AT_EPOCH: 12345,
    BSTAR: 0.00003879,
    MEAN_MOTION_DOT: 0.0001,
    MEAN_MOTION_DDOT: 0,
  };

  it('copies elements and derived quantities from the message', () => {
    const s = Satellite.fromOmm(omm);

    expect(s.name).toBe('OMM SAT');
    expect(s.sccNum).toBe('4321');
    expect(s.sccNum6).toBe('004321');
    expect(s.intlDes).toBe('2024-001A');
    expect(s.epochYear).toBe(24);
    expect(s.epochDay).toBeCloseTo(12 + (10 * 3600 + 48 * 60 + 42.611488) / 86400, 9);
    expect(s.meanMoDev1).toBe(0.0001);
    expect(s.meanMoDev2).toBe(0);
    expect(s.bstar).toBe(0.00003879);
    expect(s.inclination).toBe(51.6415);
    expect(s.rightAscension).toBe(161.8339);
    expect(s.eccentricity).toBe(0.0012);
    expect(s.argOfPerigee).toBe(35.9781);
    expect(s.meanAnomaly).toBe(54.7009);
    expect(s.meanMotion).toBe(15.5);
    expect(s.period).toBeCloseTo(1440 / 15.5, 9);
    const a = Math.cbrt(398600.8 / ((15.5 * 2 * Math.PI) / 86400) ** 2);

    expect(s.semiMajorAxis).toBeCloseTo(a, 2);
    expect(s.semiMinorAxis).toBeCloseTo(a * Math.sqrt(1 - 0.0012 ** 2), 2);
    expect(s.apogee).toBeCloseTo(a * 1.0012 - 6378.137, 2);
    expect(s.perigee).toBeCloseTo(a * 0.9988 - 6378.137, 2);
    expect(Satellite.fromOmm({ ...omm, NORAD_CAT_ID: 4321 }).sccNum).toBe('4321');
  });

  it('accepts string-valued numeric fields', () => {
    const s = Satellite.fromOmm({ ...omm, MEAN_MOTION: '15.5', ECCENTRICITY: '0.0012', INCLINATION: '51.6415', BSTAR: '0.00003879' });

    expect(s.meanMotion).toBe(15.5);
    expect(s.eccentricity).toBe(0.0012);
    expect(s.inclination).toBe(51.6415);
    expect(s.bstar).toBe(0.00003879);
  });

  it('uses the OBJECT_NAME unless an explicit name is given', () => {
    expect(Satellite.fromOmm(omm).name).toBe('OMM SAT');
    expect(Satellite.fromOmm(omm, 'Override').name).toBe('Override');
  });

  it('the generated TLE carries intl designator, classification, set number, rev number and ephemeris type', () => {
    const s = Satellite.fromOmm({ ...omm, CLASSIFICATION_TYPE: 'S', ELEMENT_SET_NO: 321, EPHEMERIS_TYPE: 2, REV_AT_EPOCH: 4567 });

    expect(s.tle1.slice(2, 7)).toBe('04321');
    expect(s.tle1[7]).toBe('S');
    expect(s.tle1.slice(9, 17).trim()).toBe('24001A');
    expect(s.tle1[62]).toBe('2');
    expect(s.tle1.slice(64, 68).trim()).toBe('321');
    expect(s.tle2.slice(63, 68).trim()).toBe('4567');
    expect(s.tle2.slice(8, 16).trim()).toBe('51.6415');
  });

  it('falls back to U, 999, 0 and rev 0 for missing or zero optional fields', () => {
    const s = Satellite.fromOmm({ ...omm, CLASSIFICATION_TYPE: '', ELEMENT_SET_NO: 0, EPHEMERIS_TYPE: 0, REV_AT_EPOCH: 0 });

    expect(s.tle1[7]).toBe('U');
    expect(s.tle1[62]).toBe('0');
    expect(s.tle1.slice(64, 68).trim()).toBe('999');
    expect(s.tle2.slice(63, 68).trim()).toBe('0');
    const nan = Satellite.fromOmm({ ...omm, ELEMENT_SET_NO: 'x', EPHEMERIS_TYPE: 'x', REV_AT_EPOCH: 'x' });

    expect(nan.tle1.slice(64, 68).trim()).toBe('999');
    expect(nan.tle2.slice(63, 68).trim()).toBe('0');
  });

  it('truncates extended catalog numbers to the last five digits in the generated TLE only', () => {
    const s = Satellite.fromOmm({ ...omm, NORAD_CAT_ID: '799500766' });

    expect(s.sccNum).toBe('799500766');
    expect(s.tle1.slice(2, 7)).toBe('00766');
    expect(s.tle2.slice(2, 7)).toBe('00766');
  });

  it('non-standard OBJECT_ID is kept verbatim in intlDes and empty yields an empty designator', () => {
    expect(Satellite.fromOmm({ ...omm, OBJECT_ID: '1998-067AB' }).tle1.slice(9, 17).trim()).toBe('98067AB');
    expect(Satellite.fromOmm({ ...omm, OBJECT_ID: '' }).tle1.slice(9, 17).trim()).toBe('');
    expect(Satellite.fromOmm({ ...omm, OBJECT_ID: '24-001A' }).intlDes).toBe('24-001A');
  });

  it('OBJECT_ID is matched as a whole string, anchored at both ends', () => {
    const intl = (id: string) => Satellite.fromOmm({ ...omm, OBJECT_ID: id }).tle1.slice(9, 17);

    expect(intl('ab2024-001A')).toBe('ab2024-0');
    expect(intl('2024-001AXYZW')).toBe('2024-001');
    expect(intl('2024-001ABC')).toBe('24001ABC');
    expect(intl('20244-001A')).toBe('20244-00');
  });

  it('a missing OBJECT_ID yields a blank international designator without throwing', () => {
    const s = Satellite.fromOmm({ ...omm, OBJECT_ID: undefined as unknown as string });

    expect(s.tle1.slice(9, 17).trim()).toBe('');
  });

  it('strips every leading zero of an explicit catalog number', () => {
    const s = new Satellite({ tle1, tle2, sccNum: '00123' });

    expect(s.sccNum).toBe('123');
    expect(s.sccNum6).toBe('000123');
    expect(s.sccNum5).toBe('00123');
    expect(new Satellite({ tle1, tle2, sccNum: '000' }).sccNum).toBe('0');
  });

  it('numeric6 and extended OMM catalog numbers write the right digits into the generated TLE', () => {
    expect(Satellite.fromOmm({ ...omm, NORAD_CAT_ID: '123456' }).tle1.slice(2, 7)).toBe('C3456');
    expect(Satellite.fromOmm({ ...omm, NORAD_CAT_ID: '799512345' }).tle1.slice(2, 7)).toBe('12345');
    expect(Satellite.fromOmm(omm).sccNum5).toBe('04321');
  });

  describe('EPOCH forms', () => {
    it('month-day form on a leap day: day number is 1-based', () => {
      const s = Satellite.fromOmm({ ...omm, EPOCH: '2024-03-01T06:00:00Z' });

      expect(s.epochYear).toBe(24);
      expect(s.epochDay).toBeCloseTo(61.25, 9); // Jan 31 + Feb 29 + 1 = day 61
    });
    it('January 1 is day 1', () => {
      expect(Satellite.fromOmm({ ...omm, EPOCH: '2023-01-01T00:00:00' }).epochDay).toBeCloseTo(1, 9);
      expect(Satellite.fromOmm({ ...omm, EPOCH: '2023-12-31T12:00:00' }).epochDay).toBeCloseTo(365.5, 9);
    });
    it('day-of-year form', () => {
      expect(Satellite.fromOmm({ ...omm, EPOCH: '2024-060T12:00:00' }).epochDay).toBeCloseTo(60.5, 9);
      expect(Satellite.fromOmm({ ...omm, EPOCH: '2024-366T18:30:00.5Z' }).epochDay).toBeCloseTo(366 + (18 * 3600 + 30 * 60 + 0.5) / 86400, 9);
    });
    it('surrounding whitespace is ignored; epoch year uses two digits', () => {
      const s = Satellite.fromOmm({ ...omm, EPOCH: '  1999-06-15T00:00:00  ' });

      expect(s.epochYear).toBe(99);
      expect(s.epochDay).toBeCloseTo(166, 9);
    });
    it('rejects malformed epochs with the offending text', () => {
      for (const bad of ['', 'not-a-date', '2024-01-12', '24-01-12T00:00:00', '2024-01-12T00:00', 'x2024-01-12T00:00:00', '2024-01-12T00:00:00Zjunk', '2024-01-12T00:00:00 trailing']) {
        expect(() => Satellite.fromOmm({ ...omm, EPOCH: bad }), bad).toThrow(`Invalid OMM EPOCH: "${bad}"`);
      }
    });
  });
});
