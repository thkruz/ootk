import { HpAtmosphereResult } from '../HpAtmosphereResult';
import { LeapSecond } from '../LeapSecond';

describe('LeapSecond', () => {
  it('stores the Julian date and the offset separately', () => {
    const l = new LeapSecond(2457754.5, 37);

    expect(l.jd).toBe(2457754.5);
    expect(l.offset).toBe(37);
    const m = new LeapSecond(2441317.5, 10);

    expect([m.jd, m.offset]).toEqual([2441317.5, 10]);
  });
});

describe('HpAtmosphereResult', () => {
  it('stores the height and keeps the lower and upper brackets in order', () => {
    const lo = { height: 500, minDensity: 1e-12, maxDensity: 4e-12 } as never;
    const hi = { height: 520, minDensity: 8e-13, maxDensity: 3e-12 } as never;
    const r = new HpAtmosphereResult(512.5, lo, hi);

    expect(r.height).toBe(512.5);
    expect(r.hp0).toBe(lo);
    expect(r.hp1).toBe(hi);
    expect(r.hp0).not.toBe(r.hp1);
  });
});
