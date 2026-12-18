import { History } from '../History';

const t = (ms: number): Date => new Date(1_700_000_000_000 + ms);

describe('History config defaults', () => {
  it('defaults sampling to 0, autoClean to true and maxLength to undefined', () => {
    expect(new History().config).toEqual({ maxLength: undefined, samplingInterval: 0, autoClean: true });
  });

  it('keeps explicit values, including autoClean false', () => {
    expect(new History({ maxLength: 4, samplingInterval: 50, autoClean: false }).config).toEqual({
      maxLength: 4,
      samplingInterval: 50,
      autoClean: false,
    });
  });

  it('returns a copy of config that cannot mutate the history', () => {
    const h = new History<number>({ maxLength: 2 });

    h.config.maxLength = 99;
    h.add(t(0), 1);
    h.add(t(1), 2);
    h.add(t(2), 3);

    expect(h.length).toBe(2);
  });
});

describe('History sampling interval', () => {
  it('skips samples closer than the interval and keeps one exactly at the interval', () => {
    const h = new History<string>({ samplingInterval: 100 });

    h.add(t(0), 'a');
    h.add(t(99), 'b');
    h.add(t(100), 'c');

    expect(h.getAll().map((e) => e.data)).toEqual(['a', 'c']);
  });

  it('measures the gap in both directions, so an earlier time within the interval is skipped', () => {
    const h = new History<string>({ samplingInterval: 100 });

    h.add(t(1000), 'a');
    h.add(t(950), 'b');
    h.add(t(900), 'c');

    expect(h.getAll().map((e) => e.data)).toEqual(['a', 'c']);
  });

  it('does not let a far-future sample block an earlier real-time sample', () => {
    const h = new History<string>({ samplingInterval: 1000 });

    h.add(t(7 * 86_400_000), 'future');
    h.add(t(0), 'now');

    expect(h.length).toBe(2);
  });

  it('compares against the last stored sample, not the last offered one', () => {
    const h = new History<string>({ samplingInterval: 100 });

    h.add(t(0), 'a');
    h.add(t(60), 'skipped');
    h.add(t(120), 'b');

    expect(h.getAll().map((e) => e.data)).toEqual(['a', 'b']);
  });

  it('stores everything when the interval is zero', () => {
    const h = new History<number>({ samplingInterval: 0 });

    h.add(t(0), 1);
    h.add(t(0), 2);

    expect(h.length).toBe(2);
  });

  it('ignores a negative interval', () => {
    const h = new History<number>({ samplingInterval: -100 });

    h.add(t(0), 1);
    h.add(t(0), 2);

    expect(h.length).toBe(2);
  });

  it('forgets the last sample time on clear', () => {
    const h = new History<number>({ samplingInterval: 1000 });

    h.add(t(0), 1);
    h.clear();
    h.add(t(10), 2);

    expect(h.getAll().map((e) => e.data)).toEqual([2]);
  });
});

describe('History max length', () => {
  it('drops the oldest entry when full with autoClean', () => {
    const h = new History<number>({ maxLength: 2 });

    h.add(t(0), 1);
    h.add(t(1), 2);
    h.add(t(2), 3);

    expect(h.getAll().map((e) => e.data)).toEqual([2, 3]);
  });

  it('rejects new entries when full and autoClean is false, without moving the sample clock', () => {
    const h = new History<number>({ maxLength: 2, autoClean: false, samplingInterval: 100 });

    h.add(t(0), 1);
    h.add(t(100), 2);
    h.add(t(200), 3);

    expect(h.getAll().map((e) => e.data)).toEqual([1, 2]);
    expect(h.timeSpan).toBe(100);
  });

  it('stays unbounded with maxLength 0', () => {
    const h = new History<number>({ maxLength: 0 });

    h.add(t(0), 1);
    h.add(t(1), 2);

    expect(h.length).toBe(2);
  });

  it('keeps exactly maxLength entries when it is reached', () => {
    const h = new History<number>({ maxLength: 3 });

    [1, 2, 3].forEach((n) => h.add(t(n), n));

    expect(h.getAll().map((e) => e.data)).toEqual([1, 2, 3]);
  });
});

describe('History queries', () => {
  const build = (): History<number> => {
    const h = new History<number>();

    [0, 10, 20, 30].forEach((ms, i) => h.add(t(ms), i));

    return h;
  };

  it('getAll returns a copy', () => {
    const h = build();

    h.getAll().pop();

    expect(h.length).toBe(4);
  });

  it('getRange is inclusive at both ends', () => {
    expect(build().getRange(t(10), t(20)).map((e) => e.data)).toEqual([1, 2]);
  });

  it('getRange excludes entries just outside and returns empty for an inverted range', () => {
    expect(build().getRange(t(11), t(19))).toEqual([]);
    expect(build().getRange(t(20), t(10))).toEqual([]);
  });

  it('getLast handles zero, negative, partial, exact and oversized counts', () => {
    const h = build();

    expect(h.getLast(0)).toEqual([]);
    expect(h.getLast(-1)).toEqual([]);
    expect(h.getLast(2).map((e) => e.data)).toEqual([2, 3]);
    expect(h.getLast(1).map((e) => e.data)).toEqual([3]);
    expect(h.getLast(4).map((e) => e.data)).toEqual([0, 1, 2, 3]);
    expect(h.getLast(9).map((e) => e.data)).toEqual([0, 1, 2, 3]);
    expect(h.getLast(9)).not.toBe(h.getLast(9));
  });

  it('getFirst and getLatest are undefined when empty and correct otherwise', () => {
    expect(new History().getFirst()).toBeUndefined();
    expect(new History().getLatest()).toBeUndefined();
    expect(build().getFirst()?.data).toBe(0);
    expect(build().getLatest()?.data).toBe(3);
  });

  it('getLatest of a single entry is that entry', () => {
    const h = new History<string>();

    h.add(t(0), 'only');

    expect(h.getLatest()?.data).toBe('only');
    expect(h.getFirst()?.data).toBe('only');
  });

  it('reports isEmpty and length', () => {
    const h = new History<number>();

    expect(h.isEmpty).toBe(true);
    h.add(t(0), 1);
    expect(h.isEmpty).toBe(false);
    expect(h.length).toBe(1);
    h.clear();
    expect(h.isEmpty).toBe(true);
  });

  it('timeSpan is 0 for fewer than two entries and last minus first otherwise', () => {
    const h = new History<number>();

    expect(h.timeSpan).toBe(0);
    h.add(t(5), 1);
    expect(h.timeSpan).toBe(0);
    h.add(t(105), 2);
    h.add(t(55), 3);
    expect(h.timeSpan).toBe(50);
  });
});

