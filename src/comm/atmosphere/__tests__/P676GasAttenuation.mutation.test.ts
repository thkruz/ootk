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
import { ValidationError } from '../../../errors';
import { Degrees, Kilometers } from '../../../types/types';
import { Hertz } from '../../CommTypes';
import { P676_ANNEX2_OXYGEN_TABLE } from '../P676Annex2Data';
import { P676_OXYGEN_LINES, P676_WATER_VAPOR_LINES } from '../P676Lines';
import { referenceAtmosphere } from '../P835ReferenceAtmosphere';
import { gasInstantaneousAttenuation, gasSlantAttenuation, gasSpecificAttenuation } from '../P676GasAttenuation';

const hz = (ghz: number): Hertz => (ghz * 1e9) as Hertz;

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('P.676-13 validation messages and field names', () => {
  it('reports the frequency range with the upper bound of the method', () => {
    const e1 = thrown(() => gasSpecificAttenuation(hz(1001), 1000, 10, 288));

    expect(e1.message).toBe('ITU-R P.676-13 gaseous attenuation is valid from 1 to 1000 GHz here');
    expect(e1.field).toBe('frequency');
    expect(e1.value).toBe(1001e9);
    const e2 = thrown(() => gasInstantaneousAttenuation({ frequency: hz(351), elevation: 30 as Degrees, pressure: 1013, temperature: 288, waterVapourDensity: 7 }));

    expect(e2.message).toBe('ITU-R P.676-13 gaseous attenuation is valid from 1 to 350 GHz here');
  });

  it('accepts exactly 1 GHz and exactly the upper limit', () => {
    expect(gasSpecificAttenuation(hz(1), 1013.25, 7.5, 288.15).total).toBeGreaterThan(0);
    expect(gasSpecificAttenuation(hz(1000), 1013.25, 7.5, 288.15).total).toBeGreaterThan(0);
    expect(gasInstantaneousAttenuation({ frequency: hz(350), elevation: 30 as Degrees, pressure: 1013, temperature: 288, waterVapourDensity: 7 })).toBeGreaterThan(0);
    expect(() => gasSpecificAttenuation(hz(0.999), 1013.25, 7.5, 288.15)).toThrow(ValidationError);
  });

  it('names the failing specific attenuation arguments', () => {
    const p = thrown(() => gasSpecificAttenuation(hz(20), 0, 10, 288));

    expect(p.message).toBe('Dry pressure must be a positive number of hPa');
    expect(p.field).toBe('dryPressure');
    expect(p.value).toBe(0);
    const e = thrown(() => gasSpecificAttenuation(hz(20), 1000, -1, 288));

    expect(e.message).toBe('Vapour pressure must be zero or more hPa');
    expect(e.field).toBe('vapourPressure');
    expect(e.value).toBe(-1);
    const t = thrown(() => gasSpecificAttenuation(hz(20), 1000, 1, 0));

    expect(t.message).toBe('Temperature must be a positive number of kelvin');
    expect(t.field).toBe('temperature');
    expect(t.value).toBe(0);
  });

  it('accepts zero vapour pressure', () => {
    expect(gasSpecificAttenuation(hz(20), 1000, 0, 288).waterVapour).toBe(0);
  });
});

describe('P.676-13 slant path validation', () => {
  it('names the failing slant arguments', () => {
    const el = thrown(() => gasSlantAttenuation(hz(20), 91 as Degrees));

    expect(el.message).toBe('Elevation must be between 0 and 90 degrees');
    expect(el.field).toBe('elevation');
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const st = thrown(() => gasSlantAttenuation(hz(20), 30 as Degrees, { stationAltitude: 100 }));

    expect(st.message).toBe('Station altitude must be at least 0 and below 100 km');
    expect(st.field).toBe('stationAltitude');
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const top = thrown(() => gasSlantAttenuation(hz(20), 30 as Degrees, { stationAltitude: 5, topAltitude: 5 }));

    expect(top.message).toBe('Top altitude must be above the station and at most 100 km');
    expect(top.field).toBe('topAltitude');
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(() => gasSlantAttenuation(hz(20), 30 as Degrees, { topAltitude: 100.5 })).toThrow(ValidationError);
    expect(() => gasSlantAttenuation(hz(20), -1 as Degrees)).toThrow(ValidationError);
  });

  it('accepts a zenith path and a path ending exactly at 100 km', () => {
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(gasSlantAttenuation(hz(20), 90 as Degrees, { topAltitude: 100 })).toBeGreaterThan(0);
  });
});

