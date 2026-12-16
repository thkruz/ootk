/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import type { Degrees } from '../../types/types';
import { ValidationError } from '../../errors';
import { GnssAntenna } from '../GnssAntenna';
import { ClockModel } from '../Holdover';
import { HoldoverTracker } from '../HoldoverTracker';

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('GnssAntenna validation (mutation campaign)', () => {
  it('rejects an empty table with its message and field', () => {
    const e = thrown(() => new GnssAntenna({ elevationGainTable: [] }));

    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toBe('GnssAntenna needs at least one elevation gain point');
    expect(e.field).toBe('elevationGainTable');
  });

  it('accepts elevations of exactly -90 and 90 and rejects beyond them', () => {
    expect(() => new GnssAntenna({ elevationGainTable: [{ el: -90, gainDbic: -9 }, { el: 90, gainDbic: 3 }] })).not.toThrow();
    for (const el of [-90.001, 90.001, NaN, Infinity, -Infinity]) {
      const e = thrown(() => new GnssAntenna({ elevationGainTable: [{ el, gainDbic: 0 }] }));

      expect(e.message).toBe('Elevation must be between -90 and 90 degrees');
      expect(e.field).toBe('el');
      expect(e.value).toBe(el);
    }
  });

  it('rejects non-finite gain with its message and field', () => {
    for (const g of [NaN, Infinity, -Infinity]) {
      const e = thrown(() => new GnssAntenna({ elevationGainTable: [{ el: 10, gainDbic: g }] }));

      expect(e.message).toBe('Gain must be finite');
      expect(e.field).toBe('gainDbic');
    }
  });

  it('rejects duplicate elevations, including ones given out of order', () => {
    const e = thrown(() => new GnssAntenna({ elevationGainTable: [{ el: 30, gainDbic: 1 }, { el: 5, gainDbic: 0 }, { el: 30, gainDbic: 2 }] }));

    expect(e.message).toBe('Elevation values must be unique');
    expect(e.field).toBe('elevationGainTable');
    expect(e.value).toBe(30);
  });
});

describe('GnssAntenna.getGainToward (mutation campaign)', () => {
  const antenna = new GnssAntenna({
    elevationGainTable: [
      { el: 0, gainDbic: -6 },
      { el: 5, gainDbic: -3 },
      { el: 30, gainDbic: 0 },
    ],
  });
  const gain = (el: number) => antenna.getGainToward(0 as Degrees, el as Degrees);

  it('holds the last value above the last table elevation (table ending below zenith)', () => {
    expect(gain(30)).toBe(0);
    expect(gain(60)).toBe(0);
    expect(gain(90)).toBe(0);
  });

  it('holds the first value below the first table elevation', () => {
    expect(gain(-45)).toBe(-6);
    expect(gain(0)).toBe(-6);
  });

  it('interpolates linearly in dB inside each segment and hits the knots exactly', () => {
    expect(gain(2.5)).toBeCloseTo(-4.5, 12); // halfway -6 to -3
    expect(gain(5)).toBe(-3);
    expect(gain(17.5)).toBeCloseTo(-1.5, 12); // halfway -3 to 0
    expect(gain(10)).toBeCloseTo(-3 + (5 / 25) * 3, 12);
  });
});

describe('HoldoverTracker (mutation campaign)', () => {
  it('rejects a non-positive or NaN threshold with message and field', () => {
    for (const t of [0, -1, NaN]) {
      const e = thrown(() => new HoldoverTracker(new ClockModel(), t));

      expect(e.message).toBe('thresholdSec must be > 0');
      expect(e.field).toBe('thresholdSec');
    }
  });

  it('reports a receiver that never had a fix with every field null/false', () => {
    const tr = new HoldoverTracker(new ClockModel({ initialFrequencyOffset: 1e-9 }), 1e-6);

    expect(tr.evaluate({ hasFix: false, timeSinceLastFixSec: null })).toEqual({
      inHoldover: false,
      secondsInHoldover: null,
      timeErrorSec: null,
      thresholdExceeded: false,
      secondsUntilThreshold: null,
    });
  });

  it('reports zero error with a fix and the full time to threshold', () => {
    // x(t) = y0 t = 1e-9 t; bound reaches 1e-6 s at 1000 s.
    const tr = new HoldoverTracker(new ClockModel({ initialFrequencyOffset: 1e-9 }), 1e-6);
    const s = tr.evaluate({ hasFix: true, timeSinceLastFixSec: 0 });

    expect(s.inHoldover).toBe(false);
    expect(s.secondsInHoldover).toBe(0);
    expect(s.timeErrorSec).toBe(0);
    expect(s.thresholdExceeded).toBe(false);
    expect(s.secondsUntilThreshold).toBeCloseTo(1000, 6);
  });

  it('computes holdover error and remaining time without a fix', () => {
    const tr = new HoldoverTracker(new ClockModel({ initialFrequencyOffset: 1e-9 }), 1e-6);
    const s = tr.evaluate({ hasFix: false, timeSinceLastFixSec: 400 });

    expect(s.inHoldover).toBe(true);
    expect(s.secondsInHoldover).toBe(400);
    expect(s.timeErrorSec).toBeCloseTo(4e-7, 15);
    expect(s.thresholdExceeded).toBe(false);
    expect(s.secondsUntilThreshold).toBeCloseTo(600, 6);
  });

  it('treats error equal to the threshold as exceeded (>=, not >)', () => {
    const stub = { timeErrorAt: () => 1e-6, timeToExceed: () => 5 } as unknown as ClockModel;
    const tr = new HoldoverTracker(stub, 1e-6);
    const s = tr.evaluate({ hasFix: false, timeSinceLastFixSec: 5 });

    expect(s.thresholdExceeded).toBe(true);
    expect(s.secondsUntilThreshold).toBe(0);
    expect(new HoldoverTracker(stub, 1.0000001e-6).evaluate({ hasFix: false, timeSinceLastFixSec: 5 }).thresholdExceeded).toBe(false);
  });
});
