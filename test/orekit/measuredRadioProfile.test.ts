import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../src/errors';
import { createMeasuredRadioProfile, measuredIndex } from '../../src/observation/MeasuredRadioProfile';

const sea = { heightKm: 0, pressurePa: 101325, temperatureK: 288.15, waterVaporPressurePa: 1000 };
const mid = { heightKm: 1, pressurePa: 90000, temperatureK: 281, waterVaporPressurePa: 500 };
const top = { heightKm: 5, pressurePa: 54000, temperatureK: 260, waterVaporPressurePa: 0 };

describe('Measured radio profiles', () => {
  const profile = createMeasuredRadioProfile([sea, mid, top]);

  it('matches the independent dry and wet P.453 terms with pressures in Pa', () => {
    expect(measuredIndex(0, profile)).toBeCloseTo(1.0003178422876267, 14);
    expect(measuredIndex(1, profile)).toBeCloseTo(1.0002721871810134, 14);
    expect(measuredIndex(5, profile)).toBeCloseTo(1.0001611692307693, 14);
  });

  it('interpolates index on the measured height grid and decays continuously to vacuum', () => {
    const [a, b, c] = profile.indices;

    expect(measuredIndex(0.5, profile)).toBeCloseTo((a + b) / 2, 14);
    expect(measuredIndex(2, profile)).toBeCloseTo((3 * b + c) / 4, 14);
    expect(measuredIndex(5 + 1 / 0.1361, profile)).toBeCloseTo(1 + (c - 1) / Math.E, 14);
    expect(measuredIndex(500, profile)).toBe(1);
  });

  it('snapshots the column and preserves nonmonotonic refractivity', () => {
    const inversion = { ...mid, waterVaporPressurePa: 2000 };
    const column = createMeasuredRadioProfile([sea, inversion, top]);

    inversion.heightKm = 2;
    expect(column.heightsKm).toEqual([0, 1, 5]);
    expect(column.indices[1]).toBeGreaterThan(column.indices[0]);
    expect([column, column.indices, column.heightsKm].every(Object.isFrozen)).toBe(true);
  });

  it('rejects incomplete columns, ambiguous heights and invalid query heights', () => {
    for (const rows of [[], [sea], [mid, top], [sea, sea], [sea, top, mid]]) {
      expect(() => createMeasuredRadioProfile(rows)).toThrow(ValidationError);
    }
    for (const h of [-1, NaN, Infinity]) {
      expect(() => measuredIndex(h, profile)).toThrow(ValidationError);
    }
  });

  it('rejects unit errors, nonfinite and impossible values', () => {
    const invalid = [
      { pressurePa: 1013.25 }, { pressurePa: Infinity }, { temperatureK: 15 }, { temperatureK: NaN },
      { waterVaporPressurePa: sea.pressurePa }, { waterVaporPressurePa: -1 }, { waterVaporPressurePa: NaN },
    ];

    for (const patch of invalid) {
      expect(() => createMeasuredRadioProfile([{ ...sea, ...patch }, mid])).toThrow(ValidationError);
    }
    expect(() => createMeasuredRadioProfile([sea, { ...top, heightKm: 5000 }])).toThrow(ValidationError);
    expect(() => createMeasuredRadioProfile([sea, { ...top, heightKm: NaN }])).toThrow(ValidationError);
  });
});
