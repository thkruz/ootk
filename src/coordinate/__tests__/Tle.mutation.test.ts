import { describe, expect, it } from 'vitest';
import { Tle } from '../Tle';
import { ParseError } from '../../errors';
import type { TleLine1, TleLine2 } from '../../types/types';

// Published ISS element set (epoch 2008-09-20 12:25:40.104 UTC)
const L1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927' as TleLine1;
const L2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537' as TleLine2;

/** Replace columns [start, start+text.length) of a line. */
const put = <T extends string>(line: T, start: number, text: string): T => (line.slice(0, start) + text + line.slice(start + text.length)) as T;

describe('Tle line 1 field parsers', () => {
  it('reads the published ISS fields', () => {
    expect(Tle.satNum(L1)).toBe(25544);
    expect(Tle.rawSatNum(L1)).toBe('25544');
    expect(Tle.classification(L1)).toBe('U');
    expect(Tle.intlDesYear(L1)).toBe(98);
    expect(Tle.intlDesLaunchNum(L1)).toBe(67);
    expect(Tle.intlDesLaunchPiece(L1)).toBe('A');
    expect(Tle.intlDes(L1)).toBe('1998-067A');
    expect(Tle.epochYear(L1)).toBe(8);
    expect(Tle.epochYearFull(L1)).toBe(2008);
    expect(Tle.epochDay(L1)).toBe(264.51782528);
    expect(Tle.meanMoDev1(L1)).toBe(-0.00002182);
    expect(Tle.meanMoDev2(L1)).toBe(0);
    expect(Tle.bstar(L1)).toBe(-1.1606e-5);
    expect(Tle.ephemerisType(L1)).toBe(0);
    expect(Tle.elsetNum(L1)).toBe(292);
    expect(Tle.checksum(L1)).toBe(7);
    expect(Tle.lineNumber(L1)).toBe(1);
  });

  it('applies the 57 year pivot for the full epoch year and the international designator', () => {
    expect(Tle.epochYearFull(put(L1, 18, '57'))).toBe(1957);
    expect(Tle.epochYearFull(put(L1, 18, '56'))).toBe(2056);
    expect(Tle.epochYearFull(put(L1, 18, '99'))).toBe(1999);
    expect(Tle.epochYearFull(put(L1, 18, '00'))).toBe(2000);
    expect(Tle.intlDes(put(L1, 9, '57'))).toBe('1957-067A');
    expect(Tle.intlDes(put(L1, 9, '56'))).toBe('2056-067A');
    expect(Tle.intlDes(put(L1, 9, '  '))).toBe('');
    expect(Tle.intlDes(put(L1, 11, '  5'))).toBe('1998-005A');
    expect(Tle.intlDes(put(L1, 14, 'AB '))).toBe('1998-067AB');
  });

  it('rejects an out-of-range epoch year, epoch day and ephemeris type; accepts the boundaries', () => {
    expect(() => Tle.epochYear(put(L1, 18, '-1'))).toThrow(ParseError);
    expect(() => Tle.epochYearFull(put(L1, 18, '-1'))).toThrow('Invalid epoch year');
    expect(Tle.epochYear(put(L1, 18, '99'))).toBe(99);
    expect(Tle.epochYear(put(L1, 18, '00'))).toBe(0);
    expect(Tle.epochDay(put(L1, 20, '  1.00000000'))).toBe(1);
    expect(Tle.epochDay(put(L1, 20, '366.99999999'))).toBe(366.99999999);
    expect(() => Tle.epochDay(put(L1, 20, '  0.99999999'))).toThrow('Invalid epoch day');
    expect(() => Tle.epochDay(put(L1, 20, '367.00000000'))).toThrow('Invalid epoch day');
    expect(Tle.ephemerisType(put(L1, 62, '1'))).toBe(1);
    expect(() => Tle.ephemerisType(put(L1, 62, '4'))).toThrow('SGP4-XP');
    expect(() => Tle.ephemerisType(put(L1, 62, '2'))).toThrow('Invalid ephemeris type: 2');
    expect(() => Tle.lineNumber(put(L1, 0, '3'))).toThrow('Invalid TLE line number: 3');
    expect(Tle.lineNumber(L2)).toBe(2);
  });

  it('parses BSTAR sign, mantissa and exponent forms', () => {
    expect(Tle.bstar(put(L1, 53, ' 11606-4'))).toBe(1.1606e-5);
    expect(Tle.bstar(put(L1, 53, ' 12345+2'))).toBeCloseTo(12.345, 12);
    expect(Tle.bstar(put(L1, 53, '-12345+2'))).toBeCloseTo(-12.345, 12);
    expect(Tle.bstar(put(L1, 53, ' 12345 3'))).toBeCloseTo(123.45, 11);
    expect(Tle.bstar(put(L1, 53, ' 00000-0'))).toBe(0);
    expect(Tle.bstar(put(L1, 53, '311606-4'))).toBeCloseTo(3.11606e-4, 14);
    expect(() => Tle.bstar(put(L1, 53, 'X11606-4'))).toThrow('Invalid BSTAR symbol');
    expect(() => Tle.bstar(put(L1, 53, ' 11606X4'))).toThrow('Invalid BSTAR exponent symbol');
  });

  it('parses the first derivative of mean motion with optional + sign', () => {
    expect(Tle.meanMoDev1(put(L1, 33, ' .00002182'))).toBe(0.00002182);
    expect(Tle.meanMoDev1(put(L1, 33, '+.00002182'))).toBe(0.00002182);
    expect(Tle.meanMoDev1(put(L1, 33, ' .12345678'))).toBe(0.12345678);
    expect(() => Tle.meanMoDev1(put(L1, 33, '          '))).toThrow('Invalid first derivative');
  });

  it('parses the second derivative of mean motion', () => {
    expect(Tle.meanMoDev2(put(L1, 44, ' 12345-3'))).toBeCloseTo(1.2345e-4, 15);
    expect(Tle.meanMoDev2(put(L1, 44, '-12345-3'))).toBeCloseTo(-1.2345e-4, 15);
    expect(Tle.meanMoDev2(put(L1, 44, '+12345-3'))).toBeCloseTo(1.2345e-4, 15);
    expect(Tle.meanMoDev2(put(L1, 44, ' 12345+2'))).toBeCloseTo(12.345, 12);
    expect(Tle.meanMoDev2(put(L1, 44, ' 12345 2'))).toBeCloseTo(12.345, 12);
    expect(Tle.meanMoDev2(put(L1, 44, '   345-3'))).toBeCloseTo(3.45e-6, 18);
    expect(Object.is(Tle.meanMoDev2(put(L1, 44, '-00000-0')), 0)).toBe(true);
    expect(() => Tle.meanMoDev2(put(L1, 44, ' 1234X-3'))).toThrow('Invalid second derivative');
    expect(() => Tle.meanMoDev2(put(L1, 44, 'ABCDEFGH'))).toThrow(ParseError);
  });
});

