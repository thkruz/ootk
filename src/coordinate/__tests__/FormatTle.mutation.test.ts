import { describe, expect, it } from 'vitest';
import { FormatTle } from '../FormatTle';
import { TleFormatData } from '../tle-format-data';
import { ValidationError } from '../../errors';

/** Independent checksum: digits count face value, '-' counts 1, first 68 characters, modulo 10. */
const refChecksum = (line: string): number => {
  let s = 0;

  for (const ch of line.slice(0, 68)) {
    if (ch >= '0' && ch <= '9') {
      s += Number(ch);
    } else if (ch === '-') {
      s += 1;
    }
  }

  return s % 10;
};

describe('TleFormatData', () => {
  it('converts 1-based inclusive column bounds to a 0-based start, exclusive stop and length', () => {
    const d = new TleFormatData(9, 16);

    expect(d.start).toBe(8);
    expect(d.stop).toBe(16);
    expect(d.length).toBe(8);
    expect(new TleFormatData(1, 1).length).toBe(1);
  });
});

describe('FormatTle.tleChecksum', () => {
  it('sums digits, counts each minus as 1 and ignores everything else', () => {
    // eslint-disable-next-line no-constant-condition
    expect(FormatTle.tleChecksum('1 25544')).toBe(1 + 2 + 5 + 5 + 4 + 4 === 21 ? 1 : -1);
    expect(FormatTle.tleChecksum('--')).toBe(2);
    expect(FormatTle.tleChecksum('+ . A -')).toBe(1);
    expect(FormatTle.tleChecksum('99')).toBe(8);
    expect(FormatTle.tleChecksum('55')).toBe(0);
    expect(FormatTle.tleChecksum('')).toBe(0);
  });

  it('uses only the first 68 characters', () => {
    const base = '9'.repeat(68);

    expect(FormatTle.tleChecksum(`${base}9`)).toBe((9 * 68) % 10);
    expect(FormatTle.tleChecksum(`${base}99999`)).toBe((9 * 68) % 10);
    expect(FormatTle.tleChecksum('1'.repeat(68))).toBe(8);
    expect(FormatTle.tleChecksum(`${'0'.repeat(67)}-`)).toBe(1);
    expect(FormatTle.tleChecksum(`${'0'.repeat(68)}-`)).toBe(0);
  });

  it('matches the published ISS checksums (7 and 7)', () => {
    expect(FormatTle.tleChecksum('1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927')).toBe(7);
    expect(FormatTle.tleChecksum('2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.72125391563537')).toBe(7);
  });
});

describe('FormatTle.setCharAt', () => {
  it('replaces within the string and ignores indexes past the end', () => {
    expect(FormatTle.setCharAt('abc', 0, 'X')).toBe('Xbc');
    expect(FormatTle.setCharAt('abc', 2, 'X')).toBe('abX');
    expect(FormatTle.setCharAt('abc', 3, 'X')).toBe('abc');
    expect(FormatTle.setCharAt('abc', 1, 'XY')).toBe('aXYc');
  });
});

