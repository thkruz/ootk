/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { ValidationError } from '../../errors';
import { Antenna } from '../Antenna';
import {
  CommDeviceType,
  type Dbm,
  type Dbw,
  type Decibels,
  type Hertz,
  ModulationType,
  SPEED_OF_LIGHT_KM_S,
  type Watts,
  calculateFspl,
  calculatePropagationDelay,
  dbmToDbw,
  dbwToDbm,
  dbwToWatts,
  wattsToDbw,
} from '../CommTypes';
import { ebN0FromCno, marginAtRange, thresholdRangeKm } from '../LinkBudgetSweep';

function thrown(fn: () => unknown): Error & { field?: string; value?: unknown } {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('did not throw');
}

describe('CommTypes conversions (mutation campaign)', () => {
  it('converts watts to dBW and back at decade points', () => {
    expect(wattsToDbw(1 as Watts)).toBeCloseTo(0, 12);
    expect(wattsToDbw(1000 as Watts)).toBeCloseTo(30, 12);
    expect(wattsToDbw(0.001 as Watts)).toBeCloseTo(-30, 12);
    expect(wattsToDbw(2 as Watts)).toBeCloseTo(3.0103, 4);
    expect(dbwToWatts(0 as Dbw)).toBeCloseTo(1, 12);
    expect(dbwToWatts(30 as Dbw)).toBeCloseTo(1000, 9);
    expect(dbwToWatts(-30 as Dbw)).toBeCloseTo(0.001, 15);
    expect(dbwToWatts(3 as Dbw)).toBeCloseTo(1.99526, 4);
  });

  it('shifts between dBm and dBW by exactly 30 dB', () => {
    expect(dbmToDbw(30 as Dbm)).toBe(0);
    expect(dbmToDbw(0 as Dbm)).toBe(-30);
    expect(dbwToDbm(0 as Dbw)).toBe(30);
    expect(dbwToDbm(-30 as Dbw)).toBe(0);
    expect(dbwToDbm(dbmToDbw(17 as Dbm))).toBe(17);
  });

  it('computes free-space path loss from the Friis form in kilometres and hertz', () => {
    // Exact: 20 log10(4 pi d f / c) with d in metres.
    const exact = (km: number, hz: number): number => 20 * Math.log10((4 * Math.PI * km * 1000 * hz) / 299792458);

    for (const [km, hz] of [[1000, 1e9], [35786, 12e9], [0.5, 2.2e9], [384400, 8.4e9]] as const) {
      expect(Math.abs(calculateFspl(km, hz as Hertz) - exact(km, hz))).toBeLessThan(0.005);
    }
    // Scaling: doubling the distance or the frequency adds 6.0206 dB.
    expect(calculateFspl(2000, 1e9 as Hertz) - calculateFspl(1000, 1e9 as Hertz)).toBeCloseTo(6.0206, 4);
    expect(calculateFspl(1000, 2e9 as Hertz) - calculateFspl(1000, 1e9 as Hertz)).toBeCloseTo(6.0206, 4);
  });

  it('computes propagation delay with the exact speed of light', () => {
    expect(SPEED_OF_LIGHT_KM_S).toBe(299792.458);
    expect(calculatePropagationDelay(299792.458)).toBeCloseTo(1, 12);
    expect(calculatePropagationDelay(35786)).toBeCloseTo(0.119370, 5);
    expect(calculatePropagationDelay(0)).toBe(0);
  });

  it('pins the enumeration wire values', () => {
    expect(ModulationType).toEqual({
      BPSK: 'BPSK', QPSK: 'QPSK', PSK8: '8PSK', QAM16: '16QAM', QAM64: '64QAM', FM: 'FM', AM: 'AM', OOK: 'OOK', GMSK: 'GMSK', OQPSK: 'OQPSK',
    });
    expect(CommDeviceType).toEqual({ TRANSMITTER: 'TRANSMITTER', RECEIVER: 'RECEIVER', TRANSPONDER: 'TRANSPONDER', BEACON: 'BEACON' });
  });
});

