/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { ValidationError } from '../../errors';
import { SINGULAR_DOP, calculateDop } from '../dop';

describe('calculateDop validation (mutation campaign)', () => {
  const good = [
    { az: 0, el: 90 },
    { az: 0, el: 0 },
    { az: 120, el: 0 },
    { az: 240, el: 0 },
  ];

  it.each([
    ['NaN azimuth', { az: NaN, el: 10 }],
    ['infinite azimuth', { az: Infinity, el: 10 }],
    ['NaN elevation', { az: 10, el: NaN }],
    ['infinite elevation', { az: 10, el: -Infinity }],
  ])('throws a ValidationError naming lookAngles for %s', (_name, bad) => {
    let caught: unknown;

    try {
      calculateDop([...good, bad]);
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(ValidationError);
    expect((caught as ValidationError).message).toBe('Look angles must be finite');
    expect((caught as ValidationError).field).toBe('lookAngles');
    expect((caught as ValidationError).value).toBe(bad);
  });

  it('validates before the minimum-count check', () => {
    expect(() => calculateDop([{ az: NaN, el: 0 }])).toThrow('Look angles must be finite');
  });

  it('returns a fresh copy of the sentinel, not the frozen object', () => {
    const r = calculateDop(good.slice(0, 3));

    expect(r).toEqual(SINGULAR_DOP);
    expect(r).not.toBe(SINGULAR_DOP);
    expect(Object.isFrozen(r)).toBe(false);
  });

  it('is invariant to a common azimuth rotation and satellite order', () => {
    const a = calculateDop(good);
    const rotated = calculateDop(good.map((s) => ({ az: s.az + 37, el: s.el })).reverse());

    expect(rotated.gdop).toBeCloseTo(a.gdop, 9);
    expect(rotated.hdop).toBeCloseTo(a.hdop, 9);
    expect(rotated.vdop).toBeCloseTo(a.vdop, 9);
    expect(rotated.tdop).toBeCloseTo(a.tdop, 9);
  });

  it('converts TDOP to seconds by dividing by the speed of light only when asked', () => {
    const m = calculateDop(good);
    const s = calculateDop(good, { tdopInSeconds: true });

    expect(m.tdop).toBeCloseTo(Math.sqrt(1 / 3), 9);
    expect(s.tdop).toBeCloseTo(Math.sqrt(1 / 3) / 299792458, 18);
    expect(calculateDop(good, { tdopInSeconds: false }).tdop).toBeCloseTo(m.tdop, 12);
  });

  it('keeps the geometry rank test independent of how many satellites share a plane', () => {
    // Many satellites, all on the same meridian great circle: singular regardless of count.
    const arc = [10, 30, 50, 70, 90, 110, 130, 150].map((el) => ({ az: 0, el: el > 90 ? 180 - el : el }));
    const arc2 = arc.map((s, i) => (i % 2 ? { az: 180, el: s.el } : s));

    expect(calculateDop(arc2)).toEqual(SINGULAR_DOP);
  });
});