describe('FormatTle angle and motion fields', () => {
  it('inclination pads to 8 and keeps 4 decimals', () => {
    expect(FormatTle.inclination(51.6416)).toBe(' 51.6416');
    expect(FormatTle.inclination(0)).toBe('  0.0000');
    expect(FormatTle.inclination('5.5')).toBe('  5.5000');
    expect(FormatTle.inclination(180)).toBe('180.0000');
    expect(() => FormatTle.inclination(1000)).toThrow(ValidationError);
    expect(() => FormatTle.inclination(1000)).toThrow('Inclination must be 8 characters');
  });

  it('right ascension pads to 8 and rounds to 4 decimals', () => {
    expect(FormatTle.rightAscension(247.4627)).toBe('247.4627');
    expect(FormatTle.rightAscension('7.12346')).toBe('  7.1235');
    expect(FormatTle.rightAscension(0)).toBe('  0.0000');
    expect(() => FormatTle.rightAscension(10000)).toThrow('Right ascension must be 8 characters');
  });

  it('argument of perigee pads to 8', () => {
    expect(FormatTle.argumentOfPerigee(130.536)).toBe('130.5360');
    expect(FormatTle.argumentOfPerigee('9')).toBe('  9.0000');
    expect(() => FormatTle.argumentOfPerigee(12345)).toThrow('Argument of perigee must be 8 characters');
  });

  it('mean anomaly pads to 8', () => {
    expect(FormatTle.meanAnomaly(325.0288)).toBe('325.0288');
    expect(FormatTle.meanAnomaly('1')).toBe('  1.0000');
    expect(() => FormatTle.meanAnomaly(12345)).toThrow('Mean anomaly must be 8 characters');
  });

  it('mean motion zero-pads to 11 with 8 decimals', () => {
    expect(FormatTle.meanMotion(15.72125391)).toBe('15.72125391');
    expect(FormatTle.meanMotion(1.5)).toBe('01.50000000');
    expect(FormatTle.meanMotion('0.25')).toBe('00.25000000');
    expect(() => FormatTle.meanMotion(100)).toThrow('Mean motion must be 11 characters');
  });
});

describe('FormatTle.eccentricity', () => {
  it('truncates numbers to 7 decimals without rounding', () => {
    expect(FormatTle.eccentricity(0.0006703)).toBe('0006703');
    expect(FormatTle.eccentricity(0.0002554)).toBe('0002554');
    expect(FormatTle.eccentricity(0.00067039999)).toBe('0006703');
    expect(FormatTle.eccentricity(0.5)).toBe('5000000');
    expect(FormatTle.eccentricity(0)).toBe('0000000');
  });

  it('handles values printed in exponent notation', () => {
    expect(FormatTle.eccentricity(1e-7)).toBe('0000001');
    expect(FormatTle.eccentricity(1.5e-7)).toBe('0000001');
    expect(FormatTle.eccentricity(5e-10)).toBe('0000000');
    expect(FormatTle.eccentricity(2.5e-5)).toBe('0000250');
  });

  it('accepts strings with or without the leading 0.', () => {
    expect(FormatTle.eccentricity('0.5')).toBe('5000000');
    expect(FormatTle.eccentricity('0.0006703')).toBe('0006703');
    expect(FormatTle.eccentricity('0006703')).toBe('0006703');
    expect(FormatTle.eccentricity('00067039999')).toBe('0006703');
    expect(FormatTle.eccentricity('1.234')).toBe('2340000');
  });
});

describe('FormatTle.formatMeanMotionDot and formatTleExponential', () => {
  it('formats mean motion dot with a sign column and no leading zero', () => {
    expect(FormatTle.formatMeanMotionDot(0.00001234)).toBe(' .00001234');
    expect(FormatTle.formatMeanMotionDot(-0.00002182)).toBe('-.00002182');
    expect(FormatTle.formatMeanMotionDot(0)).toBe(' .00000000');
    expect(FormatTle.formatMeanMotionDot(0.5)).toBe(' .50000000');
  });

  it('formats the implied-decimal exponential field', () => {
    expect(FormatTle.formatTleExponential(-1.1606e-5)).toBe('-11606-4');
    expect(FormatTle.formatTleExponential(1.1606e-5)).toBe(' 11606-4');
    expect(FormatTle.formatTleExponential(0.5)).toBe(' 50000+0');
    expect(FormatTle.formatTleExponential(1e-5)).toBe(' 10000-4');
    expect(FormatTle.formatTleExponential(0.12345)).toBe(' 12345+0');
    expect(FormatTle.formatTleExponential(12.345)).toBe(' 12345+2');
    expect(FormatTle.formatTleExponential(1.2345e-9)).toBe(' 12345-8');
    expect(FormatTle.formatTleExponential(1.2345e-10)).toBe(' 12345-9');
    expect(FormatTle.formatTleExponential(0.999996)).toBe(' 10000+1');
  });

  it('returns the zero field for zero, non-finite and unrepresentably small values', () => {
    expect(FormatTle.formatTleExponential(0)).toBe(' 00000+0');
    expect(FormatTle.formatTleExponential(Infinity)).toBe(' 00000+0');
    expect(FormatTle.formatTleExponential(NaN)).toBe(' 00000+0');
    expect(FormatTle.formatTleExponential(1e-11)).toBe(' 00000+0');
    expect(FormatTle.formatTleExponential(1e-10)).toBe(' 10000-9');
  });

  it('clamps very large values to the 99999+9 field', () => {
    expect(FormatTle.formatTleExponential(1e10)).toBe(' 99999+9');
    expect(FormatTle.formatTleExponential(-1e10)).toBe('-99999+9');
    expect(FormatTle.formatTleExponential(1e8)).toBe(' 10000+9');
    expect(FormatTle.formatTleExponential(1e9)).toBe(' 99999+9');
  });
});

