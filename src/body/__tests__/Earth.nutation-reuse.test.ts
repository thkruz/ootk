import { afterEach, describe, expect, it, vi } from 'vitest';
import { DataHandler } from '../../data/DataHandler';
import { EpochUTC } from '../../time/EpochUTC';
import { Earth } from '../Earth';

const epochOf = (iso: string): EpochUTC => EpochUTC.fromDateTime(new Date(iso));

describe('Earth.nutation reuse of the last epoch', () => {
  afterEach(() => vi.restoreAllMocks());

  it('sums the series once for one moment and again for another', () => {
    Earth.nutation(epochOf('2020-01-01T00:00:00Z'));
    const read = vi.spyOn(DataHandler.getInstance(), 'getIau1980Coeffs');
    const first = Earth.nutation(epochOf('2026-12-30T00:00:00Z'));

    expect(read).toHaveBeenCalledTimes(106);
    expect(Earth.nutation(epochOf('2026-12-30T00:00:00Z'))).toEqual(first);
    expect(read).toHaveBeenCalledTimes(106);

    const later = Earth.nutation(epochOf('2026-12-31T00:00:00Z'));

    expect(read).toHaveBeenCalledTimes(212);
    expect(later.dPsi).not.toBe(first.dPsi);
    expect(Earth.nutation(epochOf('2026-12-30T00:00:00Z'))).toEqual(first);
  });

  it('is not changed by a caller that edits its result', () => {
    const epoch = epochOf('2026-12-30T06:00:00Z');
    const first = Earth.nutation(epoch);
    const { dPsi } = first;

    first.dPsi = 0 as typeof dPsi;

    expect(Earth.nutation(epoch).dPsi).toBe(dPsi);
  });
});