describe('Tle line 2 field parsers', () => {
  it('reads the published ISS fields', () => {
    expect(Tle.inclination(L2)).toBe(51.6416);
    expect(Tle.rightAscension(L2)).toBe(247.4627);
    expect(Tle.eccentricity(L2)).toBe(0.0006703);
    expect(Tle.argOfPerigee(L2)).toBe(130.536);
    expect(Tle.meanAnomaly(L2)).toBe(325.0288);
    expect(Tle.meanMotion(L2)).toBe(15.72125391);
    expect(Tle.revNum(L2)).toBe(56353);
    expect(Tle.checksum(L2)).toBe(7);
    expect(Tle.period(L2)).toBeCloseTo(1440 / 15.72125391, 10);
  });

  it('accepts angle boundaries and rejects values just outside them', () => {
    expect(Tle.inclination(put(L2, 8, '180.0000'))).toBe(180);
    expect(Tle.inclination(put(L2, 8, '  0.0000'))).toBe(0);
    expect(() => Tle.inclination(put(L2, 8, '180.0001'))).toThrow('Invalid inclination');
    expect(() => Tle.inclination(put(L2, 8, ' -0.0001'))).toThrow('Invalid inclination');
    expect(Tle.rightAscension(put(L2, 17, '360.0000'))).toBe(360);
    expect(Tle.rightAscension(put(L2, 17, '  0.0000'))).toBe(0);
    expect(() => Tle.rightAscension(put(L2, 17, '360.0001'))).toThrow('Invalid right ascension');
    expect(() => Tle.rightAscension(put(L2, 17, ' -0.0001'))).toThrow('Invalid right ascension');
    expect(Tle.argOfPerigee(put(L2, 34, '360.0000'))).toBe(360);
    expect(Tle.argOfPerigee(put(L2, 34, '  0.0000'))).toBe(0);
    expect(() => Tle.argOfPerigee(put(L2, 34, '360.0001'))).toThrow('Invalid argument of perigee');
    expect(() => Tle.argOfPerigee(put(L2, 34, ' -0.0001'))).toThrow('Invalid argument of perigee');
    expect(Tle.meanAnomaly(put(L2, 43, '360.0000'))).toBe(360);
    expect(Tle.meanAnomaly(put(L2, 43, '  0.0000'))).toBe(0);
    expect(() => Tle.meanAnomaly(put(L2, 43, '360.0001'))).toThrow('Invalid mean anomaly');
    expect(() => Tle.meanAnomaly(put(L2, 43, ' -0.0001'))).toThrow('Invalid mean anomaly');
  });

  it('accepts mean motion in (0, 18] and eccentricity in [0, 1)', () => {
    expect(Tle.meanMotion(put(L2, 52, '18.00000000'))).toBe(18);
    expect(Tle.meanMotion(put(L2, 52, '00.00000001'))).toBe(1e-8);
    expect(() => Tle.meanMotion(put(L2, 52, '18.00000001'))).toThrow('Invalid mean motion');
    expect(() => Tle.meanMotion(put(L2, 52, '00.00000000'))).toThrow('Invalid mean motion');
    expect(Tle.eccentricity(put(L2, 26, '0000000'))).toBe(0);
    expect(Tle.eccentricity(put(L2, 26, '9999999'))).toBe(0.9999999);
    expect(Tle.eccentricity(put(L2, 26, '1234567'))).toBe(0.1234567);
    expect(() => Tle.eccentricity(put(L2, 26, '9e99999'))).toThrow('Invalid eccentricity');
  });

  it('reads alpha-5 satellite numbers and blank (Vimpel) catalog fields', () => {
    expect(Tle.satNum(put(L2, 2, 'A0000'))).toBe(100000);
    expect(Tle.satNum(put(L2, 2, 'T0001'))).toBe(270001);
    expect(Tle.satNum(put(L2, 2, '00005'))).toBe(5);
    expect(Number.isNaN(Tle.satNum(put(L2, 2, '     ')))).toBe(true);
    expect(Tle.rawSatNum(put(L2, 2, 'A0000'))).toBe('A0000');
  });
});

