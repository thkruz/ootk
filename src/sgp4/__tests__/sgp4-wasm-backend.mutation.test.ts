import { SatelliteRecord } from '../../types/types';
import { Sgp4Error, Sgp4ErrorCode } from '../sgp4-error';
import {
  Sgp4WasmBackendLike,
  WasmTaggedSatrec,
  acquireWasmSatKey,
  clearSgp4WasmBackend,
  getSgp4WasmBackendStats,
  isSgp4WasmBackendActive,
  releaseWasmSatKey,
  setSgp4WasmBackend,
  stashTleLines,
  tryPropagateWasm,
} from '../sgp4-wasm-backend';

const POS = { x: 1, y: 2, z: 3 };
const VEL = { x: 4, y: 5, z: 6 };

interface Recorder extends Sgp4WasmBackendLike {
  added: string[][];
  inited: bigint[][];
  propagated: Array<[bigint, number]>;
}

/** Stub whose addSat can reject by predicate; keys count up from `base`. */
const makeStub = (
  opts: { base?: bigint; reject?: (l1: string, l2: string) => boolean; err?: number } = {},
): Recorder => {
  let next = opts.base ?? 100n;
  const rec: Recorder = {
    added: [],
    inited: [],
    propagated: [],
    isLoaded: true,
    addSat: (l1: string, l2: string) => {
      rec.added.push([l1, l2]);
      if (opts.reject?.(l1, l2)) {
        throw new Error('rejected');
      }

      return next++;
    },
    initSats: (keys: readonly bigint[]) => {
      rec.inited.push([...keys]);
    },
    propagateOnePosVelFast: (key: bigint, t: number) => {
      rec.propagated.push([key, t]);

      return { err: opts.err ?? 0, position: POS, velocity: VEL };
    },
  };

  return rec;
};

const makeSatrec = (line1?: string, line2?: string): SatelliteRecord => {
  const satrec = { init: false, t: 0, error: -1 } as unknown as SatelliteRecord;

  if (line1 !== undefined && line2 !== undefined) {
    stashTleLines(satrec, line1, line2);
  }

  return satrec;
};

const L1 = '1 25544U 98067A   24001.50000000  .00016717  00000-0  10270-3 0  9005';
const L2 = '2 25544  51.6400 208.9163 0006317  69.9862  25.2906 15.50000000 10000';
const BLANK_L1 = '1      V 12104    25007.20347222 +.00000000 +00000+0 +00000-0 0 49990';
const BLANK_L2 = '2       064.8350 009.7330 1627170 165.9900 359.1946 12.12185514 00010';

describe('Sgp4Error', () => {
  it('has the documented numeric codes', () => {
    expect(Sgp4ErrorCode.NO_ERROR).toBe(0);
    expect(Sgp4ErrorCode.MEAN_ELEMENTS_INVALID).toBe(1);
    expect(Sgp4ErrorCode.MEAN_MOTION_NEGATIVE).toBe(2);
    expect(Sgp4ErrorCode.PERT_ELEMENTS_INVALID).toBe(3);
    expect(Sgp4ErrorCode.SEMI_LATUS_RECTUM_NEGATIVE).toBe(4);
    expect(Sgp4ErrorCode.EPOCH_ELEMENTS_SUBORBITAL).toBe(5);
    expect(Sgp4ErrorCode.SATELLITE_DECAYED).toBe(6);
    expect(Sgp4ErrorCode.WASM_PROPAGATION_FAILED).toBe(7);
  });

  it.each([
    [Sgp4ErrorCode.NO_ERROR, 'No error'],
    [Sgp4ErrorCode.MEAN_ELEMENTS_INVALID, 'Mean elements invalid: eccentricity out of range or semi-major axis too small'],
    [Sgp4ErrorCode.MEAN_MOTION_NEGATIVE, 'Mean motion is negative'],
    [Sgp4ErrorCode.PERT_ELEMENTS_INVALID, 'Perturbed elements invalid: eccentricity out of range'],
    [Sgp4ErrorCode.SEMI_LATUS_RECTUM_NEGATIVE, 'Semi-latus rectum is negative'],
    [Sgp4ErrorCode.EPOCH_ELEMENTS_SUBORBITAL, 'Epoch elements are sub-orbital'],
    [Sgp4ErrorCode.SATELLITE_DECAYED, 'Satellite has decayed'],
    [Sgp4ErrorCode.WASM_PROPAGATION_FAILED, 'Astro Standards wasm SGP4 propagation failed'],
  ])('default message for code %i', (code, message) => {
    expect(Sgp4Error.getDefaultMessage(code)).toBe(message);
    const err = new Sgp4Error(code);

    expect(err.message).toBe(message);
    expect(err.code).toBe(code);
    expect(err.name).toBe('Sgp4Error');
    expect(err).toBeInstanceOf(Error);
  });

  it('reports unknown codes and honors a custom message', () => {
    expect(Sgp4Error.getDefaultMessage(99 as Sgp4ErrorCode)).toBe('Unknown error code: 99');
    expect(new Sgp4Error(Sgp4ErrorCode.SATELLITE_DECAYED, 'custom').message).toBe('custom');
    expect(new Sgp4Error(Sgp4ErrorCode.SATELLITE_DECAYED, '').message).toBe('');
  });
});

