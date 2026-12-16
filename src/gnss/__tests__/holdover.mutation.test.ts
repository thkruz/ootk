/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { ValidationError } from '../../errors';
import { ClockModel } from '../Holdover';

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('ClockModel validation (mutation campaign)', () => {
  it.each(['initialTimeOffsetSec', 'initialFrequencyOffset', 'agingPerSec'])('names %s when it is not finite', (name) => {
    for (const v of [NaN, Infinity]) {
      const e = thrown(() => new ClockModel({ [name]: v }));

      expect(e.message).toBe(`${name} must be finite`);
      expect(e.field).toBe(name);
    }
  });

  it('accepts sigmaMultiplier 0 but rejects negative or non-finite values', () => {
    expect(() => new ClockModel({ sigmaMultiplier: 0 })).not.toThrow();
    for (const k of [-0.1, NaN, Infinity]) {
      const e = thrown(() => new ClockModel({ sigmaMultiplier: k }));

      expect(e.message).toBe('sigmaMultiplier must be a finite number >= 0');
      expect(e.field).toBe('sigmaMultiplier');
    }
  });

  it('accepts zero noise coefficients and rejects negative or non-finite ones', () => {
    expect(() => new ClockModel({ noise: { h0: 0, hMinus2: 0 } })).not.toThrow();
    for (const noise of [{ h0: -1e-20, hMinus2: 0 }, { h0: 0, hMinus2: -1e-20 }, { h0: NaN, hMinus2: 0 }, { h0: 0, hMinus2: Infinity }]) {
      const e = thrown(() => new ClockModel({ noise }));

      expect(e.message).toBe('Noise coefficients must be finite and >= 0');
      expect(e.field).toBe('noise');
    }
  });
});

describe('ClockModel.noiseFromAllan (mutation campaign)', () => {
  it('computes h0 = 2 s1^2 and h-2 = 3 s^2 / (2 pi^2 tau) with a one-day default tau', () => {
    const n = ClockModel.noiseFromAllan(1e-11, 2e-13);

    expect(n.h0).toBeCloseTo(2e-22, 30);
    expect(n.hMinus2 / ((3 * 4e-26) / (2 * Math.PI * Math.PI * 86400))).toBeCloseTo(1, 12);
    const m = ClockModel.noiseFromAllan(0, 1e-12, 1000);

    expect(m.h0).toBe(0);
    expect(m.hMinus2 / ((3 * 1e-24) / (2 * Math.PI * Math.PI * 1000))).toBeCloseTo(1, 12);
  });

  it('accepts zero deviations and rejects negative deviations and non-positive tau', () => {
    expect(ClockModel.noiseFromAllan(0, 0)).toEqual({ h0: 0, hMinus2: 0 });
    for (const args of [[-1e-12, 0, 100], [1e-12, -1e-12, 100], [1e-12, 0, 0], [1e-12, 0, -5], [1e-12, 0, NaN]] as const) {
      const e = thrown(() => ClockModel.noiseFromAllan(args[0], args[1], args[2]));

      expect(e.message).toBe('Allan deviations must be >= 0 and tau > 0');
      expect(e.field).toBe('allan');
      expect(e.value).toEqual({ whiteFmSigma1s: args[0], randomWalkSigma: args[1], randomWalkTauSec: args[2] });
    }
  });
});

