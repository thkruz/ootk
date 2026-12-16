/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 *
 * Orbital Object ToolKit is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * Orbital Object ToolKit is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * Orbital Object ToolKit. If not, see <http://www.gnu.org/licenses/>.
 */


import { describe, expect, it } from 'vitest';
import { egm96 } from '../egm96';
import { hpAtmosphere } from '../hpAtmosphere';
import { iau1980 } from '../iau1980';

/**
 * Checksums over the numeric tables. The weighted sum uses weight (k mod 97) + 1 at flat position k, and the sign
 * sum uses sign(v) x the same weight, so a flipped sign, a moved row or a changed digit changes the result. The pinned
 * values were taken from the tables as checked in; the spot values and invariants below come from the published sources.
 */
const pin = (flat: number[]): { s: number; sg: number; neg: number } => {
  let s = 0;
  let sg = 0;
  let neg = 0;

  flat.forEach((v, k) => {
    const w = (k % 97) + 1;

    s += v * w;
    sg += Math.sign(v) * w;
    if (v < 0) {
      neg++;
    }
  });

  return { s, sg, neg };
};
const relClose = (actual: number, expected: number, rel = 1e-12): void => {
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * rel);
};

describe('EGM-96 coefficient table', () => {
  it('has the degree 2 to 36 triangle, 700 rows of four values', () => {
    expect(egm96.length).toBe(700);
    expect(egm96.every((r) => r.length === 4)).toBe(true);
    let i = 0;

    for (let l = 2; l <= 36; l++) {
      for (let m = 0; m <= l; m++) {
        expect([egm96[i][0], egm96[i][1]]).toEqual([l, m]);
        if (m === 0) {
          expect(egm96[i][3]).toBe(0);
        }
        i++;
      }
    }
  });

  it('holds the published low-degree normalized coefficients', () => {
    expect(egm96[0]).toEqual([2, 0, -0.000484165371736, 0]);
    expect(egm96[2]).toEqual([2, 2, 0.00000243914352398, -0.00000140016683654]);
    expect(egm96[3]).toEqual([3, 0, 9.57254173792e-7, 0]);
    expect(egm96[egm96.length - 1]).toEqual([36, 36, 4.6014646572e-9, -5.94245336314e-9]);
  });

  it('matches the checksum', () => {
    const p = pin(egm96.flat());

    expect(p.sg).toBe(67404);
    expect(p.neg).toBe(667);
    relClose(p.s, 1232006.9984803998);
  });
});

describe('IAU 1980 nutation table', () => {
  it('has 106 rows of nine values with integer multipliers', () => {
    expect(iau1980.length).toBe(106);
    expect(iau1980.every((r) => r.length === 9)).toBe(true);
    expect(iau1980.every((r) => r.slice(0, 5).every(Number.isInteger))).toBe(true);
  });

  it('holds the published leading terms (Seidelmann 1982, units of 0.0001 arcsec)', () => {
    expect(iau1980[0]).toEqual([0, 0, 0, 0, 1, -171996, -174.2, 92025, 8.9]);
    expect(iau1980[1]).toEqual([0, 0, 0, 0, 2, 2062, 0.2, -895, 0.5]);
    expect(iau1980[iau1980.length - 1]).toEqual([0, 1, 0, 1, 0, 1, 0, 0, 0]);
  });

  it('matches the checksum', () => {
    const p = pin(iau1980.flat());

    expect(p.sg).toBe(7022);
    expect(p.neg).toBe(173);
    relClose(p.s, -803892.0999999997);
  });
});

describe('Harris-Priester atmosphere table', () => {
  it('has 50 rows of altitude, minimum and maximum density, from 100 to 1000 km', () => {
    expect(hpAtmosphere.length).toBe(50);
    expect(hpAtmosphere.every((r) => r.length === 3)).toBe(true);
    expect(hpAtmosphere[0]).toEqual([100, 4.974e-7, 4.974e-7]);
    expect(hpAtmosphere[hpAtmosphere.length - 1]).toEqual([1000, 1.15e-15, 1.81e-14]);
  });

  it('has increasing altitude, decreasing density and a maximum density at or above the minimum', () => {
    for (let i = 0; i < hpAtmosphere.length; i++) {
      const [, lo, hi] = hpAtmosphere[i];

      expect(hi).toBeGreaterThanOrEqual(lo);
      if (i > 0) {
        expect(hpAtmosphere[i][0]).toBeGreaterThan(hpAtmosphere[i - 1][0]);
        expect(lo).toBeLessThan(hpAtmosphere[i - 1][1]);
        expect(hi).toBeLessThan(hpAtmosphere[i - 1][2]);
      }
    }
  });

  it('matches the checksum', () => {
    const p = pin(hpAtmosphere.flat());

    expect(p.sg).toBe(6184);
    expect(p.neg).toBe(0);
    relClose(p.s, 981930.0000032851);
  });
});
