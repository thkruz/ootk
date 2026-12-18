import { EpochUTC, EquinoctialElements, Kilometers, Radians } from '../../main';

const epoch = EpochUTC.fromDateTime(new Date('2024-01-14T14:39:39.914Z'));

describe('EquinoctialElements gravitational parameter (mutation)', () => {
  const base = { epoch, a: 7000 as Kilometers, h: 0, k: 0, p: 0, q: 0, lambda: 0 as Radians };

  it('uses the supplied mu, not the Earth default', () => {
    const moon = new EquinoctialElements({ ...base, mu: 4902.8 });

    expect(moon.mu).toBe(4902.8);
    expect(moon.meanMotion).toBeCloseTo(Math.sqrt(4902.8 / 7000 ** 3), 15);
    // Period = 2 pi sqrt(a^3 / mu) = 2 pi sqrt(3.43e11 / 4902.8) s
    expect(moon.period).toBeCloseTo(2 * Math.PI * Math.sqrt(7000 ** 3 / 4902.8) / 60, 9);
  });

  it('defaults to the Earth gravitational parameter 398600.4415 km^3/s^2', () => {
    expect(new EquinoctialElements(base).mu).toBe(398600.4415);
  });

  it('carries mu into the classical elements', () => {
    const c = new EquinoctialElements({ ...base, mu: 4902.8 }).toClassicalElements();

    expect(c.mu).toBe(4902.8);
  });
});
