import { DataHandler } from '../../DataHandler';
import { egm96 } from '../egm96';
import { Egm96Data, egm96Data } from '../Egm96Data';
import { hpAtmosphere } from '../hpAtmosphere';
import { HpAtmosphereData, hpAtmosphereData } from '../HpAtmosphereData';
import { iau1980 } from '../iau1980';
import { Iau1980Data, iau1980Data } from '../Iau1980Data';
import { leapSecondData } from '../LeapSecondData';

const SEC = 1 / 86400;

describe('leapSecondData.getLeapSeconds (UTC scale)', () => {
  it('returns the first/last offset at and beyond the table ends', () => {
    expect(leapSecondData.getLeapSeconds(2441317.5)).toBe(10);
    expect(leapSecondData.getLeapSeconds(2440000)).toBe(10);
    expect(leapSecondData.getLeapSeconds(2457754.5)).toBe(37);
    expect(leapSecondData.getLeapSeconds(2460000)).toBe(37);
  });

  it('steps exactly at each published boundary (1972-07-01, 1999-01-01, 2006-01-01, 2017-01-01)', () => {
    const cases: [number, number][] = [[2441499.5, 11], [2451179.5, 32], [2453736.5, 33], [2457754.5, 37], [2457204.5, 36], [2456109.5, 35]];

    for (const [jd, off] of cases) {
      expect(leapSecondData.getLeapSeconds(jd)).toBe(off);
      expect(leapSecondData.getLeapSeconds(jd - 0.001)).toBe(off - 1);
      expect(leapSecondData.getLeapSeconds(jd + 0.001)).toBe(off);
    }
    expect(leapSecondData.getLeapSeconds(2452000)).toBe(32);
    expect(leapSecondData.getLeapSeconds(2455000)).toBe(34);
  });

  it('is monotonic non-decreasing over 1972-2030', () => {
    let prev = 0;

    for (let jd = 2441000; jd < 2462000; jd += 17.3) {
      const v = leapSecondData.getLeapSeconds(jd);

      expect(v).toBeGreaterThanOrEqual(prev);
      prev = v;
    }
  });
});

describe('leapSecondData.getLeapSecondsFromTai (TAI scale)', () => {
  it('shifts the boundary by the new offset', () => {
    // 2017-01-01 step: TAI-UTC = 37 starts at TAI 00:00:37
    expect(leapSecondData.getLeapSecondsFromTai(2457754.5 + 37 * SEC + 0.2 * SEC)).toBe(37);
    expect(leapSecondData.getLeapSecondsFromTai(2457754.5 + 37 * SEC - 0.2 * SEC)).toBe(36);
    expect(leapSecondData.getLeapSecondsFromTai(2457754.5 + 36.5 * SEC)).toBe(36);
    // 1999-01-01 step to 32
    expect(leapSecondData.getLeapSecondsFromTai(2451179.5 + 32 * SEC + 0.2 * SEC)).toBe(32);
    expect(leapSecondData.getLeapSecondsFromTai(2451179.5 + 32 * SEC - 0.2 * SEC)).toBe(31);
    // 1972-07-01 step to 11
    expect(leapSecondData.getLeapSecondsFromTai(2441499.5 + 11 * SEC + 0.2 * SEC)).toBe(11);
    expect(leapSecondData.getLeapSecondsFromTai(2441499.5 + 11 * SEC - 0.2 * SEC)).toBe(10);
  });

  it('returns first offset before the table and last offset after it', () => {
    expect(leapSecondData.getLeapSecondsFromTai(2400000)).toBe(10);
    expect(leapSecondData.getLeapSecondsFromTai(2441317.5 + 9 * SEC)).toBe(10);
    expect(leapSecondData.getLeapSecondsFromTai(2470000)).toBe(37);
  });
});