describe('FormatTle.createTle', () => {
  const iss = {
    inc: 51.6416, meanmo: 15.72125391, rasc: 247.4627, argPe: 130.536, meana: 325.0288, ecen: 0.0006703,
    epochyr: 8, epochday: 264.51782528, intl: '98067A', scc: '25544', bstar: -1.1606e-5, meanMotionDot: -0.00002182, revAtEpoch: 56353, elementSetNo: 292,
  };

  it('builds the published ISS element set with correct checksums', () => {
    const { tle1, tle2 } = FormatTle.createTle(iss);
    const l1 = '1 25544U 98067A   08264.51782528 -.00002182  00000+0 -11606-4 0  292';
    const l2 = '2 25544  51.6416 247.4627 0006703 130.5360 325.0288 15.7212539156353';

    expect(tle1.length).toBe(69);
    expect(tle2.length).toBe(69);
    expect(tle1.slice(0, 68)).toBe(l1);
    expect(tle2.slice(0, 68)).toBe(`${l2}`.slice(0, 68));
    expect(tle1[68]).toBe(String(refChecksum(tle1)));
    expect(tle2[68]).toBe(String(refChecksum(tle2)));
  });

  it('uses defaults for classification, element set number, ephemeris type and rev number', () => {
    const { tle1, tle2 } = FormatTle.createTle({ inc: 1, meanmo: 1, rasc: 1, argPe: 1, meana: 1, ecen: 0, epochyr: 5, epochday: 1.5, intl: '00001A', scc: '5' });

    expect(tle1.slice(0, 32)).toBe('1 00005U 00001A   05001.50000000');
    expect(tle1.slice(32, 68)).toBe('  .00000000  00000+0  00000+0 0  999');
    const pre2 = '2 00005   1.0000   1.0000 0000000   1.0000   1.0000 01.00000000    0';

    expect(tle2).toBe(`${pre2}${refChecksum(pre2)}`);
  });

  it('pads the international designator, epoch year and classification', () => {
    const { tle1 } = FormatTle.createTle({ ...iss, intl: '98067A', epochyr: 9, classification: 'S', ephemerisType: 2 });

    expect(tle1.slice(7, 8)).toBe('S');
    expect(tle1.slice(18, 20)).toBe('09');
    expect(tle1[62]).toBe('2');
    expect(FormatTle.createTle({ ...iss, intl: '' }).tle1.slice(9, 17)).toBe('        ');
  });

  it('converts a 6-digit satellite number to alpha-5 and zero-pads short ones', () => {
    expect(FormatTle.createTle({ ...iss, scc: '100000' }).tle1.slice(2, 7)).toBe('A0000');
    expect(FormatTle.createTle({ ...iss, scc: '100000' }).tle2.slice(2, 7)).toBe('A0000');
    expect(FormatTle.createTle({ ...iss, scc: '25544' }).tle1.slice(2, 7)).toBe('25544');
    expect(FormatTle.createTle({ ...iss, scc: '1234' }).tle1.slice(2, 7)).toBe('01234');
    expect(FormatTle.createTle({ ...iss, scc: 'T0001' }).tle1.slice(2, 7)).toBe('T0001');
  });

  it('preserves the line 1 tail of a supplied satellite', () => {
    const sat1 = '1 25544U 98067A   08264.51782528 -.00002182  00000-0 -11606-4 0  2927';
    const { tle1 } = FormatTle.createTle({ ...iss, sat: { tle1: sat1 } as never });

    expect(tle1.slice(33, 68)).toBe(sat1.slice(33, 68));
  });

  it('formats rev number and element set number right-aligned', () => {
    const { tle1, tle2 } = FormatTle.createTle({ ...iss, revAtEpoch: 42, elementSetNo: 7 });

    expect(tle2.slice(63, 68)).toBe('   42');
    expect(tle1.slice(64, 68)).toBe('   7');
  });
});

