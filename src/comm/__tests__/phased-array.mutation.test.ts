/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { GnssAntenna } from '../../gnss/GnssAntenna';
import type { Degrees } from '../../types/types';
import { Antenna } from '../Antenna';
import type { Decibels } from '../CommTypes';
import { PhasedArrayAntenna, deserializeAntenna } from '../PhasedArrayAntenna';

function thrown(fn: () => unknown): Error & { field?: string; value?: unknown } {
  try {
    fn();
  } catch (e) {
    return e as Error;
  }
  throw new Error('did not throw');
}

const deg = (v: number): Degrees => v as Degrees;
const panel = (over: Record<string, unknown> = {}): PhasedArrayAntenna =>
  new PhasedArrayAntenna({ gain: 30 as Decibels, maxScanAngle: 60, sidelobeFloor: -5 as Decibels, ...over });

describe('PhasedArrayAntenna constructor validation (mutation campaign)', () => {
  it('requires 0 < maxScanAngle < 90 and names the field', () => {
    for (const m of [0, -1, 90, 91, NaN]) {
      const e = thrown(() => panel({ maxScanAngle: m }));

      expect(e.message).toBe('maxScanAngle must be between 0 and 90 degrees (exclusive)');
      expect(e.field).toBe('maxScanAngle');
    }
    expect(() => panel({ maxScanAngle: 0.001 })).not.toThrow();
    expect(() => panel({ maxScanAngle: 89.999 })).not.toThrow();
  });

  it('requires a positive finite exponent and a non-negative finite pointing error', () => {
    for (const x of [0, -1, NaN, Infinity]) {
      const e = thrown(() => panel({ scanLossExponent: x }));

      expect(e.message).toBe('scanLossExponent must be a positive number');
      expect(e.field).toBe('scanLossExponent');
    }
    for (const p of [-0.01, NaN, Infinity]) {
      const e = thrown(() => panel({ pointingError: p }));

      expect(e.message).toBe('pointingError must be zero or positive degrees');
      expect(e.field).toBe('pointingError');
    }
    expect(() => panel({ pointingError: 0 })).not.toThrow();
  });

  it('defaults: normal straight up, 60 degree scan, zero pointing error', () => {
    const p = new PhasedArrayAntenna({ gain: 20 as Decibels });

    expect([p.normalAz, p.normalEl, p.maxScanAngle, p.pointingError]).toEqual([0, 90, 60, 0]);
    expect(p.scanLossExponent).toBeGreaterThan(0);
  });
});

describe('PhasedArrayAntenna.fromAperture (mutation campaign)', () => {
  it('computes broadside gain as eta 4 pi A / lambda^2', () => {
    // 0.5 m x 0.3 m at 11.7 GHz, eta 0.6: lambda = 0.025622 m, G = 0.6 * 4 pi * 0.15 / lambda^2.
    const p = PhasedArrayAntenna.fromAperture({ widthMeters: 0.5, heightMeters: 0.3, frequency: 11.7e9, efficiency: 0.6 });
    const lambda = 299792458 / 11.7e9;

    expect(p.gain).toBeCloseTo(10 * Math.log10((0.6 * 4 * Math.PI * 0.15) / (lambda * lambda)), 9);
    expect(p.gain).toBeCloseTo(32.36, 2);
    expect(p.efficiency).toBe(0.6);
    expect(PhasedArrayAntenna.fromAperture({ widthMeters: 0.5, heightMeters: 0.3, frequency: 11.7e9 }).efficiency).toBe(0.55);
  });

  it('rejects bad aperture, frequency and efficiency with message and field', () => {
    const base = { widthMeters: 0.5, heightMeters: 0.3, frequency: 11.7e9 };

    for (const bad of [{ widthMeters: 0 }, { heightMeters: 0 }, { widthMeters: -1 }, { heightMeters: NaN }]) {
      const e = thrown(() => PhasedArrayAntenna.fromAperture({ ...base, ...bad }));

      expect(e.message).toBe('Aperture width and height must be positive');
      expect(e.field).toBe('widthMeters');
    }
    for (const f of [0, -1, NaN]) {
      const e = thrown(() => PhasedArrayAntenna.fromAperture({ ...base, frequency: f }));

      expect(e.message).toBe('Frequency must be positive');
      expect(e.field).toBe('frequency');
    }
    for (const eff of [0, -0.1, 1.01]) {
      const e = thrown(() => PhasedArrayAntenna.fromAperture({ ...base, efficiency: eff }));

      expect(e.message).toBe('Antenna efficiency must be between 0 and 1');
      expect(e.field).toBe('efficiency');
    }
    expect(() => PhasedArrayAntenna.fromAperture({ ...base, efficiency: 1 })).not.toThrow();
  });
});