describe('LinkBudgetSweep (mutation campaign)', () => {
  it('Eb/N0 is C/N0 minus 10 log10 of the data rate', () => {
    expect(ebN0FromCno(60, 1e6)).toBeCloseTo(0, 12);
    expect(ebN0FromCno(50, 1000)).toBeCloseTo(20, 12);
    expect(ebN0FromCno(50, 1)).toBeCloseTo(50, 12);
    expect(ebN0FromCno(40, 2)).toBeCloseTo(36.9897, 4);
  });

  it('rejects a non-positive data rate with a RangeError', () => {
    for (const r of [0, -10, NaN]) {
      expect(() => ebN0FromCno(50, r)).toThrow(RangeError);
      expect(() => ebN0FromCno(50, r)).toThrow('dataRateBps must be greater than zero');
    }
  });

  it('scales margin by 20 log10 of the range ratio', () => {
    expect(marginAtRange(3, 1000, 2000)).toBeCloseTo(3 - 6.0206, 4);
    expect(marginAtRange(3, 1000, 500)).toBeCloseTo(3 + 6.0206, 4);
    expect(marginAtRange(3, 1000, 1000)).toBe(3);
    expect(marginAtRange(0, 1000, 10000)).toBeCloseTo(-20, 12);
  });

  it('rejects non-positive ranges on either side', () => {
    for (const [a, b] of [[0, 100], [100, 0], [-1, 100], [100, -1], [NaN, 100], [100, NaN]] as const) {
      expect(() => marginAtRange(1, a, b)).toThrow(RangeError);
      expect(() => marginAtRange(1, a, b)).toThrow('ranges must be greater than zero');
    }
  });

  it('threshold range grows by a factor 10^(margin/20)', () => {
    expect(thresholdRangeKm(20, 1000)).toBeCloseTo(10000, 8);
    expect(thresholdRangeKm(0, 1000)).toBe(1000);
    expect(thresholdRangeKm(-20, 1000)).toBeCloseTo(100, 10);
    expect(thresholdRangeKm(6.0206, 1000)).toBeCloseTo(2000, 0);
    // Consistency: margin at the threshold range is zero.
    expect(marginAtRange(7.5, 1000, thresholdRangeKm(7.5, 1000))).toBeCloseTo(0, 10);
  });

  it('rejects a non-positive reference range', () => {
    for (const r of [0, -5, NaN]) {
      expect(() => thresholdRangeKm(3, r)).toThrow(RangeError);
      expect(() => thresholdRangeKm(3, r)).toThrow('refRangeKm must be greater than zero');
    }
  });
});