describe('ClockModel time error and threshold crossing (mutation campaign)', () => {
  it('sigmaAt is zero for negative time (not NaN) and for zero time', () => {
    const c = new ClockModel({ noise: { h0: 1e-18, hMinus2: 1e-26 } });

    expect(c.sigmaAt(-5)).toBe(0);
    expect(c.sigmaAt(0)).toBe(0);
    // q1 = h0/2 = 5e-19, q2 = 2 pi^2 h-2; sigma^2 = q1 t + q2 t^3/3 at t = 100 s.
    const expected = Math.sqrt(5e-19 * 100 + (2 * Math.PI * Math.PI * 1e-26 * 1e6) / 3);

    expect(c.sigmaAt(100)).toBeCloseTo(expected, 20);
  });

  it('timeErrorAt rejects negative and non-finite time with message and field, accepts zero', () => {
    const c = new ClockModel({ initialTimeOffsetSec: 1e-7 });

    expect(c.timeErrorAt(0)).toBeCloseTo(1e-7, 18);
    for (const t of [-1e-9, NaN, Infinity]) {
      const e = thrown(() => c.timeErrorAt(t));

      expect(e.message).toBe('secondsSinceLossOfFix must be finite and >= 0');
      expect(e.field).toBe('secondsSinceLossOfFix');
    }
  });

  it('timeToExceed rejects a non-positive threshold with message and field', () => {
    for (const th of [0, -1, NaN]) {
      const e = thrown(() => new ClockModel().timeToExceed(th));

      expect(e.message).toBe('thresholdSeconds must be > 0');
      expect(e.field).toBe('thresholdSeconds');
    }
  });

  it('returns fromSec when the bound already equals the threshold there', () => {
    const c = new ClockModel({ initialTimeOffsetSec: 1e-6, initialFrequencyOffset: 1e-9 });

    expect(c.timeToExceed(1e-6)).toBe(0);
    expect(c.timeToExceed(1e-6, 0)).toBe(0);
  });

  it('finds the first crossing of +threshold, not a later crossing of -threshold', () => {
    // x(t) = y0 t + 0.5 D t^2 with y0 = 1e-6, D = -1e-6: x = 1e-6 t - 5e-7 t^2, peak 5e-7 at t = 1.
    // For threshold 1e-7: 5e-7 t^2 - 1e-6 t + 1e-7 = 0 -> t^2 - 2 t + 0.2 = 0 -> t = 1 -+ sqrt(0.8).
    const c = new ClockModel({ initialFrequencyOffset: 1e-6, agingPerSec: -1e-6 });

    expect(c.timeToExceed(1e-7)).toBeCloseTo(1 - Math.sqrt(0.8), 9);
    // From after the dip, the next crossing is the second root.
    expect(c.timeToExceed(1e-7, 0.5)).toBe(0.5);
    expect(c.timeToExceed(1e-7, 1.9)).toBeGreaterThan(1.9);
  });

  it('uses the exact deterministic root even when noise is present but sigmaMultiplier is 0', () => {
    // Narrow excursion: x(t) = 1e-6 t - 0.5 d t^2 peaks at 1.0000001e-6 (just above the 1e-6 threshold).
    const y0 = 1e-6;
    const peak = 1.0000001e-6;
    const d = (y0 * y0) / (2 * peak); // |D|/... with a = d/... : x = y0 t - (d) t^2, peak y0^2/(4 d)
    const aging = -4 * ((y0 * y0) / (4 * peak)) * 0.5; // D such that 0.5 D = -(y0^2 / (4 peak))
    const half = (y0 * y0) / (4 * peak);
    const disc = y0 * y0 - 4 * half * 1e-6;
    const first = (y0 - Math.sqrt(disc)) / (2 * half);
    const noisy = new ClockModel({ initialFrequencyOffset: y0, agingPerSec: aging, noise: { h0: 1e-30, hMinus2: 0 }, sigmaMultiplier: 0 });
    const plain = new ClockModel({ initialFrequencyOffset: y0, agingPerSec: aging });

    expect(d).toBeGreaterThan(0);
    expect(plain.timeToExceed(1e-6)).toBeCloseTo(first, 6);
    expect(noisy.timeToExceed(1e-6)).toBeCloseTo(first, 6);
    expect(first).toBeLessThan(2.1);
  });

  it('finds a stochastic-bound crossing by scanning and bisection, and returns Infinity if never reached', () => {
    // Pure white-FM noise, k = 3: bound = 3 sqrt(q1 t) with q1 = h0 / 2 = 5e-19 -> reaches 1e-6 at t = 1e-12 / (9 q1) s.
    const c = new ClockModel({ noise: { h0: 1e-18, hMinus2: 0 } });

    expect(c.timeToExceed(1e-6) / (1e-12 / (9 * 5e-19))).toBeCloseTo(1, 9);
    const quiet = new ClockModel({ noise: { h0: 0, hMinus2: 0 } });

    expect(quiet.timeToExceed(1e-6)).toBe(Infinity);
  });

  it('round-trips through serialize / deserialize including noise', () => {
    const c = new ClockModel({ initialTimeOffsetSec: 1e-8, initialFrequencyOffset: 2e-9, agingPerSec: 3e-13, noise: { h0: 4e-20, hMinus2: 5e-28 }, sigmaMultiplier: 2 });

    expect(ClockModel.deserialize(c.serialize()).serialize()).toEqual(c.serialize());
    expect(ClockModel.deserialize(new ClockModel().serialize()).noise).toBeNull();
  });
});