describe('History clone', () => {
  it('copies entries deeply so later changes do not leak either way', () => {
    const h = new History<{ n: number[]; d: Date }>();
    const d = t(0);

    h.add(d, { n: [1, 2], d: t(500) });
    const c = h.clone();

    h.getAll()[0].data.n.push(3);
    c.getAll()[0].data.n.push(9);

    expect(h.getAll()[0].data.n).toEqual([1, 2, 3]);
    expect(c.getAll()[0].data.n).toEqual([1, 2, 9]);
    expect(c.getAll()[0].time).not.toBe(d);
    expect(c.getAll()[0].time.getTime()).toBe(d.getTime());
    expect(c.getAll()[0].data.d).not.toBe(h.getAll()[0].data.d);
    expect(c.getAll()[0].data.d.getTime()).toBe(t(500).getTime());

    c.add(t(1), { n: [], d: t(1) });
    expect(h.length).toBe(1);
  });

  it('keeps config and the sample clock', () => {
    const h = new History<number>({ maxLength: 5, samplingInterval: 100, autoClean: false });

    h.add(t(0), 1);
    const c = h.clone();

    expect(c.config).toEqual(h.config);
    c.add(t(50), 2);
    expect(c.length).toBe(1);
    c.add(t(100), 3);
    expect(c.length).toBe(2);
  });

  it('preserves prototypes, typed arrays, cycles and primitives', () => {
    class Pt {
      constructor(public x: number) {}
    }
    const cyc: { self?: unknown; v: number } = { v: 1 };

    cyc.self = cyc;
    const h = new History<unknown>();
    const typed = new Float64Array([1, 2]);

    h.add(t(0), { p: new Pt(4), typed, cyc, s: 'str', nul: null });
    const out = h.clone().getAll()[0].data as { p: Pt; typed: Float64Array; cyc: typeof cyc; s: string; nul: null };

    expect(out.p).toBeInstanceOf(Pt);
    expect(out.p.x).toBe(4);
    expect(out.typed).toEqual(typed);
    expect(out.typed).not.toBe(typed);
    expect(out.cyc.self).toBe(out.cyc);
    expect(out.cyc).not.toBe(cyc);
    expect(out.s).toBe('str');
    expect(out.nul).toBeNull();
  });

  it('preserves cycles and shared references that pass through arrays', () => {
    const arr: unknown[] = [1];

    arr.push(arr);
    const h = new History<{ a: unknown[]; b: unknown[] }>();

    h.add(t(0), { a: arr, b: arr });
    const out = h.clone().getAll()[0].data;

    expect(out.a).not.toBe(arr);
    expect(out.a[1]).toBe(out.a);
    expect(out.b).toBe(out.a);
  });

  it('preserves shared references inside one entry', () => {
    const shared = { a: 1 };
    const h = new History<{ x: unknown; y: unknown }>();

    h.add(t(0), { x: shared, y: shared });
    const out = h.clone().getAll()[0].data;

    expect(out.x).toBe(out.y);
    expect(out.x).not.toBe(shared);
  });
});

describe('History toString', () => {
  it('shows only the entry count when empty and unbounded', () => {
    expect(new History().toString()).toBe('[History]\n  Entries: 0');
  });

  it('omits the sampling line for a negative interval', () => {
    expect(new History<number>({ samplingInterval: -100 }).toString()).toBe('[History]\n  Entries: 0');
  });

  it('shows a single time, max length and sampling interval', () => {
    const h = new History<number>({ maxLength: 7, samplingInterval: 250 });

    h.add(new Date('2024-01-01T00:00:00Z'), 1);

    expect(h.toString()).toBe(
      '[History]\n  Entries: 1\n  Time: 2024-01-01T00:00:00.000Z\n  Max Length: 7\n  Sampling Interval: 250 ms',
    );
  });

  it('shows a span for two or more entries', () => {
    const h = new History<number>();

    h.add(new Date('2024-01-01T00:00:00Z'), 1);
    h.add(new Date('2024-01-01T01:00:00Z'), 2);

    expect(h.toString()).toBe(
      '[History]\n  Entries: 2\n  Time Span: 2024-01-01T00:00:00.000Z - 2024-01-01T01:00:00.000Z',
    );
  });
});