describe('PhasedArrayAntenna geometry and scan loss (mutation campaign)', () => {
  it('measures the scan angle between look direction and panel normal exactly', () => {
    const p = panel({ normalAz: deg(90), normalEl: deg(0) }); // normal points east on the horizon

    expect(p.scanAngleTo(deg(90), deg(0))).toBeCloseTo(0, 6);
    expect(p.scanAngleTo(deg(0), deg(0))).toBeCloseTo(90, 9);
    expect(p.scanAngleTo(deg(270), deg(0))).toBeCloseTo(180, 6);
    expect(p.scanAngleTo(deg(90), deg(60))).toBeCloseTo(60, 9);
    expect(p.scanAngleTo(deg(180), deg(0))).toBeCloseTo(90, 9);
    expect(p.scanAngleTo(deg(45), deg(0))).toBeCloseTo(45, 9);
    // Default zenith normal: scan angle is the zenith angle.
    expect(panel().scanAngleTo(deg(123), deg(70))).toBeCloseTo(20, 9);
  });

  it('applies 10 n log10 cos(theta + pointing error) inside the limit and the floor outside', () => {
    const p = panel({ scanLossExponent: 1.5, pointingError: 5 });

    expect(p.getOffAxisLoss(0)).toBeCloseTo(15 * Math.log10(Math.cos((5 * Math.PI) / 180)), 12);
    expect(p.getOffAxisLoss(30)).toBeCloseTo(15 * Math.log10(Math.cos((35 * Math.PI) / 180)), 12);
    expect(p.getOffAxisLoss(-30)).toBeCloseTo(p.getOffAxisLoss(30), 12);
    // Exactly at the limit is still inside; just beyond is the floor (-5 - 30 = -35 dB).
    expect(p.getOffAxisLoss(60)).toBeCloseTo(15 * Math.log10(Math.cos((65 * Math.PI) / 180)), 12);
    expect(p.getOffAxisLoss(60.001)).toBeCloseTo(-35, 12);
    expect(p.getOffAxisLoss(-60.001)).toBeCloseTo(-35, 12);
    expect(p.getGainToward(deg(0), deg(90))).toBeCloseTo(30 + p.getOffAxisLoss(0), 12);
  });

  it('never dips below the sidelobe floor inside the scan limit and goes to the floor when cos <= 0', () => {
    // Peak 0 dBi, floor -5 dBi, limit 89: at 80 degrees 10 log10 cos = -7.6 dB, clamped to -5.
    const weak = new PhasedArrayAntenna({ gain: 0 as Decibels, maxScanAngle: 89, sidelobeFloor: -5 as Decibels });

    expect(weak.getOffAxisLoss(80)).toBeCloseTo(-5, 12);
    expect(weak.getOffAxisLoss(60)).toBeCloseTo(13 * Math.log10(0.5), 12);
    // Pointing error pushes the effective angle to exactly 90 degrees: cos = 0 -> floor.
    const edge = new PhasedArrayAntenna({ gain: 30 as Decibels, maxScanAngle: 60, sidelobeFloor: -5 as Decibels, pointingError: 30 });

    expect(edge.getOffAxisLoss(60)).toBeCloseTo(-35, 12);
    const past = new PhasedArrayAntenna({ gain: 30 as Decibels, maxScanAngle: 60, sidelobeFloor: -5 as Decibels, pointingError: 40 });

    expect(past.getOffAxisLoss(55)).toBeCloseTo(-35, 12);
  });

  it('reports isWithinScan inclusively at the limit', () => {
    const p = panel();

    expect(p.isWithinScan(deg(0), deg(30.001))).toBe(true);
    expect(p.isWithinScan(deg(0), deg(29.9))).toBe(false);
    expect(p.isWithinScan(deg(0), deg(-10))).toBe(false);
    // A limit set to the exact computed scan angle of a direction includes that direction.
    const exact = p.scanAngleTo(deg(0), deg(30));

    expect(panel({ maxScanAngle: exact }).isWithinScan(deg(0), deg(30))).toBe(true);
  });

  it('gives the floor for a target behind the panel', () => {
    expect(panel().getGainToward(deg(0), deg(-45))).toBeCloseTo(-5, 12);
  });
});