describe('P.676-13 Annex 2 validation', () => {
  const base = { frequency: hz(20), elevation: 30 as Degrees, pressure: 1013, temperature: 288, waterVapourDensity: 7 };

  it('names the failing arguments', () => {
    const el = thrown(() => gasInstantaneousAttenuation({ ...base, elevation: 4.9 as Degrees }));

    expect(el.message).toBe('The Annex 2 method is valid for elevations of 5 to 90 degrees');
    expect(el.field).toBe('elevation');
    expect(el.value).toBe(4.9);
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, elevation: 90.5 as Degrees })).field).toBe('elevation');
    const rho = thrown(() => gasInstantaneousAttenuation({ ...base, waterVapourDensity: -0.1 }));

    expect(rho.field).toBe('waterVapourDensity');
    expect(rho.value).toBe(-0.1);
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, temperature: -5 })).field).toBe('temperature');
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, pressure: -5 })).value).toBe(-5);
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, pressure: 0 })).field).toBe('pressure');
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, pressure: 0 })).message).toBe('Pressure must be a positive number of hPa');
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, temperature: 0 })).message).toBe('Temperature must be a positive number of kelvin');
    expect(thrown(() => gasInstantaneousAttenuation({ ...base, waterVapourDensity: -0.1 })).message).toBe(
      'Water vapour density must be zero or more g/m^3',
    );
    // e = rho T / 216.7 = 5 * 216.7 / 216.7 = 5 >= P = 5
    const e = thrown(() => gasInstantaneousAttenuation({ ...base, pressure: 5, temperature: 216.7, waterVapourDensity: 5 }));

    expect(e.message).toBe('Water vapour pressure rho T / 216.7 must be below the total pressure');
    expect(e.field).toBe('waterVapourDensity');
  });

  it('accepts 5 degrees, 90 degrees and zero vapour density', () => {
    expect(gasInstantaneousAttenuation({ ...base, elevation: 5 as Degrees })).toBeGreaterThan(0);
    expect(gasInstantaneousAttenuation({ ...base, elevation: 90 as Degrees, waterVapourDensity: 0 })).toBeGreaterThan(0);
  });
});

/**
 * Second transcription of P.676-13 Annex 1 equations 3 to 9 (written separately from the implementation), used as an
 * oracle at temperatures far from 300 K. All a4 values of Table 1 (oxygen) are 0, so the a4 exponent term is data-equivalent.
 */
const oracleGamma = (fGHz: number, p: number, e: number, T: number): { o: number; w: number } => {
  const th = 300 / T;
  let no = 0;
  let nw = 0;

  for (const [fi, a1, a2, a3, a4, a5, a6] of P676_OXYGEN_LINES) {
    const S = a1 * 1e-7 * p * th ** 3 * Math.exp(a2 * (1 - th));
    let df = a3 * 1e-4 * (p * th ** (0.8 - a4) + 1.1 * e * th);

    df = Math.sqrt(df * df + 2.25e-6);
    const d = (a5 + a6 * th) * 1e-4 * (p + e) * th ** 0.8;
    const F = (fGHz / fi) * ((df - d * (fi - fGHz)) / ((fi - fGHz) ** 2 + df * df) + (df - d * (fi + fGHz)) / ((fi + fGHz) ** 2 + df * df));

    no += S * F;
  }
  const dd = 5.6e-4 * (p + e) * th ** 0.8;

  no += fGHz * p * th * th * (6.14e-5 / (dd * (1 + (fGHz / dd) ** 2)) + (1.4e-12 * p * th ** 1.5) / (1 + 1.9e-5 * fGHz ** 1.5));
  for (const [fi, b1, b2, b3, b4, b5, b6] of P676_WATER_VAPOR_LINES) {
    const S = b1 * 0.1 * e * th ** 3.5 * Math.exp(b2 * (1 - th));
    let df = b3 * 1e-4 * (p * th ** b4 + b5 * e * th ** b6);

    df = 0.535 * df + Math.sqrt(0.217 * df * df + (2.1316e-12 * fi * fi) / th);
    const F = (fGHz / fi) * (df / ((fi - fGHz) ** 2 + df * df) + df / ((fi + fGHz) ** 2 + df * df));

    nw += S * F;
  }

  return { o: 0.182 * fGHz * no, w: 0.182 * fGHz * nw };
};

describe('P.676-13 Annex 1 against a separate transcription of the equations', () => {
  const cases: [number, number, number, number][] = [
    [118.75, 500, 3, 220],
    [118.75, 1013.25, 10, 250],
    [60, 300, 0.5, 200],
    [22.235, 900, 15, 310],
    [183.31, 700, 12, 260],
    [557, 400, 8, 240],
    [1780 / 2, 1000, 20, 230],
    [1000, 1000, 5, 330],
  ];

  for (const [f, p, e, T] of cases) {
    it(`matches at ${f} GHz, p=${p}, e=${e}, T=${T}`, () => {
      const g = gasSpecificAttenuation(hz(f), p, e, T);
      const o = oracleGamma(f, p, e, T);

      expect(Math.abs(g.oxygen - o.o)).toBeLessThanOrEqual(Math.abs(o.o) * 1e-12);
      expect(Math.abs(g.waterVapour - o.w)).toBeLessThanOrEqual(Math.abs(o.w) * 1e-12);
      expect(g.total).toBe(g.oxygen + g.waterVapour);
    });
  }
});

