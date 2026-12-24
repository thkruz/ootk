import { vi } from 'vitest';
import type { Kilometers, Seconds } from '../../types/types';

const assessCalls: { primary: any; secondary: any; opts: any }[] = [];
let assessImpl: (primary: any, secondary: any, opts: any) => unknown = () => null;

vi.mock('../ConjunctionAssessment', () => ({
  ConjunctionAssessment: class {
    constructor(private readonly p: any, private readonly s: any) {}

    assess(opts: any): unknown {
      assessCalls.push({ primary: this.p, secondary: this.s, opts });

      return assessImpl(this.p, this.s, opts);
    }
  },
}));

import { CatalogScreener, type CatalogObject, type CatalogScreeningOptions } from '../CatalogScreener';
import { ScreeningFilter } from '../ScreeningFilter';

const obj = (satnum: number, name?: string, extra: Partial<CatalogObject> = {}): CatalogObject =>
  ({ tle: { satnum } as never, name, ...extra });
const opts = (over: Partial<CatalogScreeningOptions> = {}): CatalogScreeningOptions =>
  ({ startTime: 'start' as never, endTime: 'end' as never, skipCoarseFilter: true, ...over });
const evt = (missDistance: number, pc?: number) => ({ missDistance, probabilityOfCollision: pc }) as never;

beforeEach(() => {
  assessCalls.length = 0;
  assessImpl = () => null;
  vi.restoreAllMocks();
});

