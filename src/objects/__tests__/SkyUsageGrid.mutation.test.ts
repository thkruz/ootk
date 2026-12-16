import { ValidationError } from '../../errors';
import { SkyUsageGrid } from '../SkyUsageGrid';

function catchErr(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('expected throw');
}

describe('SkyUsageGrid construction', () => {
  it('derives bin counts from bin sizes', () => {
    const g = new SkyUsageGrid({ azBinDeg: 30, elBinDeg: 15 });

    expect([g.azBins, g.elBins, g.azBinDeg, g.elBinDeg]).toEqual([12, 6, 30, 15]);
  });

  it('accepts the full span as one bin', () => {
    const g = new SkyUsageGrid({ azBinDeg: 360, elBinDeg: 90 });

    expect([g.azBins, g.elBins]).toEqual([1, 1]);
  });

  it('rejects zero, negative, non-finite and oversize bins with message, field and value', () => {
    for (const bad of [0, -5, NaN, Infinity, 361]) {
      const e = catchErr(() => new SkyUsageGrid({ azBinDeg: bad, elBinDeg: 10 }));

      expect(e.message).toBe('azBinDeg must be in (0, 360] degrees');
      expect(e.field).toBe('azBinDeg');
      expect(e.value).toBe(bad);
    }
    const el = catchErr(() => new SkyUsageGrid({ azBinDeg: 10, elBinDeg: 91 }));

    expect(el.message).toBe('elBinDeg must be in (0, 90] degrees');
    expect(el.field).toBe('elBinDeg');
    expect(el.value).toBe(91);
  });

  it('rejects bins that do not divide the span, but tolerates float noise', () => {
    const e = catchErr(() => new SkyUsageGrid({ azBinDeg: 7, elBinDeg: 10 }));

    expect(e.message).toBe('azBinDeg must divide 360 evenly');
    expect(e.field).toBe('azBinDeg');
    expect(e.value).toBe(7);
    expect(catchErr(() => new SkyUsageGrid({ azBinDeg: 10, elBinDeg: 40 })).message).toBe('elBinDeg must divide 90 evenly');
    expect(new SkyUsageGrid({ azBinDeg: 0.1, elBinDeg: 0.3 }).azBins).toBe(3600);
  });
});

describe('SkyUsageGrid.add', () => {
  const make = (): SkyUsageGrid => new SkyUsageGrid({ azBinDeg: 90, elBinDeg: 30 });

  it('puts samples in the bin containing them, with lower edges inclusive', () => {
    const g = make();

    expect(g.add(0, 0, true, 1)).toBe(true);
    g.add(89.999, 29.999, true, 2);
    g.add(90, 30, true, 4);
    g.add(270, 60, false, 8);

    expect(g.cellSeconds(0, 0)).toEqual({ served: 3, blocked: 0 });
    expect(g.cellSeconds(1, 1)).toEqual({ served: 4, blocked: 0 });
    expect(g.cellSeconds(3, 2)).toEqual({ served: 0, blocked: 8 });
  });

  it('wraps azimuth into [0, 360) including negatives and multiples of a turn', () => {
    const g = make();

    g.add(-10, 0, true, 1);
    g.add(360, 0, true, 2);
    g.add(725, 0, true, 4);
    g.add(-360, 0, true, 8);

    expect(g.cellSeconds(3, 0).served).toBe(1);
    expect(g.cellSeconds(0, 0).served).toBe(2 + 4 + 8);
  });

  it('keeps tiny negative azimuths in the last bin, not bin zero', () => {
    const g = make();

    g.add(-1e-14, 0, true, 5);

    expect(g.cellSeconds(0, 0).served + g.cellSeconds(3, 0).served).toBe(5);
  });

  it('puts el exactly 90 in the top bin', () => {
    const g = make();

    expect(g.add(10, 90, true, 1)).toBe(true);
    expect(g.cellSeconds(0, 2).served).toBe(1);
  });

  it('ignores samples below the horizon without recording them', () => {
    const g = make();

    expect(g.add(10, -0.001, true, 5)).toBe(false);
    expect(g.servedSeconds).toBe(0);
  });

  it('rejects el above 90 and non-finite az or el with a combined value string', () => {
    const g = make();

    for (const [az, el] of [[0, 90.001], [NaN, 0], [Infinity, 0], [0, NaN], [0, Infinity]]) {
      const e = catchErr(() => g.add(az, el, true, 1));

      expect(e.message).toBe('az must be finite and el finite and <= 90 degrees');
      expect(e.field).toBe('azEl');
      expect(e.value).toBe(`${az},${el}`);
    }
  });

  it('rejects negative and non-finite durations but accepts zero', () => {
    const g = make();

    for (const bad of [-1, NaN, Infinity]) {
      const e = catchErr(() => g.add(0, 0, true, bad));

      expect(e.message).toBe('durationSeconds must be finite and >= 0');
      expect(e.field).toBe('durationSeconds');
      expect(e.value).toBe(bad);
    }
    expect(g.add(0, 0, true, 0)).toBe(true);
  });

  it('validates input before the horizon check, so a bad duration below horizon still throws', () => {
    expect(() => make().add(0, -5, true, -1)).toThrow(ValidationError);
  });

  it('keeps served and blocked separate and totals them', () => {
    const g = make();

    g.add(10, 10, true, 3);
    g.add(10, 10, false, 1);
    g.add(200, 50, false, 2);

    expect(g.servedSeconds).toBe(3);
    expect(g.blockedSeconds).toBe(3);
    expect(g.blockedFraction()).toBeCloseTo(0.5, 12);
    expect(g.cellBlockedFraction(0, 0)).toBeCloseTo(0.25, 12);
    expect(g.cellBlockedFraction(2, 1)).toBe(1);
    expect(g.cellBlockedFraction(1, 0)).toBe(0);
  });

  it('reports zero blocked fraction on an empty grid', () => {
    expect(make().blockedFraction()).toBe(0);
  });
});

