import { describe, expect, it } from 'vitest';
import { AccessCalculator, Degrees, EpochUTC, GroundStation, HorizonProfile, J2000, Kilometers, KilometersPerSecond, SpaceObject, Vector3D } from '../../src/main';

const site = new GroundStation({ id: 9001, name: 'Equator', lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers });
const rad = Math.PI / 180;
const radius = 6928.137;
const rate = Math.sqrt(398600.4418 / radius ** 3);

// Fixed WGS84 Earth and a circular orbit inclined by 5 degrees, closest approach at 605.246 s.
function position(ms: number) {
  const u = (ms / 1000 - 605.246) * rate;

  return {
    x: radius * Math.cos(u) * Math.cos(5 * rad),
    y: radius * Math.sin(u),
    z: radius * Math.cos(u) * Math.sin(5 * rad),
  };
}

const target = { ecef: (date: Date) => position(date.getTime()) } as unknown as SpaceObject;
const mask = (floor: number, center: number) => HorizonProfile.fromPoints([{ az: 339, el: floor }, { az: 340, el: center }, { az: 341, el: floor }]);

// Orekit 14 KeplerianPropagator with ElevationDetector and a 900 km minimum range detector.
// Independent ENU bisection confirms each edge. Dates round up to the first ms in the new state.
const cases = [
  {
    name: 'ridge',
    constraints: { horizon: mask(10, 75) },
    edges: [380.243374733, 575.404839988, 577.146009188, 830.248625267],
  },
  {
    name: 'opening',
    constraints: { horizon: mask(65, 5) },
    edges: [575.390010679, 577.171667440],
  },
  {
    name: 'range cutoff',
    constraints: { minElevation: 10 as Degrees, minRange: 900 as Kilometers },
    edges: [380.243374733, 548.275725466, 662.216274534, 830.248625267],
  },
];

describe('Constrained geometric access', () => {
  it.each(cases)('finds the $name edges and constrained maximum between samples', ({ constraints, edges }) => {
    for (const start of [0, 3000, 6087]) {
      const windows = AccessCalculator.calculateAccess(site, target, new Date(start), new Date(1200000), constraints);

      expect(windows.flatMap((w) => [+w.start, +w.end])).toEqual(edges.map((t) => Math.ceil(t * 1000)));
      for (const w of windows) {
        const peak = Math.max(+w.start, Math.min(605246, +w.end - 1));
        const { x, y, z } = position(peak);

        expect(+w.maxElevationTime).toBe(peak);
        expect(w.maxElevation).toBeCloseTo(Math.atan2(x - 6378.137, Math.hypot(y, z)) / rad, 10);
        expect(w.rangeAtMaxEl).toBeCloseTo(Math.hypot(x - 6378.137, y, z), 9);
      }
    }
  });

  it.each([-1, 1])('resolves two openings across north in one step, direction %i', (direction) => {
    const horizon = HorizonProfile.fromPoints([
      { az: 357, el: 60 }, { az: 358, el: 0 }, { az: 359, el: 60 },
      { az: 1, el: 60 }, { az: 2, el: 0 }, { az: 3, el: 60 },
    ]);
    const sweep = {
      ecef: (date: Date) => {
        const az = direction * (date.getTime() / 1000 - 5) * rad;

        return { x: 6378.137 + 100 * Math.tan(20 * rad), y: 100 * Math.sin(az), z: 100 * Math.cos(az) };
      },
    } as unknown as SpaceObject;
    const windows = AccessCalculator.calculateAccess(site, sweep, new Date(0), new Date(10000), { horizon, refinePeaks: false });

    expect(windows.flatMap((w) => [+w.start, +w.end])).toEqual([2667, 3334, 6667, 7334]);
  });

  it('retains the endpoint when a rising pass is clipped by the search interval', () => {
    const [w] = AccessCalculator.calculateAccess(site, target, new Date(500000), new Date(548275));

    expect(+w.maxElevationTime).toBe(548275);
  });
});

it('ends sunlit access at the angular umbra edge without truncating geometric access', () => {
  // Grazing 42164 km orbit. Orekit 14 DE440 geometric contact at 42725.176826 s.
  // With OOTK apparent Sun and scaled WGS84 limb, independent tangent-cone
  // bisection gives 42717.631113 s. The former fixed cone ran 12.822 s late.
  const noon = Date.UTC(2024, 6, 5, 12);
  const start = new Date(noon + 42695000);
  const end = new Date(noon + 42755000);
  const p = new Vector3D(-0.10151206551402171, 0.9181767613563079, 0.38294482038580796);
  const q = new Vector3D(-0.09867781188685042, 0.373741836766531, -0.9222687942739921);
  const n = 7.292159859051883e-5;
  const toJ2000 = (date: Date) => {
    const a = (+date - noon) * n / 1000;
    const r = p.scale(Math.cos(a)).add(q.scale(Math.sin(a))).scale(42164);
    const v = q.scale(Math.cos(a)).subtract(p.scale(Math.sin(a))).scale(42164 * n);

    return new J2000(EpochUTC.fromDateTime(date), r as Vector3D<Kilometers>, v as Vector3D<KilometersPerSecond>);
  };
  const satellite = { toJ2000, ecef: (date: Date) => toJ2000(date).toITRF().position } as unknown as SpaceObject;
  const geometric = AccessCalculator.calculateAccess(site, satellite, start, end);
  const lit = AccessCalculator.calculateAccess(site, satellite, start, end, { requireSunlit: true });

  expect(geometric.map((w) => [+w.start, +w.end])).toEqual([[+start, +end]]);
  expect(lit.map((w) => [+w.start, +w.end])).toEqual([[+start, noon + 42717632]]);
});
