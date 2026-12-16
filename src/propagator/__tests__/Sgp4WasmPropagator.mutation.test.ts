import { vi } from 'vitest';
import { Tle } from '../../coordinate/Tle';
import { Sgp4WasmBase } from '../../external/Sgp4WasmBase';
import { Sgp4WasmError } from '../../external/Sgp4WasmTypes';
import { Thrust } from '../../force/Thrust';
import { EpochUTC, Kilometers, KilometersPerSecond, MetersPerSecond, Seconds, Vector3D } from '../../main';
import { ISS_TLE_2024 } from '../../external/__tests__/wasmTestUtils';
import { Sgp4WasmPropagator } from '../Sgp4WasmPropagator';

// Mocked wasm backend: runs without the Sgp4Prop wasm artifacts (which are absent in CI and some checkouts).
const makeWasm = (opts: { loaded?: boolean; err?: number } = {}) => {
  let nextKey = 100n;
  const calls = { addSat: 0, uninit: [] as bigint[][], remove: [] as bigint[][], propagate: [] as number[] };
  const wasm = {
    isLoaded: opts.loaded ?? true,
    addSat: vi.fn(() => {
      calls.addSat++;

      return nextKey++;
    }),
    initSats: vi.fn(),
    uninitSats: vi.fn((k: bigint[]) => calls.uninit.push(k)),
    removeSats: vi.fn((k: bigint[]) => calls.remove.push(k)),
    propagateEpoch: vi.fn((_k: bigint, epoch: EpochUTC) => {
      calls.propagate.push(epoch.posix);

      return {
        err: opts.err ?? 0,
        position: new Vector3D(7000 + calls.propagate.length, 0, 0) as Vector3D<Kilometers>,
        velocity: new Vector3D(0, 0, 7.5) as Vector3D<KilometersPerSecond>,
      };
    }),
  };

  return { wasm, calls, base: wasm as unknown as Sgp4WasmBase };
};
const tle = (): Tle => new Tle(ISS_TLE_2024.line1, ISS_TLE_2024.line2);

describe('Sgp4WasmPropagator with a mocked backend', () => {
  it('requires a loaded backend', () => {
    const { base } = makeWasm({ loaded: false });

    expect(() => new Sgp4WasmPropagator(base, tle())).toThrow(Sgp4WasmError);
    expect(() => new Sgp4WasmPropagator(base, tle())).toThrow(/requires a loaded Sgp4Wasm instance/u);
  });

  it('constructor registers the TLE once and propagates to the TLE epoch', () => {
    const { base, wasm, calls } = makeWasm();
    const t = tle();
    const p = new Sgp4WasmPropagator(base, t);

    expect(wasm.addSat).toHaveBeenCalledWith(t.line1, t.line2);
    expect(wasm.initSats).toHaveBeenCalledWith([p.satKey]);
    expect(p.satKey).toBe(100n);
    expect(calls.propagate).toEqual([t.epoch.posix]);
    expect(p.state.epoch.posix).toBe(t.epoch.posix);
    // TEME to J2000 is a rotation: the mocked 7001 km / 7.5 km/s magnitudes are preserved
    expect(p.state.position.magnitude()).toBeCloseTo(7001, 6);
    expect(p.state.velocity.magnitude()).toBeCloseTo(7.5, 9);
  });

  it('propagate returns and caches the state at the requested epoch and passes the satKey', () => {
    const { base, wasm } = makeWasm();
    const p = new Sgp4WasmPropagator(base, tle());
    const e = p.state.epoch.roll(600 as Seconds);
    const s = p.propagate(e);

    expect(s.epoch.posix).toBe(e.posix);
    expect(p.state).toBe(s);
    expect(wasm.propagateEpoch).toHaveBeenLastCalledWith(100n, e);
    expect(s.position.magnitude()).toBeCloseTo(7002, 6);
  });

  it('a nonzero error code throws Sgp4WasmError with the code and satKey, and keeps the old state', () => {
    const ok = makeWasm();
    const p = new Sgp4WasmPropagator(ok.base, tle());
    const before = p.state;

    ok.wasm.propagateEpoch.mockReturnValueOnce({
      err: 4,
      position: new Vector3D(0, 0, 0) as Vector3D<Kilometers>,
      velocity: new Vector3D(0, 0, 0) as Vector3D<KilometersPerSecond>,
    });
    let caught: unknown;

    try {
      p.propagate(before.epoch.roll(60 as Seconds));
    } catch (e) {
      caught = e;
    }
    expect(caught).toBeInstanceOf(Sgp4WasmError);
    expect((caught as Error).message).toBe('SGP4 propagation failed for satKey 100 (code 4)');
    expect(p.state).toBe(before);
  });

  it('maneuvers are rejected', () => {
    const { base } = makeWasm();
    const p = new Sgp4WasmPropagator(base, tle());
    const m = new Thrust(p.state.epoch, 1 as MetersPerSecond, 0 as MetersPerSecond, 0 as MetersPerSecond);

    expect(() => p.maneuver(m)).toThrow('Maneuvers cannot be modelled with SGP4.');
    expect(() => p.ephemerisManeuver(p.state.epoch, p.state.epoch.roll(60 as Seconds), [m])).toThrow('Maneuvers cannot be modelled with SGP4.');
  });

  it('reset re-propagates to the TLE epoch; checkpoint, restore and clearCheckpoints', () => {
    const { base, calls } = makeWasm();
    const t = tle();
    const p = new Sgp4WasmPropagator(base, t);

    expect(p.checkpoint()).toBe(0);
    const first = p.state;

    p.propagate(t.epoch.roll(3600 as Seconds));
    expect(p.checkpoint()).toBe(1);
    const later = p.state;

    p.restore(0);
    expect(p.state).toBe(first);
    p.restore(1);
    expect(p.state).toBe(later);
    p.reset();
    expect(calls.propagate[calls.propagate.length - 1]).toBe(t.epoch.posix);
    expect(p.state.epoch.posix).toBe(t.epoch.posix);
    p.clearCheckpoints();
    expect(p.checkpoint()).toBe(0);
  });

  it('dispose releases the satellite only when the last reference goes, and is idempotent', () => {
    const { base, wasm, calls } = makeWasm();
    const a = new Sgp4WasmPropagator(base, tle());
    const b = new Sgp4WasmPropagator(base, tle());

    expect(wasm.addSat).toHaveBeenCalledTimes(1);
    expect(b.satKey).toBe(a.satKey);
    a.dispose();
    a.dispose();
    expect(calls.uninit).toHaveLength(0);
    expect(calls.remove).toHaveLength(0);
    b.dispose();
    b.dispose();
    expect(calls.uninit).toEqual([[100n]]);
    expect(calls.remove).toEqual([[100n]]);
  });
});