describe('hpAtmosphereData', () => {
  const t = HpAtmosphereData.fromVals([[100, 5, 6], [120, 3, 4], [130, 2, 3], [140, 1, 2]]);

  it('brackets heights, inclusive of the table ends, and returns null outside', () => {
    expect(t.getAtmosphere(99.9)).toBeNull();
    expect(t.getAtmosphere(140.1)).toBeNull();
    const a = t.getAtmosphere(100);

    expect([a?.height, a?.hp0, a?.hp1]).toStrictEqual([100, [100, 5, 6], [120, 3, 4]]);
    expect(t.getAtmosphere(120)?.hp0).toStrictEqual([100, 5, 6]);
    expect(t.getAtmosphere(120.1)?.hp0).toStrictEqual([120, 3, 4]);
    expect(t.getAtmosphere(120.1)?.hp1).toStrictEqual([130, 2, 3]);
    expect(t.getAtmosphere(130)?.hp0).toStrictEqual([120, 3, 4]);
    expect(t.getAtmosphere(139)?.hp0).toStrictEqual([130, 2, 3]);
    expect(t.getAtmosphere(139)?.hp1).toStrictEqual([140, 1, 2]);
    const e = t.getAtmosphere(140);

    expect([e?.hp0, e?.hp1]).toStrictEqual([[130, 2, 3], [140, 1, 2]]);
  });

  it('works with a two-row table and rejects an empty table', () => {
    const two = HpAtmosphereData.fromVals([[10, 1, 1], [20, 2, 2]]);

    expect(two.getAtmosphere(15)?.hp0).toStrictEqual([10, 1, 1]);
    expect(two.getAtmosphere(15)?.hp1).toStrictEqual([20, 2, 2]);
    expect(two.getAtmosphere(20)?.hp1).toStrictEqual([20, 2, 2]);
    expect(() => HpAtmosphereData.fromVals([])).toThrow('Table must have at least one valid entry.');
    expect(() => new HpAtmosphereData([])).toThrow('Table must have at least one valid entry.');
  });

  it('the shipped table spans its first and last rows and brackets every interior height', () => {
    const first = hpAtmosphere[0][0];
    const last = hpAtmosphere[hpAtmosphere.length - 1][0];

    expect(hpAtmosphereData.getAtmosphere(first - 0.01)).toBeNull();
    expect(hpAtmosphereData.getAtmosphere(last + 0.01)).toBeNull();
    for (let i = 0; i < hpAtmosphere.length - 1; i++) {
      const mid = (hpAtmosphere[i][0] + hpAtmosphere[i + 1][0]) / 2;
      const r = hpAtmosphereData.getAtmosphere(mid);

      expect(r?.hp0).toStrictEqual(hpAtmosphere[i]);
      expect(r?.hp1).toStrictEqual(hpAtmosphere[i + 1]);
    }
  });
});

describe('Egm96Data', () => {
  it('normalizes coefficients with the (2-delta_m0)(2l+1)(l-m)!/(l+m)! factor', () => {
    const d = Egm96Data.fromVals([[2, 0, 1, 2], [2, 2, 3, 4]]);

    expect(d.getCoeffs(2, 0)[2]).toBeCloseTo(1 / Math.sqrt(2 / 10), 12);
    expect(d.getCoeffs(2, 0)[3]).toBeCloseTo(2 / Math.sqrt(2 / 10), 12);
    // l=2,m=2 sits at index 2 in the table, but only two entries here: use constructor-built
    expect(d.getCoeffs(2, 0)[0]).toBe(2);
  });

  it('every shipped entry is found at its (l,m) index with the normalization applied', () => {
    expect(egm96.length).toBeGreaterThan(100);
    for (const [l, m, clm, slm] of egm96) {
      const k = m === 0 ? 1 : 2;
      let ratio = 1;

      for (let i = l - m + 1; i <= l + m; i++) {
        ratio *= i;
      }
      const nFac = Math.sqrt(ratio / (k * (2 * l + 1)));
      const e = egm96Data.getCoeffs(l, m);

      expect(e[0]).toBe(l);
      expect(e[1]).toBe(m);
      expect(e[2]).toBeCloseTo(clm / nFac, 12);
      expect(e[3]).toBeCloseTo(slm / nFac, 12);
    }
  });
});

describe('Iau1980Data and DataHandler', () => {
  it('exposes rows and count', () => {
    expect(iau1980Data.count).toBe(iau1980.length);
    expect(iau1980Data.count).toBe(106);
    expect(iau1980Data.getCoeffs(0)).toStrictEqual(iau1980[0]);
    expect(iau1980Data.getCoeffs(105)).toStrictEqual(iau1980[105]);
    const src = [[1, 2, 3, 4, 5, 6, 7, 8, 9]] as Parameters<typeof Iau1980Data.fromCoeffs>[0];
    const d = Iau1980Data.fromCoeffs(src);

    expect(d.getCoeffs(0)).toStrictEqual([1, 2, 3, 4, 5, 6, 7, 8, 9]);
    expect(d.getCoeffs(0)).not.toBe(src[0]);
    expect(d.count).toBe(1);
  });

  it('DataHandler is a singleton delegating to each table', () => {
    const h = DataHandler.getInstance();

    expect(DataHandler.getInstance()).toBe(h);
    expect(h.getEgm96Coeffs(3, 1)).toBe(egm96Data.getCoeffs(3, 1));
    expect(h.getIau1980Coeffs(7)).toBe(iau1980Data.getCoeffs(7));
    expect(h.getIau1980Count()).toBe(106);
    expect(h.getLeapSeconds(2457754.5)).toBe(37);
    expect(h.getLeapSeconds(2457754.4)).toBe(36);
    expect(h.getLeapSecondsFromTai(2457754.5 + 37 * SEC + 0.2 * SEC)).toBe(37);
    expect(h.getLeapSecondsFromTai(2457754.5 + 37 * SEC - 0.2 * SEC)).toBe(36);
    expect(h.getHpAtmosphere(hpAtmosphere[0][0] - 1)).toBeNull();
    expect(h.getHpAtmosphere(hpAtmosphere[0][0])?.hp0).toStrictEqual(hpAtmosphere[0]);
  });
});