describe('CatalogScreener.screenOneToMany', () => {
  it('identifies objects by name, falling back to the satellite number string', () => {
    assessImpl = () => evt(1);
    const r = CatalogScreener.screenOneToMany(obj(25544), [obj(1, 'B'), obj(2)], opts());

    expect(r.map((x) => [x.primaryId, x.secondaryId]).sort()).toEqual([['25544', '2'], ['25544', 'B']]);
    expect(assessCalls[0].primary.name).toBe('25544');
    expect(assessCalls.map((c) => c.secondary.name).sort()).toEqual(['2', 'B']);
  });

  it('forwards radius, covariance and every assessment option', () => {
    const cov = { id: 'cov' } as never;
    const fm = { id: 'fm' } as never;

    CatalogScreener.screenOneToMany(
      obj(1, 'P', { radius: 0.004 as Kilometers, covariance: cov }),
      [obj(2, 'S', { radius: 0.001 as Kilometers })],
      opts({
        searchStepSize: 60 as Seconds, refineTca: true, tcaTolerance: 0.5 as Seconds, useHighFidelity: true, forceModel: fm, tcaSearchMode: 'coarse-to-fine' as never, coarseStepCap: 30 as Seconds,
      }),
    );
    const c = assessCalls[0];

    expect(c.primary).toMatchObject({ name: 'P', radius: 0.004, covariance: cov });
    expect(c.secondary).toMatchObject({ name: 'S', radius: 0.001 });
    expect(c.secondary.covariance).toBeUndefined();
    expect(c.opts).toEqual({
      startTime: 'start', endTime: 'end', searchStepSize: 60, refineTca: true, tcaTolerance: 0.5, useHighFidelity: true, forceModel: fm, tcaSearchMode: 'coarse-to-fine', coarseStepCap: 30,
    });
  });

  it('sorts by descending risk score and keeps only events that exist', () => {
    const byName: Record<string, unknown> = { A: evt(5), B: evt(0.1), C: null, D: evt(2) };

    assessImpl = (_p, s) => byName[s.name];
    const r = CatalogScreener.screenOneToMany(obj(1, 'P'), ['A', 'B', 'C', 'D'].map((n, i) => obj(i + 10, n)), opts());

    expect(r.map((x) => x.secondaryId)).toEqual(['B', 'D', 'A']);
    expect(r[0].riskScore).toBeCloseTo(Math.exp(-0.1), 12);
  });

  it('applies riskScaleFactor (default 1 km) to the score', () => {
    assessImpl = () => evt(2);

    expect(CatalogScreener.screenOneToMany(obj(1), [obj(2)], opts())[0].riskScore).toBeCloseTo(Math.exp(-2), 12);
    expect(CatalogScreener.screenOneToMany(obj(1), [obj(2)], opts({ riskScaleFactor: 4 as Kilometers }))[0].riskScore).toBeCloseTo(Math.exp(-0.5), 12);
  });

  it('skips pairs whose assessment throws and continues with the rest', () => {
    assessImpl = (_p, s) => {
      if (s.name === 'BAD') {
        throw new Error('propagation failed');
      }

      return evt(1);
    };
    const r = CatalogScreener.screenOneToMany(obj(1), [obj(2, 'BAD'), obj(3, 'OK1'), obj(4, 'OK2')], opts());

    expect(r.map((x) => x.secondaryId).sort()).toEqual(['OK1', 'OK2']);
  });

  it('maxResults truncates to the highest-risk entries, equal to the count keeps all, zero keeps none', () => {
    assessImpl = (_p, s) => evt(Number(s.name));
    const sec = [3, 1, 2].map((n) => obj(n, String(n)));

    expect(CatalogScreener.screenOneToMany(obj(9), sec, opts({ maxResults: 2 })).map((x) => x.secondaryId)).toEqual(['1', '2']);
    expect(CatalogScreener.screenOneToMany(obj(9), sec, opts({ maxResults: 3 }))).toHaveLength(3);
    expect(CatalogScreener.screenOneToMany(obj(9), sec, opts({ maxResults: 4 }))).toHaveLength(3);
    expect(CatalogScreener.screenOneToMany(obj(9), sec, opts({ maxResults: 0 }))).toHaveLength(0);
  });

  it('uses the coarse filter (with shellPad) unless skipCoarseFilter is set, and only assesses the survivors', () => {
    assessImpl = () => evt(1);
    const spy = vi.spyOn(ScreeningFilter, 'filterCandidates').mockReturnValue([1]);
    const sec = [obj(2, 'S0'), obj(3, 'S1'), obj(4, 'S2')];
    const p = obj(1, 'P');
    const r = CatalogScreener.screenOneToMany(p, sec, opts({ skipCoarseFilter: false, shellPad: 25 as Kilometers }));

    expect(spy).toHaveBeenCalledWith(p.tle, sec.map((s) => s.tle), 25);
    expect(r.map((x) => x.secondaryId)).toEqual(['S1']);
    spy.mockClear();
    CatalogScreener.screenOneToMany(p, sec, opts({ skipCoarseFilter: true }));
    expect(spy).not.toHaveBeenCalled();
    expect(CatalogScreener.screenOneToMany(p, sec, opts({ skipCoarseFilter: true }))).toHaveLength(3);
  });

  it('an empty secondary list gives an empty result', () => {
    expect(CatalogScreener.screenOneToMany(obj(1), [], opts())).toEqual([]);
  });
});

