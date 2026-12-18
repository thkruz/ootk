import { Sgp4 } from '../sgp4';
import { Sgp4ErrorCode } from '../sgp4-error';

// High-drag LEO TLE (python-sgp4 reference set, 'high drag 16.3 bstar 0.05'): perigee below 220 km, so the
// simple (isimp) drag model applies and tempa = 1 - cc1 * t exactly.
const L1 = '1 90002U 98067A   24001.50000000  .00100000  00000-0  50000-1 0  9990';

describe('Sgp4.propagate decay guard', () => {
  const makeTle = (): [string, string] => {
    const base = '2 90002  28.5000  40.0000 0005000  90.0000 270.0000 16.30000000    1';
    // eslint-disable-next-line no-nested-ternary
    const sum = [...base.slice(0, 68)].reduce((acc, ch) => acc + ((/\d/u).test(ch) ? Number(ch) : ch === '-' ? 1 : 0), 0) % 10;

    return [L1, `${base.slice(0, 68)}${sum}`];
  };

  it('reports SATELLITE_DECAYED when tempa is exactly zero and not before', () => {
    const [l1, l2] = makeTle();
    const satrec = Sgp4.createSatrec(l1, l2);
    const cc1 = (satrec as unknown as { cc1: number }).cc1;

    expect(cc1).toBeGreaterThan(0);
    let tExact = NaN;
    const t0 = 1 / cc1;

    for (let k = -64; k <= 64 && Number.isNaN(tExact); k++) {
      const t = t0 * (1 + k * 2.220446049250313e-16);

      if (1 - cc1 * t === 0) {
        tExact = t;
      }
    }
    expect(Number.isNaN(tExact)).toBe(false);

    const exact = Sgp4.propagate(satrec, tExact);

    expect(exact).toEqual({ position: false, velocity: false });
    expect(satrec.error).toBe(Sgp4ErrorCode.SATELLITE_DECAYED);

    // slightly earlier: positive tempa passes this guard (another check may still reject the orbit)
    Sgp4.propagate(satrec, tExact * 0.999);
    expect(satrec.error).not.toBe(Sgp4ErrorCode.SATELLITE_DECAYED);
  });

  it('records t and clears a previous error on every call', () => {
    const [l1, l2] = makeTle();
    const satrec = Sgp4.createSatrec(l1, l2);

    Sgp4.propagate(satrec, 500);
    expect(satrec.error).not.toBe(Sgp4ErrorCode.NO_ERROR);
    Sgp4.propagate(satrec, 1);
    expect(satrec.t).toBe(1);
    expect(satrec.error).toBe(Sgp4ErrorCode.NO_ERROR);
  });
});