describe('Antenna (mutation campaign)', () => {
  it('validates efficiency bounds inclusively with message and field', () => {
    expect(() => new Antenna({ gain: 10 as Decibels, efficiency: 0 })).not.toThrow();
    expect(() => new Antenna({ gain: 10 as Decibels, efficiency: 1 })).not.toThrow();
    for (const eff of [-0.001, 1.001]) {
      const e = thrown(() => new Antenna({ gain: 10 as Decibels, efficiency: eff }));

      expect(e).toBeInstanceOf(ValidationError);
      expect(e.message).toBe('Antenna efficiency must be between 0 and 1');
      expect(e.field).toBe('efficiency');
      expect(e.value).toBe(eff);
    }
  });

  it('defaults efficiency to 0.55 and omnidirectional is 0 dB, 360 deg, efficiency 1', () => {
    expect(new Antenna({ gain: 3 as Decibels }).efficiency).toBe(0.55);
    const o = Antenna.omnidirectional();

    expect([o.gain, o.beamwidth, o.efficiency]).toEqual([0, 360, 1]);
  });

  it('dish gain matches 4 pi A eta / lambda^2 and beamwidth is 70 lambda / D', () => {
    const d = 3.7;
    const f = 12e9;
    const lambda = 299792458 / f;
    const area = (Math.PI * d * d) / 4;
    const a = Antenna.fromDishDiameter(d, f, 0.65);

    expect(a.gain).toBeCloseTo(10 * Math.log10((0.65 * 4 * Math.PI * area) / (lambda * lambda)), 9);
    expect(a.beamwidth).toBeCloseTo((70 * lambda) / d, 12);
    expect(a.efficiency).toBe(0.65);
    // Default efficiency 0.55; a 1 m dish at 10 GHz is 37.8 dBi at 55 percent.
    const def = Antenna.fromDishDiameter(1, 10e9);

    expect(def.efficiency).toBe(0.55);
    expect(def.gain).toBeCloseTo(10 * Math.log10((0.55 * (Math.PI * 1 * 10e9) ** 2) / 299792458 ** 2), 9);
    expect(def.gain).toBeCloseTo(37.81, 2);
    // Doubling diameter adds 6.02 dB.
    expect(Antenna.fromDishDiameter(2, 10e9).gain - def.gain).toBeCloseTo(6.0206, 4);
  });

  it('off-axis loss is -3 dB at the half-power angle, quadratic, and floored at -10 dBi', () => {
    const a = new Antenna({ gain: 30 as Decibels, beamwidth: 2 });

    expect(a.getOffAxisLoss(0)).toBeCloseTo(0, 12);
    expect(a.getOffAxisLoss(1)).toBeCloseTo(-3, 12);
    expect(a.getOffAxisLoss(-1)).toBeCloseTo(-3, 12);
    expect(a.getOffAxisLoss(2)).toBeCloseTo(-12, 12);
    expect(a.getOffAxisLoss(3)).toBeCloseTo(-27, 12);
    expect(a.getOffAxisLoss(10)).toBeCloseTo(-40, 12); // floor: -(30 + 10)
    expect(a.getEffectiveGain(10)).toBeCloseTo(-10, 12);
    expect(a.getEffectiveGain(1)).toBeCloseTo(27, 12);
    // A gain already below -10 dBi: the floor is above the pattern, so only the main-lobe roll-off applies.
    const weak = new Antenna({ gain: -20 as Decibels, beamwidth: 2 });

    expect(weak.getOffAxisLoss(1)).toBeCloseTo(-3, 12);
    expect(weak.getOffAxisLoss(2)).toBeCloseTo(-12, 12);
  });

  it('has no off-axis loss without a beamwidth or at 360 degrees, but does at 359.9', () => {
    expect(new Antenna({ gain: 10 as Decibels }).getOffAxisLoss(45)).toBe(0);
    expect(new Antenna({ gain: 10 as Decibels, beamwidth: 360 }).getOffAxisLoss(45)).toBe(0);
    expect(new Antenna({ gain: 10 as Decibels, beamwidth: 359.9 }).getOffAxisLoss(100)).toBeLessThan(0);
  });

  it('getGainToward returns peak gain; clone and serialize round-trip every field', () => {
    const a = new Antenna({ gain: 22.5 as Decibels, beamwidth: 4, efficiency: 0.7 });

    expect(a.getGainToward(123 as never, 45 as never)).toBe(22.5);
    expect(a.clone()).not.toBe(a);
    expect(a.clone().serialize()).toEqual({ gain: 22.5, beamwidth: 4, efficiency: 0.7 });
    expect(Antenna.deserialize(a.serialize()).serialize()).toEqual({ gain: 22.5, beamwidth: 4, efficiency: 0.7 });
  });

  it('formats toString with gain, optional beamwidth and rounded efficiency', () => {
    expect(new Antenna({ gain: 45 as Decibels, beamwidth: 1.5, efficiency: 0.65 }).toString()).toBe(
      '[Antenna]\n  Gain: 45.0 dB\n  Beamwidth: 1.5°\n  Efficiency: 65%',
    );
    expect(new Antenna({ gain: 3.14 as Decibels }).toString()).toBe('[Antenna]\n  Gain: 3.1 dB\n  Efficiency: 55%');
  });
});