describe('CatalogScreener.screenManyToMany and screenCatalog', () => {
  it('skips self pairs and assesses each unordered pair once', () => {
    assessImpl = () => evt(1);
    const a = obj(1, 'A');
    const b = obj(2, 'B');
    const c = obj(3, 'C');
    const r = CatalogScreener.screenCatalog([a, b, c], opts());

    expect(r).toHaveLength(3);
    expect(assessCalls).toHaveLength(3);
    const pairs = r.map((x) => ScreeningFilter.getPairId(x.primaryId, x.secondaryId)).sort();

    expect(pairs).toEqual(['A:B', 'A:C', 'B:C']);
    expect(r.every((x) => x.primaryId !== x.secondaryId)).toBe(true);
  });

  it('treats two different objects that share a name as the same object (self skip)', () => {
    assessImpl = () => evt(1);

    expect(CatalogScreener.screenManyToMany([obj(1, 'X')], [obj(2, 'X')], opts())).toEqual([]);
    expect(assessCalls).toHaveLength(0);
  });

  it('many-to-many skips a pair already seen in reversed order across primaries', () => {
    assessImpl = () => evt(1);
    const r = CatalogScreener.screenManyToMany([obj(1, 'A'), obj(2, 'B')], [obj(2, 'B'), obj(1, 'A')], opts());

    expect(r).toHaveLength(1);
    expect(r[0].primaryId).toBe('A');
    expect(r[0].secondaryId).toBe('B');
  });

  it('forwards options and per-object data, sorts descending, truncates, scales risk and skips throwing pairs', () => {
    const cov = { id: 'c' } as never;

    assessImpl = (p, s) => {
      if (s.name === 'BAD' || p.name === 'BAD') {
        throw new Error('x');
      }

      return evt(p.name === 'A' && s.name === 'C' ? 0.5 : 3);
    };
    const r = CatalogScreener.screenManyToMany(
      [obj(1, 'A', { radius: 0.002 as Kilometers, covariance: cov })],
      [obj(2, 'B'), obj(3, 'C', { radius: 0.003 as Kilometers }), obj(4, 'BAD')],
      opts({ searchStepSize: 30 as Seconds, refineTca: true, tcaTolerance: 1 as Seconds, useHighFidelity: false, coarseStepCap: 10 as Seconds, riskScaleFactor: 2 as Kilometers }),
    );

    expect(r.map((x) => x.secondaryId)).toEqual(['C', 'B']);
    expect(r[0].riskScore).toBeCloseTo(Math.exp(-0.25), 12);
    expect(assessCalls[0].primary).toMatchObject({ name: 'A', radius: 0.002, covariance: cov });
    expect(assessCalls[1].secondary).toMatchObject({ name: 'C', radius: 0.003 });
    expect(assessCalls[0].opts).toMatchObject({ searchStepSize: 30, refineTca: true, tcaTolerance: 1, useHighFidelity: false, coarseStepCap: 10 });
    expect(CatalogScreener.screenManyToMany([obj(1, 'A')], [obj(2, 'B'), obj(3, 'C')], opts({ maxResults: 1 }))).toHaveLength(1);
    expect(CatalogScreener.screenManyToMany([obj(1, 'A')], [obj(2, 'B'), obj(3, 'C')], opts({ maxResults: 2 }))).toHaveLength(2);
  });

  it('applies the coarse filter per primary when skipCoarseFilter is false', () => {
    assessImpl = () => evt(1);
    const spy = vi.spyOn(ScreeningFilter, 'filterCandidates').mockImplementation(((p: { satnum: number }) => (p.satnum === 1 ? [0] : [])) as never);
    const r = CatalogScreener.screenManyToMany([obj(1, 'A'), obj(5, 'E')], [obj(2, 'B'), obj(3, 'C')], opts({ skipCoarseFilter: false, shellPad: 7 as Kilometers }));

    expect(spy).toHaveBeenCalledTimes(2);
    expect(spy.mock.calls[0][1]).toEqual([{ satnum: 2 }, { satnum: 3 }]);
    expect(spy.mock.calls[0][2]).toBe(7);
    expect(r.map((x) => x.secondaryId)).toEqual(['B']);
  });
});

describe('CatalogScreener many-to-many coarse-filter bypass', () => {
  it('skipCoarseFilter true never calls the coarse filter and assesses every pair', () => {
    assessImpl = () => evt(1);
    const spy = vi.spyOn(ScreeningFilter, 'filterCandidates').mockReturnValue([]);
    const r = CatalogScreener.screenManyToMany([obj(1, 'A')], [obj(2, 'B'), obj(3, 'C')], opts({ skipCoarseFilter: true }));

    expect(spy).not.toHaveBeenCalled();
    expect(r).toHaveLength(2);
  });
});