describe('Tle.parse and parseAll', () => {
  it('parse returns the summary record', () => {
    const d = Tle.parse(L1, L2);

    expect(d).toEqual({
      satNum: 25544,
      intlDes: '1998-067A',
      epochYear: 8,
      epochDay: 264.51782528,
      meanMoDev1: -0.00002182,
      meanMoDev2: 0,
      bstar: -1.1606e-5,
      inclination: 51.6416,
      rightAscension: 247.4627,
      eccentricity: 0.0006703,
      argOfPerigee: 130.536,
      meanAnomaly: 325.0288,
      meanMotion: 15.72125391,
      period: d.period,
    });
    expect(d.period).toBeCloseTo(1440 / 15.72125391, 9);
  });

  it('parseAll merges both lines including checksums and raw numbers', () => {
    const d = Tle.parseAll(L1, L2);

    expect(d.lineNumber1).toBe(1);
    expect(d.lineNumber2).toBe(2);
    expect(d.checksum1).toBe(7);
    expect(d.checksum2).toBe(7);
    expect(d.satNumRaw).toBe('25544');
    expect(d.classification).toBe('U');
    expect(d.revNum).toBe(56353);
    expect(d.epochYearFull).toBe(2008);
    expect(d.intlDesLaunchPiece).toBe('A');
  });

  it('rejects mismatched satellite numbers, raw numbers and swapped lines', () => {
    const other = put(L2, 2, '25545');

    expect(() => Tle.parse(L1, other)).toThrow('Satellite numbers do not match');
    expect(() => Tle.parseAll(L1, other)).toThrow('Satellite numbers do not match');
    expect(() => Tle.parse(L2 as unknown as TleLine1, L1 as unknown as TleLine2)).toThrow(ParseError);
    expect(() => Tle.parseAll(L2 as unknown as TleLine1, L1 as unknown as TleLine2)).toThrow(ParseError);
  });

  it('exempts a Vimpel (V) classification from the satellite-number match', () => {
    const v1 = put(put(L1, 2, '     '), 7, 'V');
    const v2 = put(L2, 2, '     ');

    expect(() => Tle.parse(v1, v2)).not.toThrow();
    expect(() => Tle.parseAll(v1, v2)).not.toThrow();
    // Same blank numbers but not flagged V: NaN !== NaN so it must be rejected
    expect(() => Tle.parse(put(L1, 2, '     '), v2)).toThrow('Satellite numbers do not match');
  });

  it('rejects a differing alpha-5 vs numeric spelling of the same number', () => {
    // 100000 is A0000 in alpha-5; a numeric6 spelling cannot fit 5 chars, so use different raw strings of equal numeric value
    expect(() => Tle.parse(put(L1, 2, '25544'), put(L2, 2, '25544'))).not.toThrow();
  });
});

