import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../errors';
import type { SatKey, Sgp4WasmPosVel } from '../../external/Sgp4WasmTypes';
import { Sgp4 } from '../../sgp4/sgp4';
import { PositionSource, type Sgp4WasmBatchLike } from '../PositionSource';

const date = new Date('2022-07-22T12:34:56.789Z');

function rec(err: number, x: number, y: number, z: number): Sgp4WasmPosVel {
  return { err, time: 0, position: { x, y, z }, velocity: { x: 0, y: 0, z: 0 } } as unknown as Sgp4WasmPosVel;
}

describe('PositionSource mutation kills', () => {
  it('fromSatellites length mismatch reports field and count', () => {
    const sats = [{ id: 1, ecef: () => null }] as never[];

    try {
      PositionSource.fromSatellites(sats, [1, 2]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).message).toBe('ids must have one entry per satellite');
      expect((e as ValidationError).field).toBe('ids');
      expect((e as ValidationError).value).toBe(2);
    }
  });

  it('fromSgp4Wasm length mismatch reports field and count', () => {
    const fake = { propagateDs50UtcPosVel: () => [] } as Sgp4WasmBatchLike;

    try {
      PositionSource.fromSgp4Wasm(fake, [1n, 2n], [1, 2, 3]);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect((e as ValidationError).message).toBe('ids must have one entry per satKey');
      expect((e as ValidationError).field).toBe('ids');
      expect((e as ValidationError).value).toBe(3);
    }
  });

  it('fromSgp4Wasm writes per-satellite slots, NaN only for failed or missing records, nothing past the end', () => {
    const gmst = Sgp4.gstime(date.getTime() / 86400000 + 2440587.5);
    const c = Math.cos(gmst);
    const s = Math.sin(gmst);
    const teme = [{ x: 7000, y: 100, z: 50 }, { x: -2000, y: 6000, z: -300 }];
    const fake: Sgp4WasmBatchLike = {
      // 4 keys: ok, error, ok, and the wasm returns only 3 records (4th missing)
      propagateDs50UtcPosVel: () => [
        [rec(0, teme[0].x, teme[0].y, teme[0].z)],
        [rec(2, 1, 2, 3)],
        [rec(0, teme[1].x, teme[1].y, teme[1].z)],
      ],
    };
    const keys: SatKey[] = [1n, 2n, 3n, 4n];
    const out = new Float64Array(15).fill(-777);

    PositionSource.fromSgp4Wasm(fake, keys).positionsEcf(date, out);
    // hand-derived TEME -> ECF: rotation about z by GMST
    expect(out[0]).toBeCloseTo(teme[0].x * c + teme[0].y * s, 9);
    expect(out[1]).toBeCloseTo(-teme[0].x * s + teme[0].y * c, 9);
    expect(out[2]).toBe(teme[0].z);
    expect(Number.isNaN(out[3]) && Number.isNaN(out[4]) && Number.isNaN(out[5])).toBe(true);
    expect(out[6]).toBeCloseTo(teme[1].x * c + teme[1].y * s, 9);
    expect(out[7]).toBeCloseTo(-teme[1].x * s + teme[1].y * c, 9);
    expect(out[8]).toBe(teme[1].z);
    expect(Number.isNaN(out[9]) && Number.isNaN(out[10]) && Number.isNaN(out[11])).toBe(true);
    // slots beyond the requested keys are untouched
    expect(out[12]).toBe(-777);
    expect(out[13]).toBe(-777);
    expect(out[14]).toBe(-777);
  });

  it('fromSgp4Wasm treats a record with an empty inner array as failed', () => {
    const fake: Sgp4WasmBatchLike = { propagateDs50UtcPosVel: () => [[]] };
    const out = new Float64Array(3);

    PositionSource.fromSgp4Wasm(fake, [1n]).positionsEcf(date, out);
    expect(Array.from(out).every(Number.isNaN)).toBe(true);
  });

  it('fromSgp4Wasm subset maps indices to keys in order', () => {
    const seen: (readonly SatKey[])[] = [];
    const fake: Sgp4WasmBatchLike = {
      propagateDs50UtcPosVel: (k) => {
        seen.push(k);

        return k.map(() => [rec(0, 1, 0, 0)]);
      },
    };
    const src = PositionSource.fromSgp4Wasm(fake, [10n, 20n, 30n]);

    src.positionsEcfSubset!(date, [2, 0], new Float64Array(6));
    expect(seen[0]).toEqual([30n, 10n]);
  });
});