describe('FormatTle validation details and exponent-notation eccentricities (round 2)', () => {
  const thrown = (fn: () => unknown): ValidationError => {
    try {
      fn();
    } catch (e) {
      return e as ValidationError;
    }
    throw new Error('did not throw');
  };

  it.each([
    ['inclination', () => FormatTle.inclination(1000), 'inclination', '1000.0000'],
    ['rightAscension', () => FormatTle.rightAscension(10000), 'rightAscension', '10000.0000'],
    ['argumentOfPerigee', () => FormatTle.argumentOfPerigee(12345), 'argPe', '12345.0000'],
    ['meanAnomaly', () => FormatTle.meanAnomaly(12345), 'meanAnomaly', '12345.0000'],
    ['meanMotion', () => FormatTle.meanMotion(100), 'meanMotion', '100.00000000'],
  ])('%s error names the field and carries the offending text', (_n, fn, field, value) => {
    const e = thrown(fn as () => unknown);

    expect(e).toBeInstanceOf(ValidationError);
    expect(e.field).toBe(field);
    expect(e.value).toBe(value);
  });

  it('accepts number and string inputs identically', () => {
    expect(FormatTle.argumentOfPerigee('130.536')).toBe(FormatTle.argumentOfPerigee(130.536));
    expect(FormatTle.argumentOfPerigee(' 130.536')).toBe('130.5360');
    expect(FormatTle.meanMotion('15.72125391')).toBe('15.72125391');
  });

  it('truncates exponent-notation eccentricities at the seventh decimal without junk digits', () => {
    expect(FormatTle.eccentricity(1e-6)).toBe('0000010');
    expect(FormatTle.eccentricity(1.5e-6)).toBe('0000015');
    expect(FormatTle.eccentricity(1.25e-7)).toBe('0000001');
    expect(FormatTle.eccentricity(1.234567e-6)).toBe('0000012');
    expect(FormatTle.eccentricity(9.87654321e-5)).toBe('0000987');
  });

  it('createTle writes a supplied second derivative of mean motion', () => {
    const { tle1 } = FormatTle.createTle({
      inc: 1, meanmo: 1, rasc: 1, argPe: 1, meana: 1, ecen: 0, epochyr: 5, epochday: 1, intl: '00001A', scc: '5', meanMotionDdot: 1.1606e-5, bstar: 2.5e-4,
    });

    expect(tle1.slice(44, 61)).toBe(' 11606-4  25000-3');
  });

  it('formatTleExponential and formatMeanMotionDot signs use strict thresholds', () => {
    expect(FormatTle.formatTleExponential(-0.5)).toBe('-50000+0');
    expect(FormatTle.formatMeanMotionDot(-0)).toBe(' .00000000');
    expect(FormatTle.formatMeanMotionDot(-1e-9)).toBe('-.00000000');
  });
});

describe('FormatTle.eccentricity validation error details (round 3)', () => {
  it('too-long mantissa raises a ValidationError carrying the field name and the offending 8-character value', () => {
    let caught: unknown;

    try {
      FormatTle.eccentricity('0.12345678');
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Error);
    expect((caught as Error).message).toBe('Eccentricity must be 7 characters');
    expect((caught as Error).name).toBe('ValidationError');
    expect((caught as { field?: string }).field).toBe('eccentricity');
    expect((caught as { value?: unknown }).value).toBe('12345678');
  });
});