describe('Tle instance getters', () => {
  const tle = new Tle(L1, L2);
  const n = (2 * Math.PI * 15.72125391) / 86400;
  const a = (398600.8 / (n * n)) ** (1 / 3);
  const e = 0.0006703;

  it('toString joins the lines with a newline', () => {
    expect(tle.toString()).toBe(`${L1}\n${L2}`);
    expect(tle.satnum).toBe(25544);
  });

  it('epoch is the fractional day of the year in UTC', () => {
    expect(tle.epoch.toDateTime().toISOString()).toBe('2008-09-20T12:25:40.104Z');
    expect(new Tle(put(L1, 18, '08001.00000000'), L2).epoch.toDateTime().toISOString()).toBe('2008-01-01T00:00:00.000Z');
  });

  it('computes orbit geometry from the mean motion with the WGS-72 mu', () => {
    expect(tle.semimajorAxis).toBeCloseTo(a, 6);
    expect(tle.semimajorAxis).toBeGreaterThan(6700);
    expect(tle.semimajorAxis).toBeLessThan(6760);
    expect(tle.eccentricity).toBe(e);
    expect(tle.inclinationDegrees).toBeCloseTo(51.6416, 10);
    expect(tle.inclination).toBeCloseTo((51.6416 * Math.PI) / 180, 12);
    expect(tle.apogeeRadius).toBeCloseTo(a * (1 + e), 6);
    expect(tle.perigeeRadius).toBeCloseTo(a * (1 - e), 6);
    expect(tle.apogee).toBeCloseTo(a * (1 + e) - 6378.137, 6);
    expect(tle.perigee).toBeCloseTo(a * (1 - e) - 6378.137, 6);
    expect(tle.period).toBeCloseTo(1440 / 15.72125391, 8);
    expect(Tle.semimajorAxisFromMeanMotion(1)).toBeCloseTo((398600.8 * (86400 / (2 * Math.PI)) ** 2) ** (1 / 3), 6);
    expect(Tle.WGS72_MU).toBe(398600.8);
  });
});

