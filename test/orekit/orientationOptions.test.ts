import { describe, expect, it } from 'vitest';
import { defaultEarthOrientationData, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, Vector3D } from '../../src/main';

const example = (year: number) => new J2000(
  EpochUTC.fromDate({ year, month: 3, day: 1 }),
  new Vector3D(42164, 0, 0) as Vector3D<Kilometers>,
  new Vector3D(0, 3.07466, 0) as Vector3D<KilometersPerSecond>,
);
const zero = { dut1: 0, xp: 0, yp: 0, dx: 0, dy: 0, lod: 0 };

describe('Earth orientation selection', () => {
  it('uses bundled data by default and isolates per-call overrides', () => {
    const state = example(2024);
    const eop = defaultEarthOrientationData.at(state.epoch)!;
    const automatic = state.toITRF();
    const nominal = state.toITRF({ eop: zero });

    expect(automatic.position.distance(nominal.position)).toBeGreaterThan(0.001);
    expect(state.toITRF({ eop })).toEqual(automatic);
    expect(state.toITRF({ eop: defaultEarthOrientationData })).toEqual(automatic);
    expect(state.toITRF()).toEqual(automatic);
    const roundTrip = nominal.toJ2000({ eop: zero });

    expect(roundTrip.position.distance(state.position)).toBeLessThan(1e-9);
    expect(roundTrip.velocity.distance(state.velocity)).toBeLessThan(1e-12);
    expect(ITRF.rotateToJ2000(nominal.position, state.epoch, { eop: zero }).distance(state.position)).toBeLessThan(1e-9);
  });

  it('uses published predictions before falling back to zero corrections', () => {
    const state = example(2027);
    const eop = defaultEarthOrientationData.at(state.epoch)!;

    expect(eop.predicted).toBe(true);
    expect(state.toITRF()).toEqual(state.toITRF({ eop }));
  });

  it.each([1960, 2100])('never extrapolates beyond the table in %i', (year) => {
    const state = example(year);

    expect(defaultEarthOrientationData.at(state.epoch)).toBeNull();
    expect(state.toITRF()).toEqual(state.toITRF({ eop: zero }));
    expect(() => state.toITRF({ eop: defaultEarthOrientationData })).toThrow(RangeError);
  });

  it('uses length of day in the spin term without changing the position', () => {
    const state = example(2024);
    const a = state.toITRF({ eop: zero });
    const b = state.toITRF({ eop: { ...zero, lod: 0.002 } });
    const radius = Math.hypot(a.position.x, a.position.y);

    expect(b.position).toEqual(a.position);
    expect(b.velocity.distance(a.velocity)).toBeCloseTo(radius * 7.29211514670698e-5 * 0.002 / 86400, 14);
  });

  it('retains the legacy inverse and free-vector rotation', () => {
    const state = example(2024);
    const options = { model: 'legacy' } as const;
    const fixed = state.toITRF(options);

    expect(fixed.toJ2000(options).position.distance(state.position)).toBeLessThan(1e-9);
    expect(ITRF.rotateToJ2000(fixed.position, state.epoch, options).distance(state.position)).toBeLessThan(1e-9);
  });
});