describe('SkyUsageGrid cells, indices, reset and serialization', () => {
  const make = (): SkyUsageGrid => new SkyUsageGrid({ azBinDeg: 90, elBinDeg: 45 });

  it('rejects out-of-range or fractional cell indices with a combined value', () => {
    const g = make();

    for (const [a, e] of [[-1, 0], [4, 0], [0, -1], [0, 2], [0.5, 0], [0, 1.5], [NaN, 0]]) {
      const err = catchErr(() => g.cellSeconds(a, e));

      expect(err.message).toBe('cell index out of range');
      expect(err.field).toBe('cell');
      expect(err.value).toBe(`${a},${e}`);
    }
    expect(() => g.cellSeconds(3, 1)).not.toThrow();
  });

  it('lists only non-empty cells by default with bin edges, and all cells on request', () => {
    const g = make();

    g.add(100, 50, true, 2);
    g.add(100, 50, false, 1);

    expect(g.cells()).toEqual([{ azIdx: 1, elIdx: 1, azMin: 90, azMax: 180, elMin: 45, elMax: 90, servedSeconds: 2, blockedSeconds: 1 }]);
    expect(g.cells(true)).toHaveLength(8);
    expect(g.cells(true)[0]).toEqual({
      azIdx: 0,
      elIdx: 0,
      azMin: 0,
      azMax: 90,
      elMin: 0,
      elMax: 45,
      servedSeconds: 0,
      blockedSeconds: 0,
    });
  });

  it('lists a cell that has only blocked or only served time', () => {
    const g = make();

    g.add(0, 0, false, 1);
    g.add(100, 0, true, 1);

    expect(g.cells().map((c) => [c.azIdx, c.elIdx])).toEqual([[0, 0], [1, 0]]);
  });

  it('reset clears both counters', () => {
    const g = make();

    g.add(0, 0, true, 5);
    g.add(0, 0, false, 5);
    g.reset();

    expect(g.servedSeconds).toBe(0);
    expect(g.blockedSeconds).toBe(0);
    expect(g.cells()).toEqual([]);
  });

  it('round-trips through serialize and deserialize', () => {
    const g = make();

    g.add(100, 50, true, 2);
    g.add(300, 10, false, 7);
    const back = SkyUsageGrid.deserialize(g.serialize());

    expect(back.serialize()).toEqual(g.serialize());
    expect(back.cellSeconds(1, 1)).toEqual({ served: 2, blocked: 0 });
    expect(back.cellSeconds(3, 0)).toEqual({ served: 0, blocked: 7 });
    expect(g.serialize().servedSeconds).toHaveLength(8);
  });

  it('deserialize rejects mismatched array lengths for either array', () => {
    const base = make().serialize();
    const shortServed = catchErr(() => SkyUsageGrid.deserialize({ ...base, servedSeconds: [0] }));

    expect(shortServed.message).toBe('serialized cell arrays do not match the bin counts');
    expect(shortServed.field).toBe('servedSeconds');
    expect(shortServed.value).toBe(1);
    expect(() => SkyUsageGrid.deserialize({ ...base, blockedSeconds: [0] })).toThrow(ValidationError);
  });

  it('serialized arrays are copies', () => {
    const g = make();

    g.add(0, 0, true, 1);
    g.serialize().servedSeconds[0] = 99;

    expect(g.servedSeconds).toBe(1);
  });
});