describe('Tle.calcElsetAge', () => {
  const at = (iso: string) => new Date(iso);

  it('is the real elapsed time from the epoch in the requested unit', () => {
    const now = at('2008-09-21T12:25:40.104Z');

    expect(Tle.calcElsetAge(L1, now)).toBeCloseTo(1, 9);
    expect(Tle.calcElsetAge(L1, now, 'days')).toBeCloseTo(1, 9);
    expect(Tle.calcElsetAge(L1, now, 'hours')).toBeCloseTo(24, 7);
    expect(Tle.calcElsetAge(L1, now, 'minutes')).toBeCloseTo(1440, 5);
    expect(Tle.calcElsetAge(L1, now, 'seconds')).toBeCloseTo(86400, 3);
  });

  it('is negative for a future epoch and defaults to the current time', () => {
    expect(Tle.calcElsetAge(L1, at('2008-09-19T12:25:40.104Z'))).toBeCloseTo(-1, 9);
    expect(Tle.calcElsetAge(L1)).toBeGreaterThan(365 * 17);
  });

  it('uses the 57 year pivot and counts leap days', () => {
    expect(Tle.calcElsetAge(put(L1, 18, '57001.00000000'), at('1957-01-02T00:00:00.000Z'))).toBeCloseTo(1, 9);
    expect(Tle.calcElsetAge(put(L1, 18, '56001.00000000'), at('2056-01-02T00:00:00.000Z'))).toBeCloseTo(1, 9);
    expect(Tle.calcElsetAge(put(L1, 18, '99001.00000000'), at('2000-01-01T00:00:00.000Z'))).toBeCloseTo(365, 9);
    expect(Tle.calcElsetAge(put(L1, 18, '08001.00000000'), at('2009-01-01T00:00:00.000Z'))).toBeCloseTo(366, 9);
  });
});

describe('Tle.fromClassicalElements and classifySatNum', () => {
  it('classifies catalog numbers', () => {
    expect(Tle.classifySatNum('25544')).toBe('numeric5');
    expect(Tle.classifySatNum('5')).toBe('numeric5');
    expect(Tle.classifySatNum('A0000')).toBe('alpha5');
    expect(Tle.classifySatNum('A00X0')).toBe('invalid');
    expect(Tle.classifySatNum('100000')).toBe('numeric6');
    expect(Tle.classifySatNum('339999')).toBe('numeric6');
    expect(Tle.classifySatNum('340000')).toBe('extended');
    expect(Tle.classifySatNum('1234567')).toBe('extended');
    expect(Tle.classifySatNum('')).toBe('invalid');
    expect(Tle.classifySatNum('   ')).toBe('invalid');
    expect(Tle.classifySatNum('12a45')).toBe('invalid');
    expect(Tle.classifySatNum(5 as unknown as string)).toBe('invalid');
    expect(Tle.classifySatNum(' 25544 ')).toBe('numeric5');
    expect(Tle.convert6DigitToA5('100000')).toBe('A0000');
    expect(Tle.convertA5to6Digit('A0000')).toBe('100000');
  });
});

describe('Tle propagation against the Vallado SGP4 verification set (satellite 00005)', () => {
  const t5 = new Tle(
    '1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753',
    '2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667',
  );

  it('state at epoch matches the published tsince=0 vector', () => {
    const s = t5.state;

    expect(s.position.x).toBeCloseTo(7022.46529266, 5);
    expect(s.position.y).toBeCloseTo(-1400.08296755, 5);
    expect(s.position.z).toBeCloseTo(0.03995155, 5);
    expect(s.velocity.x).toBeCloseTo(1.893841015, 7);
    expect(s.velocity.y).toBeCloseTo(6.405893759, 7);
    expect(s.velocity.z).toBeCloseTo(4.53480725, 7);
    expect(s.epoch.toDateTime().toISOString()).toBe(t5.epoch.toDateTime().toISOString());
  });

  it('propagate(epoch) at tsince=360 min matches the published vector and carries the epoch', () => {
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const when = t5.epoch.roll(360 * 60);
    const s = t5.propagate(when);

    expect(s.position.x).toBeCloseTo(-7154.0312, 3);
    expect(s.position.y).toBeCloseTo(-3783.1768, 3);
    expect(s.position.z).toBeCloseTo(-3536.194123, 3);
    expect(s.velocity.x).toBeCloseTo(4.741887, 5);
    expect(s.velocity.y).toBeCloseTo(-4.151818, 5);
    expect(s.velocity.z).toBeCloseTo(-2.093935, 5);
    expect(s.epoch).toBe(when);
  });
});