describe('PhasedArrayAntenna serialization (mutation campaign)', () => {
  it('round-trips every field through serialize, deserialize and clone', () => {
    const p = new PhasedArrayAntenna({
      gain: 28 as Decibels,
      beamwidth: 12,
      efficiency: 0.6,
      normalAz: deg(135),
      normalEl: deg(40),
      maxScanAngle: 55,
      scanLossExponent: 1.7,
      sidelobeFloor: -8 as Decibels,
      pointingError: 1.5,
    });
    const s = p.serialize();

    expect(s).toEqual({
      gain: 28, beamwidth: 12, efficiency: 0.6, type: 'phased-array', normalAz: 135, normalEl: 40, maxScanAngle: 55, scanLossExponent: 1.7, sidelobeFloor: -8, pointingError: 1.5,
    });
    expect(PhasedArrayAntenna.deserialize(s).serialize()).toEqual(s);
    expect(p.clone().serialize()).toEqual(s);
    expect(p.clone()).not.toBe(p);
  });

  it('formats toString with one decimal for angles and two for pointing error', () => {
    const p = new PhasedArrayAntenna({ gain: 28.04 as Decibels, normalAz: deg(135), normalEl: deg(40), maxScanAngle: 55, scanLossExponent: 1.7, sidelobeFloor: -8 as Decibels, pointingError: 1.5 });

    expect(p.toString()).toBe(
      '[PhasedArrayAntenna]\n  Peak gain: 28.0 dBi\n  Normal: az 135.0°, el 40.0°\n  Max scan: 55.0°, exponent 1.7\n  Sidelobe floor: -8.0 dBi\n  Pointing error: 1.50°',
    );
  });

  it('dispatches deserializeAntenna on the type discriminator', () => {
    const phased = panel();
    const gnss = GnssAntenna.typicalFrpa();
    const plain = new Antenna({ gain: 10 as Decibels, beamwidth: 5 });

    expect(deserializeAntenna(phased.serialize())).toBeInstanceOf(PhasedArrayAntenna);
    expect(deserializeAntenna(gnss.serialize())).toBeInstanceOf(GnssAntenna);
    expect((deserializeAntenna(gnss.serialize()) as GnssAntenna).elevationGainTable).toEqual(gnss.elevationGainTable);
    const odd = { ...plain.serialize(), type: 'other' } as unknown as Parameters<typeof deserializeAntenna>[0];

    expect(deserializeAntenna(odd)).toBeInstanceOf(Antenna);
    expect(deserializeAntenna(odd)).not.toBeInstanceOf(GnssAntenna);
    const back = deserializeAntenna(plain.serialize());

    expect(back).toBeInstanceOf(Antenna);
    expect(back).not.toBeInstanceOf(PhasedArrayAntenna);
    expect(back.serialize()).toEqual(plain.serialize());
  });
});
