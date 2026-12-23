import { describe, expect, it } from 'vitest';
import { doubleKnifeEdge, grazingScreenLossDb } from '../../src/observation/RadioMultiEdge';
import { frequencyHz, l1Hz } from './radioFixtures';

const link = {
  frequencyHz: 3e9, firstLegKm: 1, separationKm: 0.1, lastLegKm: 1, firstHeightKm: 0.03, secondHeightKm: 0.03,
};

describe('Double knife edges', () => {
  // Independent rotated paraxial integrals and P.526-16 §4.3, with km and dB units.
  it.each([
    [0.1, 0.03, 38.298517367, 38.759552544],
    [0.1, 0.06, 49.886798631, 49.932576708],
    [0.5, 0.03, 44.095906251, 44.140716056],
    [0.5, 0.06, 56.074105810, 56.077138157],
    [1, 0.03, 46.282074180, 46.298955073],
    [1, 0.06, 58.290325884, 58.291424584],
    [4, 0.01, 31.036725298, 31.166650478],
    [4, 0.03, 49.274912633, 49.277986678],
    [4, 0.06, 61.299470467, 61.299666233],
  ])('estimates two edges separated by %d km at height %d km', (separationKm, height, wave, expected) => {
    const result = doubleKnifeEdge({ ...link, separationKm, firstHeightKm: height, secondHeightKm: height });

    expect(result.method).toBe('itu-double-edge');
    expect(result.lossDb).toBeCloseTo(expected, 8);
    expect(Math.abs(result.lossDb! - wave)).toBeLessThan(0.462);
  });

  it('reverses local losses when the link is reversed', () => {
    const a = doubleKnifeEdge({ ...link, frequencyHz, separationKm: 2, lastLegKm: 1.5, secondHeightKm: 0.035 });
    const b = doubleKnifeEdge({ ...link, frequencyHz, separationKm: 2, firstLegKm: 1.5, firstHeightKm: 0.035 });

    expect(a.method).toBe('itu-double-edge');
    expect(a.firstLossDb).toBeCloseTo(b.secondLossDb, 12);
    expect(a.secondLossDb).toBeCloseTo(b.firstLossDb, 12);
    expect(a.lossDb).toBeCloseTo(b.lossDb!, 12);
  });

  it('reports the local losses but withholds an unsupported correction', () => {
    for (const opts of [{ frequencyHz: l1Hz }, { firstHeightKm: 0 }, { secondHeightKm: -0.02 }]) {
      expect(doubleKnifeEdge({ ...link, ...opts })).toMatchObject({
        method: 'outside-range', lossDb: null, correctionDb: null,
      });
    }
  });

  it('uses exact grazing results for two screens and equal-spacing chains', () => {
    const grazing = { ...link, firstHeightKm: 0, secondHeightKm: 0 };
    const result = doubleKnifeEdge(grazing);

    expect(result.method).toBe('grazing');
    expect(result.lossDb).toBeCloseTo(7.298146405754, 10);
    expect(doubleKnifeEdge({ ...grazing, separationKm: 1 }).lossDb).toBeCloseTo(grazingScreenLossDb(2), 12);
    expect(grazingScreenLossDb(5)).toBeCloseTo(15.56302500767, 10);
  });

  it('rejects invalid geometries and screen counts', () => {
    for (const opts of [{ firstHeightKm: NaN }, { separationKm: 0 }, { lastLegKm: -1 }, { frequencyHz: Infinity }]) {
      expect(() => doubleKnifeEdge({ ...link, ...opts })).toThrow();
    }
    for (const count of [0, 2.5, Infinity]) {
      expect(() => grazingScreenLossDb(count)).toThrow();
    }
  });
});