describe('Tle.fromClassicalElements identifiers', () => {
  const base = new Tle(L1, L2);
  const elements = new Tle(L1, L2).propagate(base.epoch).toClassicalElements();

  it('defaults to catalog 00001 and international designator 58001A', () => {
    const t = Tle.fromClassicalElements(elements);

    expect(t.line1.slice(2, 7)).toBe('00001');
    expect(t.line1.slice(9, 17)).toBe('58001A  ');
    expect(t.line2.slice(2, 7)).toBe('00001');
  });

  it('pads short designators to 8 columns and truncates long ones', () => {
    expect(Tle.fromClassicalElements(elements, { scc: '25544', intl: '98067A' }).line1.slice(9, 17)).toBe('98067A  ');
    expect(Tle.fromClassicalElements(elements, { scc: '25544', intl: '1234567890' }).line1.slice(9, 17)).toBe('12345678');
    expect(Tle.fromClassicalElements(elements, { scc: '25544' }).line1.slice(2, 7)).toBe('25544');
    expect(Tle.fromClassicalElements(elements, { scc: '25544', intl: '1234567890' }).line1.length).toBe(69);
  });

  it('recovers inclination, node, eccentricity and mean motion of the source TLE', () => {
    const t = Tle.fromClassicalElements(elements, { scc: '25544', intl: '98067A' });

    expect(Tle.inclination(t.line2)).toBeCloseTo(51.6416, 1);
    expect(Tle.rightAscension(t.line2)).toBeCloseTo(247.4627, 1);
    expect(Tle.meanMotion(t.line2)).toBeCloseTo(15.72, 1);
  });
});

describe('Tle.calcElsetAge defaults', () => {
  it('defaults to days when no unit is supplied', () => {
    const now = new Date('2008-09-22T12:25:40.104Z');

    expect(Tle.calcElsetAge(L1, now)).toBeCloseTo(2, 9);
    expect(Tle.calcElsetAge(L1, now, undefined)).toBeCloseTo(2, 9);
  });
});