describe('P.676-13 slant table layers agree with the specific attenuation at the layer mid height', () => {
  it('a thin zenith layer at 118.75 GHz equals gamma x thickness (cold layer)', () => {
    const h1 = 9.8;
    const h2 = 10.0;
    const mid = referenceAtmosphere(((h1 + h2) / 2) as Kilometers);
    const gamma = oracleGamma(118.75, mid.dryPressure, mid.vapourPressure, mid.temperature);
    const expected = (gamma.o + gamma.w) * (h2 - h1);
    const actual = gasSlantAttenuation(hz(118.75), 90 as Degrees, { stationAltitude: h1 as Kilometers, topAltitude: h2 as Kilometers });

    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(expected * 0.02);
  });

  it('a thin zenith layer at 183 GHz equals gamma x thickness (water lines)', () => {
    const h1 = 1.0;
    const h2 = 1.3;
    const mid = referenceAtmosphere(((h1 + h2) / 2) as Kilometers);
    const gamma = oracleGamma(183.31, mid.dryPressure, mid.vapourPressure, mid.temperature);
    const expected = (gamma.o + gamma.w) * (h2 - h1);
    const actual = gasSlantAttenuation(hz(183.31), 90 as Degrees, { stationAltitude: h1 as Kilometers, topAltitude: h2 as Kilometers });

    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(expected * 0.02);
  });

  it('gives the same result when the same layer table is rebuilt after many other tables were used', () => {
    const first = gasSlantAttenuation(hz(30), 40 as Degrees, { stationAltitude: 0.5 as Kilometers });

    for (let i = 1; i <= 9; i++) {
      gasSlantAttenuation(hz(30), 40 as Degrees, { stationAltitude: (0.5 + i * 0.7) as Kilometers });
    }
    expect(gasSlantAttenuation(hz(30), 40 as Degrees, { stationAltitude: 0.5 as Kilometers })).toBe(first);
    expect(gasSlantAttenuation(hz(30), 40 as Degrees, { stationAltitude: 0.5 as Kilometers })).toBe(first);
  });
});

describe('P.676-13 Annex 2 equivalent oxygen height is the linear interpolation of the data table', () => {
  const rows = (): { f: number; c: number[] }[] => {
    const out: { f: number; c: number[] }[] = [];

    for (let i = 0; i < P676_ANNEX2_OXYGEN_TABLE.length; i += 5) {
      out.push({ f: P676_ANNEX2_OXYGEN_TABLE[i], c: P676_ANNEX2_OXYGEN_TABLE.slice(i + 1, i + 5) });
    }

    return out;
  };

  const check = (fGHz: number): void => {
    const P = 1013;
    const T = 288;
    const rho = 7.5;
    const e = (rho * T) / 216.7;
    const table = rows();
    let lo = 0;

    for (let i = 0; i < table.length; i++) {
      if (table[i].f <= fGHz) {
        lo = i;
      }
    }
    const hi = Math.min(lo + 1, table.length - 1);
    const w = hi > lo ? (fGHz - table[lo].f) / (table[hi].f - table[lo].f) : 0;
    const c = table[lo].c.map((v, n) => v + w * (table[hi].c[n] - v));
    const ho = c[0] + c[1] * T + c[2] * P + c[3] * rho;
    let hw = 5.6585e-5 * fGHz + 1.8348;

    for (const [fi, ai, bi] of [[22.23508, 2.6846, 2.7649], [183.310087, 5.8905, 4.9219], [325.152888, 2.981, 3.0748]]) {
      hw += ai / ((fGHz - fi) ** 2 + bi);
    }
    const g = oracleGamma(fGHz, P - e, e, T);
    const expected = (g.o * ho + g.w * hw) / Math.sin((30 * Math.PI) / 180);
    const actual = gasInstantaneousAttenuation({ frequency: hz(fGHz), elevation: 30 as Degrees, pressure: P, temperature: T, waterVapourDensity: rho });

    expect(Math.abs(actual - expected)).toBeLessThanOrEqual(Math.abs(expected) * 1e-9);
  };

  for (const f of [1, 1.2, 10.25, 20, 59.9, 118.5, 118.75, 118.8, 119.1, 300.3, 349.9, 350]) {
    it(`matches at ${f} GHz`, () => check(f));
  }

  it('scales with 1 / sin(elevation)', () => {
    const base = { frequency: hz(20), pressure: 1013, temperature: 288, waterVapourDensity: 7.5 };
    const a5 = gasInstantaneousAttenuation({ ...base, elevation: 5 as Degrees });
    const a90 = gasInstantaneousAttenuation({ ...base, elevation: 90 as Degrees });

    expect(a5 / a90).toBeCloseTo(1 / Math.sin((5 * Math.PI) / 180), 9);
  });
});
