import { describe, expect, it } from 'vitest';
import { ALPHA5, convert6DigitToA5, convertA5to6Digit } from '../alpha5';
import { ValidationError } from '../../errors';

const err = (fn: () => unknown): ValidationError => {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('did not throw');
};

describe('alpha-5 published mapping (Space-Track: I and O skipped)', () => {
  it('table matches the letters A..Z without I and O', () => {
    const letters = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('');

    expect(Object.keys(ALPHA5)).toEqual(letters);
    letters.forEach((l, i) => expect(ALPHA5[l as keyof typeof ALPHA5]).toBe(String(10 + i)));
  });

  it('convertA5to6Digit decodes every letter and boundary', () => {
    expect(convertA5to6Digit('A0000')).toBe('100000');
    expect(convertA5to6Digit('H9999')).toBe('179999');
    expect(convertA5to6Digit('J0000')).toBe('180000');
    expect(convertA5to6Digit('N1234')).toBe('221234');
    expect(convertA5to6Digit('P0000')).toBe('230000');
    expect(convertA5to6Digit('Z9999')).toBe('339999');
    expect(convertA5to6Digit('z9999')).toBe('339999');
    expect(convertA5to6Digit('b1234')).toBe('111234');
  });

  it('convertA5to6Digit passes numeric forms through unchanged', () => {
    expect(convertA5to6Digit('25544')).toBe('25544');
    expect(convertA5to6Digit('00005')).toBe('00005');
    expect(convertA5to6Digit('1234')).toBe('1234');
    expect(convertA5to6Digit('')).toBe('');
    expect(convertA5to6Digit('339999')).toBe('339999');
    expect(convertA5to6Digit('123456789')).toBe('123456789');
    expect(convertA5to6Digit(' 2554')).toBe(' 2554');
    expect(convertA5to6Digit(' 25544 ')).toBe(' 25544 ');
  });

  it('convertA5to6Digit rejects malformed input with field and value', () => {
    let e = err(() => convertA5to6Digit('340000'));

    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toMatch(/6-digit SCC number exceeds/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('340000');
    expect(() => convertA5to6Digit('339999')).not.toThrow();
    e = err(() => convertA5to6Digit('Z99999'));
    expect(e.message).toMatch(/exceeds TLE alpha-5 capacity/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('Z99999');
    e = err(() => convertA5to6Digit('Z999'.padEnd(5, 'x')));
    expect(e.message).toMatch(/must have 4 trailing digits/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('Z999x');
    e = err(() => convertA5to6Digit('I1234'));
    expect(e.message).toMatch(/alpha-5 or all-numeric/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('I1234');
    expect(err(() => convertA5to6Digit('O1234')).message).toMatch(/alpha-5 or all-numeric/u);
    expect(err(() => convertA5to6Digit('12a45')).message).toMatch(/alpha-5 or all-numeric/u);
    expect(err(() => convertA5to6Digit('1234a')).message).toMatch(/alpha-5 or all-numeric/u);
  });
});

describe('convert6DigitToA5', () => {
  it('encodes boundaries', () => {
    expect(convert6DigitToA5('100000')).toBe('A0000');
    expect(convert6DigitToA5('179999')).toBe('H9999');
    expect(convert6DigitToA5('180000')).toBe('J0000');
    expect(convert6DigitToA5('230000')).toBe('P0000');
    expect(convert6DigitToA5('339999')).toBe('Z9999');
    expect(convert6DigitToA5('221234')).toBe('N1234');
  });

  it('drops the leading zero below 100000 and keeps short inputs', () => {
    expect(convert6DigitToA5('099999')).toBe('99999');
    expect(convert6DigitToA5('025544')).toBe('25544');
    expect(convert6DigitToA5('000005')).toBe('00005');
    expect(convert6DigitToA5('25544')).toBe('25544');
    expect(convert6DigitToA5('')).toBe('');
    expect(convert6DigitToA5('A0000')).toBe('A0000');
  });

  it('round-trips every prefix and the whole alpha-5 range at sampled points', () => {
    for (let n = 100000; n <= 339999; n += 997) {
      expect(convertA5to6Digit(convert6DigitToA5(String(n)))).toBe(String(n));
    }
    expect(convertA5to6Digit(convert6DigitToA5('339999'))).toBe('339999');
  });

  it('rejects out-of-range and malformed inputs with messages, field and value', () => {
    let e = err(() => convert6DigitToA5('340000'));

    expect(e.message).toMatch(/exceeds TLE alpha-5 capacity \(max 339999\)/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('340000');
    e = err(() => convert6DigitToA5('1234567'));
    expect(e.message).toMatch(/exceeds TLE alpha-5 capacity/u);
    expect(e.value).toBe('1234567');
    expect(e.field).toBe('sccNum');
    e = err(() => convert6DigitToA5('Z99999'));
    expect(e.message).toMatch(/Alpha-5 SCC number exceeds/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('Z99999');
    e = err(() => convert6DigitToA5('a12b45'));
    expect(e.message).toMatch(/4 trailing digits/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('a12b45');
    e = err(() => convert6DigitToA5('12a456'));
    expect(e.message).toMatch(/must be numeric/u);
    expect(e.field).toBe('sccNum');
    expect(e.value).toBe('12a456');
    expect(err(() => convert6DigitToA5('12345.')).message).toMatch(/must be numeric/u);
    expect(err(() => convert6DigitToA5('a12345')).message).toMatch(/Alpha-5 SCC number exceeds/u);
    expect(err(() => convert6DigitToA5('9a1234')).message).toMatch(/must be numeric/u);
    // 6 digits whose two-digit prefix is not in the table (e.g. 100xxx..339xxx are all present; none missing) so guard by regex
    expect(err(() => convert6DigitToA5('-12345')).message).toMatch(/must be numeric/u);
  });

  it('anchors the alpha-5 digit patterns at both ends', () => {
    expect(err(() => convertA5to6Digit('Zx12345')).message).toMatch(/must have 4 trailing digits/u);
    expect(err(() => convertA5to6Digit('Z12345x')).message).toMatch(/must have 4 trailing digits/u);
    expect(err(() => convertA5to6Digit('Zxx1234')).message).toMatch(/must have 4 trailing digits/u);
    expect(err(() => convertA5to6Digit('Z1234x')).message).toMatch(/must have 4 trailing digits/u);
    expect(err(() => convertA5to6Digit('Z123456')).message).toMatch(/exceeds TLE alpha-5 capacity/u);
  });

  it('range-checks the trimmed numeric value', () => {
    expect(err(() => convertA5to6Digit(' 340000')).message).toMatch(/exceeds TLE alpha-5 capacity/u);
    expect(err(() => convertA5to6Digit('340000 ')).message).toMatch(/exceeds TLE alpha-5 capacity/u);
    expect(convertA5to6Digit(' 339999')).toBe(' 339999');
  });
});