describe('sgp4-wasm-backend registry and attach logic', () => {
  afterEach(() => {
    clearSgp4WasmBackend();
  });

  it('rejects unloaded instances and reports activation state', () => {
    expect(isSgp4WasmBackendActive()).toBe(false);
    expect(() => setSgp4WasmBackend({ ...makeStub(), isLoaded: false })).toThrow(/must be loaded/u);
    expect(isSgp4WasmBackendActive()).toBe(false);
    setSgp4WasmBackend(makeStub());
    expect(isSgp4WasmBackendActive()).toBe(true);
    clearSgp4WasmBackend();
    expect(isSgp4WasmBackendActive()).toBe(false);
  });

  it('returns null without a backend and while satrec.init is true', () => {
    const satrec = makeSatrec(L1, L2);

    expect(tryPropagateWasm(satrec, 1)).toBeNull();
    const stub = makeStub();

    setSgp4WasmBackend(stub);
    (satrec as { init: boolean }).init = true;
    expect(tryPropagateWasm(satrec, 1)).toBeNull();
    expect(stub.propagated).toHaveLength(0);
  });

  it('keeps wasm bookkeeping non-enumerable, writable and configurable', () => {
    setSgp4WasmBackend(makeStub());
    const satrec = makeSatrec(L1, L2);

    tryPropagateWasm(satrec, 5);
    expect(Object.keys(satrec)).not.toContain('wasmSatKey');
    expect(Object.keys(satrec)).not.toContain('wasmTleLine1');
    expect(Object.keys(satrec)).not.toContain('wasmBackendGen');
    expect(() => JSON.stringify(satrec)).not.toThrow();
    for (const key of ['wasmSatKey', 'wasmBackendGen', 'wasmTleLine1', 'wasmTleLine2']) {
      const d = Object.getOwnPropertyDescriptor(satrec, key);

      expect(d).toBeDefined();
      expect(d?.enumerable).toBe(false);
      expect(d?.writable).toBe(true);
      expect(d?.configurable).toBe(true);
    }
    expect(typeof (satrec as WasmTaggedSatrec).wasmBackendGen).toBe('number');
  });

  it('records t, error and returns the wasm state on success', () => {
    const stub = makeStub();

    setSgp4WasmBackend(stub);
    const satrec = makeSatrec(L1, L2);
    const out = tryPropagateWasm(satrec, 12.5);

    expect(out).toEqual({ position: POS, velocity: VEL });
    expect(satrec.t).toBe(12.5);
    expect(satrec.error).toBe(Sgp4ErrorCode.NO_ERROR);
    expect(stub.propagated).toEqual([[100n, 12.5]]);
  });

  it('maps a nonzero wasm code to WASM_PROPAGATION_FAILED and keeps the raw code', () => {
    setSgp4WasmBackend(makeStub({ err: 9 }));
    const satrec = makeSatrec(L1, L2);
    const out = tryPropagateWasm(satrec, 3);

    expect(out).toEqual({ position: false, velocity: false });
    expect(satrec.t).toBe(3);
    expect(satrec.error).toBe(Sgp4ErrorCode.WASM_PROPAGATION_FAILED);
    expect((satrec as WasmTaggedSatrec).wasmErrCode).toBe(9);
    expect(Object.keys(satrec)).not.toContain('wasmErrCode');
  });

  it('passes the cached key on every later propagation and counts one attach', () => {
    const stub = makeStub({ base: 7n });

    setSgp4WasmBackend(stub);
    const satrec = makeSatrec(L1, L2);

    tryPropagateWasm(satrec, 1);
    tryPropagateWasm(satrec, 2);
    tryPropagateWasm(satrec, 3);
    expect(stub.propagated).toEqual([[7n, 1], [7n, 2], [7n, 3]]);
    expect(stub.added).toHaveLength(1);
    expect(stub.inited).toEqual([[7n]]);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 1, fallback: 0 });
  });

  it('counts each distinct TLE once and shares keys between equal TLEs', () => {
    const stub = makeStub();

    setSgp4WasmBackend(stub);
    const a = makeSatrec(L1, L2);
    const b = makeSatrec(L1, L2);
    const c = makeSatrec(L1.replace('24001.5', '24002.5'), L2);

    tryPropagateWasm(a, 0);
    tryPropagateWasm(b, 0);
    tryPropagateWasm(c, 0);
    expect((b as WasmTaggedSatrec).wasmSatKey).toBe((a as WasmTaggedSatrec).wasmSatKey);
    expect((c as WasmTaggedSatrec).wasmSatKey).not.toBe((a as WasmTaggedSatrec).wasmSatKey);
    expect(stub.added).toHaveLength(2);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 2, fallback: 0 });
  });

  it('distinguishes TLEs whose line 1 and line 2 split differently', () => {
    const stub = makeStub();

    setSgp4WasmBackend(stub);
    tryPropagateWasm(makeSatrec('ab', 'cd'), 0);
    tryPropagateWasm(makeSatrec('abc', 'd'), 0);
    expect(stub.added).toHaveLength(2);
  });

  it('falls back (null) for satrecs without both TLE lines', () => {
    const stub = makeStub();

    setSgp4WasmBackend(stub);
    const none = makeSatrec();
    const only1 = makeSatrec();
    const only2 = makeSatrec();

    stashTleLines(only1, L1, '');
    stashTleLines(only2, '', L2);
    expect(tryPropagateWasm(none, 0)).toBeNull();
    expect(tryPropagateWasm(only1, 0)).toBeNull();
    expect(tryPropagateWasm(only2, 0)).toBeNull();
    expect((none as WasmTaggedSatrec).wasmSatKey).toBe(-1n);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 0, fallback: 3 });
    // marked failed: second call neither retries nor double counts
    expect(tryPropagateWasm(none, 1)).toBeNull();
    expect(getSgp4WasmBackendStats().fallback).toBe(3);
    expect(stub.added).toHaveLength(0);
  });

  it('falls back when the TLE is rejected and does not retry for a real satnum', () => {
    const stub = makeStub({ reject: () => true });

    setSgp4WasmBackend(stub);
    const satrec = makeSatrec(L1, L2);

    expect(tryPropagateWasm(satrec, 0)).toBeNull();
    expect(tryPropagateWasm(satrec, 1)).toBeNull();
    expect(stub.added).toHaveLength(1);
    expect((satrec as WasmTaggedSatrec).wasmSatKey).toBe(-1n);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 0, fallback: 1 });
  });

  it('re-attaches under a new activation and does not reuse stale keys', () => {
    const a = makeStub({ base: 10n });
    const b = makeStub({ base: 500n });

    setSgp4WasmBackend(a);
    const old = makeSatrec(L1, L2);

    tryPropagateWasm(old, 0);
    expect((old as WasmTaggedSatrec).wasmSatKey).toBe(10n);

    setSgp4WasmBackend(b);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 0, fallback: 0 });
    // a fresh satrec with the same TLE must not pick up A's cached key
    const fresh = makeSatrec(L1, L2);

    tryPropagateWasm(fresh, 0);
    expect((fresh as WasmTaggedSatrec).wasmSatKey).toBe(500n);
    tryPropagateWasm(old, 0);
    expect((old as WasmTaggedSatrec).wasmSatKey).toBe(500n);
    expect(b.propagated.map((p) => p[0])).toEqual([500n, 500n]);
  });

  it('setting the already-active instance is a no-op; clear starts a new activation', () => {
    const stub = makeStub();

    setSgp4WasmBackend(stub);
    const satrec = makeSatrec(L1, L2);

    tryPropagateWasm(satrec, 0);
    setSgp4WasmBackend(stub);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 1, fallback: 0 });
    tryPropagateWasm(satrec, 1);
    expect(stub.added).toHaveLength(1);

    clearSgp4WasmBackend();
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 0, fallback: 0 });
    // clearing wipes the per-activation key cache but not the instance registry:
    setSgp4WasmBackend(stub);
    const again = makeSatrec(L1, L2);

    tryPropagateWasm(again, 0);
    expect(stub.added).toHaveLength(1);
    expect((again as WasmTaggedSatrec).wasmSatKey).toBe(100n);
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 1, fallback: 0 });
  });

  it('clear resets fallback counters', () => {
    setSgp4WasmBackend(makeStub());
    tryPropagateWasm(makeSatrec(), 0);
    expect(getSgp4WasmBackendStats().fallback).toBe(1);
    clearSgp4WasmBackend();
    expect(getSgp4WasmBackendStats()).toEqual({ attached: 0, fallback: 0 });
  });

  describe('synthetic satnum retry', () => {
    const rejectOriginals = (l1: string): boolean => !(/^1 [A-Z]\d{4}U/u).test(l1);

    it('retries a blank satnum with a unique V-prefixed id, U class and the same remainder', () => {
      const stub = makeStub({ reject: rejectOriginals });

      setSgp4WasmBackend(stub);
      const s1 = makeSatrec(BLANK_L1, BLANK_L2);
      const s2 = makeSatrec(BLANK_L1.replace('25007', '25008'), BLANK_L2);

      expect(tryPropagateWasm(s1, 0)).not.toBeNull();
      expect(tryPropagateWasm(s2, 0)).not.toBeNull();
      // original rejected, then synthetic V0000; second TLE gets V0001
      expect(stub.added[1][0]).toBe(`1 V0000U${BLANK_L1.slice(8)}`);
      expect(stub.added[1][1]).toBe(`2 V0000${BLANK_L2.slice(7)}`);
      expect(stub.added[3][0].slice(0, 8)).toBe('1 V0001U');
      expect(stub.added[3][1].slice(0, 7)).toBe('2 V0001');
      expect(stub.inited[stub.inited.length - 2]).toEqual([100n]);
      expect(stub.inited[stub.inited.length - 1]).toEqual([101n]);
      expect(getSgp4WasmBackendStats()).toEqual({ attached: 2, fallback: 0 });
    });

    it('retries a blank satnum even with a standard U classification', () => {
      const stub = makeStub({ reject: rejectOriginals });

      setSgp4WasmBackend(stub);
      const satrec = makeSatrec(BLANK_L1.replace('      V', '      U'), BLANK_L2);

      expect(tryPropagateWasm(satrec, 0)).not.toBeNull();
      expect(stub.added).toHaveLength(2);
    });

    it('retries an all-zero satnum', () => {
      const stub = makeStub({ reject: rejectOriginals });

      setSgp4WasmBackend(stub);
      const satrec = makeSatrec(
        '1 00000U 12104    25007.20347222 +.00000000 +00000+0 +00000-0 0 49990',
        '2 00000 064.8350 009.7330 1627170 165.9900 359.1946 12.12185514 00010',
      );

      expect(tryPropagateWasm(satrec, 0)).not.toBeNull();
      expect(stub.added).toHaveLength(2);
    });

    it('retries a real satnum with a non-standard classification (V)', () => {
      const stub = makeStub({ reject: rejectOriginals });

      setSgp4WasmBackend(stub);
      const satrec = makeSatrec(L1.replace('25544U', '25544V'), L2);

      expect(tryPropagateWasm(satrec, 0)).not.toBeNull();
      expect(stub.added).toHaveLength(2);
      expect(stub.added[1][0].slice(0, 8)).toBe('1 V0000U');
    });

    it.each(['U', 'C', 'S'])('does not retry a real satnum with classification %s', (cls) => {
      const stub = makeStub({ reject: () => true });

      setSgp4WasmBackend(stub);
      const satrec = makeSatrec(L1.replace('25544U', `25544${cls}`), L2);

      expect(tryPropagateWasm(satrec, 0)).toBeNull();
      expect(stub.added).toHaveLength(1);
    });

    it('falls back when the synthetic add is rejected too', () => {
      const stub = makeStub({ reject: () => true });

      setSgp4WasmBackend(stub);
      const satrec = makeSatrec(BLANK_L1, BLANK_L2);

      expect(tryPropagateWasm(satrec, 0)).toBeNull();
      expect(stub.added).toHaveLength(2);
      expect((satrec as WasmTaggedSatrec).wasmSatKey).toBe(-1n);
      expect(getSgp4WasmBackendStats()).toEqual({ attached: 0, fallback: 1 });
    });

    it('issues ids V0000..V9999, W0000.., up to Z9999 and then falls back (50000 ids)', () => {
      const stub = makeStub({ reject: rejectOriginals });

      setSgp4WasmBackend(stub);
      let lastOk: SatelliteRecord | null = null;
      let exhausted: SatelliteRecord | null = null;

      for (let i = 0; i < 50001; i++) {
        const tag = i.toString().padStart(5, '0');
        const satrec = makeSatrec(`${BLANK_L1.slice(0, 18)}${tag}${BLANK_L1.slice(23)}`, BLANK_L2);

        if (i === 49999) {
          lastOk = satrec;
        }
        if (i === 50000) {
          exhausted = satrec;
        }
        tryPropagateWasm(satrec, 0);
      }
      const synthetic = stub.added.filter((_, i) => i % 2 === 1).map((l) => l[0].slice(2, 7));

      expect(synthetic).toHaveLength(50000);
      expect(synthetic[0]).toBe('V0000');
      expect(synthetic[9999]).toBe('V9999');
      expect(synthetic[10000]).toBe('W0000');
      expect(synthetic[20000]).toBe('X0000');
      expect(synthetic[30000]).toBe('Y0000');
      expect(synthetic[40000]).toBe('Z0000');
      expect(synthetic[49999]).toBe('Z9999');
      expect(new Set(synthetic).size).toBe(50000);
      expect((lastOk as WasmTaggedSatrec | null)?.wasmSatKey).toBeGreaterThan(0n);
      expect((exhausted as WasmTaggedSatrec | null)?.wasmSatKey).toBe(-1n);
      expect(getSgp4WasmBackendStats()).toEqual({ attached: 50000, fallback: 1 });
    }, 60000);
  });

  describe('acquireWasmSatKey / releaseWasmSatKey', () => {
    it('adds and initializes once, then shares the key by reference count', () => {
      const stub = makeStub({ base: 40n });

      expect(acquireWasmSatKey(stub, L1, L2)).toBe(40n);
      expect(acquireWasmSatKey(stub, L1, L2)).toBe(40n);
      expect(stub.added).toHaveLength(1);
      expect(stub.inited).toEqual([[40n]]);
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(false);
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(true);
      // entry removed: a new acquire adds again
      expect(acquireWasmSatKey(stub, L1, L2)).toBe(41n);
      expect(stub.added).toHaveLength(2);
    });

    it('rethrows when the instance rejects the TLE', () => {
      const stub = makeStub({ reject: () => true });

      expect(() => acquireWasmSatKey(stub, BLANK_L1, BLANK_L2)).toThrow('rejected');
      expect(stub.added).toHaveLength(1);
    });

    it('release of an unknown TLE is false', () => {
      const stub = makeStub();

      expect(releaseWasmSatKey(stub, L1, L2)).toBe(false);
      // and it does not create or remove entries
      expect(acquireWasmSatKey(stub, L1, L2)).toBe(100n);
      expect(releaseWasmSatKey(stub, L1, `${L2}x`)).toBe(false);
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(true);
    });

    it('never removes a key the global backend attached, and refs never go negative', () => {
      const stub = makeStub();

      setSgp4WasmBackend(stub);
      tryPropagateWasm(makeSatrec(L1, L2), 0);
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(false);
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(false);
      expect(acquireWasmSatKey(stub, L1, L2)).toBe(100n);
      expect(stub.added).toHaveLength(1);
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(false);
    });

    it('a key acquired first is reused by the global backend without a second add', () => {
      const stub = makeStub();

      expect(acquireWasmSatKey(stub, L1, L2)).toBe(100n);
      setSgp4WasmBackend(stub);
      const satrec = makeSatrec(L1, L2);

      tryPropagateWasm(satrec, 0);
      expect(stub.added).toHaveLength(1);
      expect((satrec as WasmTaggedSatrec).wasmSatKey).toBe(100n);
      // now global-owned: release by the explicit holder must not remove it
      expect(releaseWasmSatKey(stub, L1, L2)).toBe(false);
    });
  });
});
