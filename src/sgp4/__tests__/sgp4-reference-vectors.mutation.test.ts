import { Sgp4, Sgp4Methods } from '../sgp4';
import sgp4Data from '../../../test/sgp4/rsr/rsr3.json';

/*
 * Published reference vectors: Revisiting Spacetrack Report #3, Appendix D (AIAA 2006-6753) and the
 * SGP4-VER.TLE verification set by Vallado et al. The values are stored in test/sgp4/rsr/rsr3.json
 * (read-only fixture, 8 decimal places as published). The existing vitest suite never loads that file
 * (it is a .js spec), so nonzero-tsince propagation was never compared against published numbers.
 */
describe('SGP4 against the published Spacetrack Report #3 verification vectors', () => {
  for (const item of sgp4Data) {
    it(`reproduces ${item.description}`, () => {
      const satrec = Sgp4.createSatrec(item.tleLine1, item.tleLine2);

      for (const expected of item.results) {
        const out = Sgp4.propagate(satrec, expected.time);

        expect(out.position).not.toBe(false);
        const p = out.position as { x: number; y: number; z: number };
        const v = out.velocity as { x: number; y: number; z: number };

        expect(Math.abs(p.x - expected.position.x)).toBeLessThan(2e-6);
        expect(Math.abs(p.y - expected.position.y)).toBeLessThan(2e-6);
        expect(Math.abs(p.z - expected.position.z)).toBeLessThan(2e-6);
        expect(Math.abs(v.x - expected.velocity.x)).toBeLessThan(2e-8);
        expect(Math.abs(v.y - expected.velocity.y)).toBeLessThan(2e-8);
        expect(Math.abs(v.z - expected.velocity.z)).toBeLessThan(2e-8);
      }
    });
  }
});

describe('near-Earth / deep-space selection at the 225 minute period boundary', () => {
  const tle = (revPerDay: string): [string, string] => [
    '1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753',
    `2 00005  34.2682 348.7242 0010000 331.7664  19.3264 ${revPerDay}413667`,
  ];

  it('chooses SGP4 (near) for a 222 minute period and SDP4 (deep) for a 228 minute period', () => {
    // 1440 / 222 = 6.4865 rev/day, 1440 / 228 = 6.3158 rev/day
    const near = Sgp4.createSatrec(...tle('06.48648648'.slice(0, 11)));
    const deep = Sgp4.createSatrec(...tle('06.31578947'.slice(0, 11)));

    expect(near.method).toBe(Sgp4Methods.NEAR_EARTH);
    expect(deep.method).toBe(Sgp4Methods.DEEP_SPACE);
  });
});

describe('SGP4 propagation invariants', () => {
  const l1 = '1 00005U 58002B   00179.78495062  .00000023  00000-0  28098-4 0  4753';
  const l2 = '2 00005  34.2682 348.7242 1859667 331.7664  19.3264 10.82419157413667';

  it('backward and forward steps from epoch are reproducible and differ', () => {
    const satrec = Sgp4.createSatrec(l1, l2);
    const back = Sgp4.propagate(satrec, -360);
    const fwd = Sgp4.propagate(satrec, 360);
    const back2 = Sgp4.propagate(Sgp4.createSatrec(l1, l2), -360);

    expect(back.position).toEqual(back2.position);
    expect(back.position).not.toEqual(fwd.position);
  });
});
