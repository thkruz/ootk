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
import { P676_ANNEX2_OXYGEN_TABLE } from '../P676Annex2Data';

describe('P.676-13 Annex 2 oxygen table', () => {
  const t = P676_ANNEX2_OXYGEN_TABLE;

  it('has 700 rows of five values: 1 to 350 GHz every 0.5 GHz plus the 118.75 GHz row', () => {
    expect(t.length).toBe(3500);
    const freqs = Array.from({ length: 700 }, (_, i) => t[i * 5]);

    expect(freqs[0]).toBe(1);
    expect(freqs[freqs.length - 1]).toBe(350);
    for (let i = 1; i < freqs.length; i++) {
      expect(freqs[i]).toBeGreaterThan(freqs[i - 1]);
    }
    expect(freqs.includes(118.75)).toBe(true);
    expect(freqs.filter((f) => f % 0.5 !== 0)).toEqual([118.75]);
  });

  it('holds the first and last rows as distributed with the Recommendation', () => {
    expect(Array.from(t.slice(0, 5))).toEqual([1.0, -2.700258, 2.724587e-2, 5.971574e-4, 5.130385e-4]);
    expect(Array.from(t.slice(5, 10))).toEqual([1.5, -2.462805, 2.715168e-2, -1.203684e-5, -7.200561e-5]);
  });

  it('matches the weighted and signed checksums', () => {
    let s = 0;
    let sg = 0;
    let neg = 0;

    t.forEach((v, k) => {
      const w = (k % 97) + 1;

      s += v * w;
      sg += Math.sign(v) * w;
      if (v < 0) {
        neg++;
      }
    });
    expect(sg).toBe(-212);
    expect(neg).toBe(1750);
    expect(Math.abs(s - 5913146.758567926)).toBeLessThanOrEqual(5913146.758567926 * 1e-12);
  });
});