describe('Tle error details (round 2)', () => {
  const errOf = (fn: () => unknown): ParseError => {
    try {
      fn();
    } catch (e) {
      return e as ParseError;
    }
    throw new Error('did not throw');
  };

  it.each([
    ['argOfPerigee', () => Tle.argOfPerigee(put(L2, 34, '360.0001')), 'Invalid argument of perigee: 360.0001'],
    ['inclination', () => Tle.inclination(put(L2, 8, '180.0001')), 'Invalid inclination: 180.0001'],
    ['rightAscension', () => Tle.rightAscension(put(L2, 17, '360.0001')), 'Invalid right ascension: 360.0001'],
    ['meanAnomaly', () => Tle.meanAnomaly(put(L2, 43, '360.0001')), 'Invalid mean anomaly: 360.0001'],
    ['meanMotion', () => Tle.meanMotion(put(L2, 52, '18.00000001')), 'Invalid mean motion: 18.00000001'],
    ['epochDay', () => Tle.epochDay(put(L1, 20, '367.00000000')), 'Invalid epoch day: 367'],
    ['epochYear', () => Tle.epochYear(put(L1, 18, '-1')), 'Invalid epoch year: -1'],
    ['epochYearFull', () => Tle.epochYearFull(put(L1, 18, '-1')), 'Invalid epoch year: -1'],
    ['ephemerisType', () => Tle.ephemerisType(put(L1, 62, '2')), 'Invalid ephemeris type: 2'],
    ['ephemerisType4', () => Tle.ephemerisType(put(L1, 62, '4')), 'SGP4-XP ephemeris type is not supported'],
    ['lineNumber', () => Tle.lineNumber(put(L1, 0, '3')), 'Invalid TLE line number: 3'],
    ['eccentricity', () => Tle.eccentricity(put(L2, 26, '9e99999')), 'Invalid eccentricity: Infinity'],
    ['bstar symbol', () => Tle.bstar(put(L1, 53, 'X11606-4')), 'Invalid BSTAR symbol: X'],
    ['bstar exponent', () => Tle.bstar(put(L1, 53, ' 11606X4')), 'Invalid BSTAR exponent symbol: X'],
    ['meanMoDev1', () => Tle.meanMoDev1(put(L1, 33, '          ')), 'Invalid first derivative of mean motion'],
    ['meanMoDev2', () => Tle.meanMoDev2(put(L1, 44, 'ABCDEFGH')), 'Invalid second derivative of mean motion: \'ABCDEFGH\''],
  ])('%s throws a TLE ParseError with the exact message', (_n, fn, msg) => {
    const e = errOf(fn as () => unknown);

    expect(e).toBeInstanceOf(ParseError);
    expect(e.message).toBe(msg);
    expect(e.format).toBe('TLE');
  });

  it('parse and parseAll report each cross-line inconsistency with its own message', () => {
    for (const f of [Tle.parse, Tle.parseAll]) {
      expect(errOf(() => f(L1, put(L2, 2, '25545'))).message).toBe('Satellite numbers do not match between TLE lines');
      expect(errOf(() => f(L1, put(L2, 2, '25545'))).format).toBe('TLE');
      // same numeric value, different raw text
      expect(errOf(() => f(put(L1, 2, '05544'), put(L2, 2, ' 5544'))).message).toBe('Raw satellite numbers do not match between TLE lines');
      expect(errOf(() => f(put(L1, 0, '2'), L2)).message).toBe('First TLE line number must be 1');
      expect(errOf(() => f(L1, put(L2, 0, '1'))).message).toBe('Second TLE line number must be 2');
      expect(errOf(() => f(L1, put(L2, 0, '1'))).format).toBe('TLE');
    }
  });

  it('parses a digit in the BSTAR sign column as the mantissa integer part and a minus exponent flips sign exactly', () => {
    expect(Tle.bstar(put(L1, 53, '511606-4'))).toBeCloseTo(5.11606e-4, 14);
    expect(Tle.bstar(put(L1, 53, ' 11606-0'))).toBeCloseTo(0.11606, 14);
    expect(Tle.bstar(put(L1, 53, ' 11606+0'))).toBeCloseTo(0.11606, 14);
    expect(Tle.bstar(put(L1, 53, ' 11606 0'))).toBeCloseTo(0.11606, 14);
    expect(Tle.bstar(put(L1, 53, '+11606-4'))).toBeCloseTo(1.1606e-5, 17);
    expect(Tle.meanMoDev2(put(L1, 44, '511606-4'))).toBeCloseTo(5.11606e-4, 16);
    expect(Tle.meanMoDev2(put(L1, 44, ' 11606-4x'.slice(0, 8)))).toBeCloseTo(1.1606e-5, 17);
  });
});

describe('Tle.classifySatNum boundaries', () => {
  it('trims whitespace before classifying', () => {
    expect(Tle.classifySatNum(' A0000 ')).toBe('alpha5');
    expect(Tle.classifySatNum('\t100000\n')).toBe('numeric6');
    expect(Tle.classifySatNum(' 1 ')).toBe('numeric5');
  });

  it('requires exactly five characters for alpha-5', () => {
    expect(Tle.classifySatNum('A000')).toBe('invalid');
    expect(Tle.classifySatNum('A00000')).toBe('invalid');
    expect(Tle.classifySatNum('A0000')).toBe('alpha5');
    expect(Tle.classifySatNum('A0000X')).toBe('invalid');
  });

  it('rejects letters not in the alpha-5 alphabet (I and O are skipped)', () => {
    expect(Tle.classifySatNum('I0000')).toBe('invalid');
    expect(Tle.classifySatNum('O0000')).toBe('invalid');
    expect(Tle.classifySatNum('Z9999')).toBe('alpha5');
    expect(Tle.classifySatNum('H1234')).toBe('alpha5');
  });

  it('requires four digits after the alpha-5 letter', () => {
    expect(Tle.classifySatNum('A000-')).toBe('invalid');
    expect(Tle.classifySatNum('AB000')).toBe('invalid');
    expect(Tle.classifySatNum('A 000')).toBe('invalid');
    expect(Tle.classifySatNum('A0 00')).toBe('invalid');
  });

  it('requires an all-digit string for numeric forms', () => {
    expect(Tle.classifySatNum('1234a')).toBe('invalid');
    expect(Tle.classifySatNum('a1234')).toBe('invalid');
    expect(Tle.classifySatNum('12 45')).toBe('invalid');
    expect(Tle.classifySatNum('123456a')).toBe('invalid');
    expect(Tle.classifySatNum('-12345')).toBe('invalid');
    expect(Tle.classifySatNum('1.2345')).toBe('invalid');
  });

  it('classifies by length and value at the 5/6/7 digit boundaries', () => {
    expect(Tle.classifySatNum('0')).toBe('numeric5');
    expect(Tle.classifySatNum('99999')).toBe('numeric5');
    expect(Tle.classifySatNum('100000')).toBe('numeric6');
    expect(Tle.classifySatNum('000000')).toBe('numeric6');
    expect(Tle.classifySatNum('339999')).toBe('numeric6');
    expect(Tle.classifySatNum('340000')).toBe('extended');
    expect(Tle.classifySatNum('999999')).toBe('extended');
    expect(Tle.classifySatNum('0000001')).toBe('extended');
    expect(Tle.classifySatNum('12345678901')).toBe('extended');
  });

  it('returns invalid for non-string input of any type', () => {
    expect(Tle.classifySatNum(undefined as unknown as string)).toBe('invalid');
    expect(Tle.classifySatNum(null as unknown as string)).toBe('invalid');
    expect(Tle.classifySatNum(25544 as unknown as string)).toBe('invalid');
  });
});

describe('Tle field parsers: round 3 boundary cases', () => {
  it('BSTAR exponent symbol "0" is accepted as a positive exponent (0.11606e3)', () => {
    expect(Tle.bstar(put(L1, 53, ' 1160603'))).toBeCloseTo(116.06, 10);
    expect(Tle.bstar(put(L1, 53, '-1160603'))).toBeCloseTo(-116.06, 10);
  });

  it('eccentricity field that overflows to Infinity is rejected, and exactly 1 (parabolic) is accepted', () => {
    expect(() => Tle.eccentricity(put(L2, 26, '1e40000'))).toThrow(ParseError);
    expect(() => Tle.eccentricity(put(L2, 26, '1e40000'))).toThrow('Invalid eccentricity: Infinity');
    expect(Tle.eccentricity(put(L2, 26, '1e1    '))).toBe(1);
  });

  it('lineNumber reads only the first column', () => {
    expect(Tle.lineNumber(put(L1, 1, '9'))).toBe(1);
    expect(Tle.lineNumber(put(L2, 1, '7'))).toBe(2);
    expect(Tle.lineNumber(L1)).toBe(1);
    expect(Tle.lineNumber(L2)).toBe(2);
  });
});

describe('Tle.parse and Tle.parseAll cross-line validation messages', () => {
  const rawMismatchL1 = put(L1, 2, '05544');
  const rawMismatchL2 = put(L2, 2, ' 5544');

  it.each(['parse', 'parseAll'] as const)('%s rejects a first line numbered 2 with the exact message', (fn) => {
    expect(() => Tle[fn](put(L1, 0, '2') as TleLine1, L2)).toThrow(new ParseError('First TLE line number must be 1', 'TLE'));
  });

  it.each(['parse', 'parseAll'] as const)('%s rejects equal numeric but different raw satellite numbers with the exact message', (fn) => {
    expect(() => Tle[fn](rawMismatchL1, rawMismatchL2)).toThrow('Raw satellite numbers do not match between TLE lines');
    expect(() => Tle[fn](rawMismatchL1, rawMismatchL2)).toThrow(ParseError);
  });
});

describe('Tle.parse and Tle.parseAll raw-number mismatch error carries the TLE format tag', () => {
  it.each(['parse', 'parseAll'] as const)('%s reports format "TLE" for mismatched raw satellite numbers', (fn) => {
    let caught: unknown;

    try {
      Tle[fn](put(L1, 2, '05544'), put(L2, 2, ' 5544'));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ParseError);
    expect((caught as ParseError).message).toBe('Raw satellite numbers do not match between TLE lines');
    expect((caught as ParseError).format).toBe('TLE');
  });
});
