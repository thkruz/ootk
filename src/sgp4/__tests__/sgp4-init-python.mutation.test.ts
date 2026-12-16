import { Sgp4OpsMode } from '../../enums/Sgp4OpsMode';
import { Sgp4, Sgp4GravConstants, Sgp4Methods } from '../sgp4';
import reference from './sgp4-python-init-reference.json';

/*
 * Oracle: python-sgp4 2.27 (Vallado reference SGP4). The JSON holds, per TLE, gravity set and ops mode, the
 * satrec values left by sgp4init (a, alta, altp, gsto, tumin, xke)
 * and states at several tsince. Cases cover: AFSPC/IMPROVED sidereal time for epochs before and after 1970 and 2000,
 * wgs72old/wgs72/wgs84 constants, and 12 h resonance at eccentricities on both sides of each branch threshold
 * used by dsinit (0.5, 0.65, 0.7, 0.715), plus inclinations of 0 and 180 degrees.
 */
interface RefState { t: number; e: number; r: number[] | null; v: number[] | null }
interface RefCase {
  name: string; l1: string; l2: string; grav: string; ops: string; method: string;
  a: number; alta: number; altp: number; gsto: number; tumin: number; xke: number;
  mm: number; nm: number; im: number; Om: number; om: number; res: RefState[]; initError?: number;
}
const cases = reference as unknown as RefCase[];
const near = (actual: number, expected: number, rel: number, abs: number): boolean => Math.abs(actual - expected) <= abs + rel * Math.abs(expected);

describe('sgp4init against python-sgp4 (init values and resonance branches)', () => {
  for (const c of cases.filter((x) => x.initError === undefined)) {
    it(c.name, () => {
      const satrec = Sgp4.createSatrec(c.l1, c.l2, c.grav as Sgp4GravConstants, c.ops === 'a' ? Sgp4OpsMode.AFSPC : Sgp4OpsMode.IMPROVED);

      expect(satrec.method).toBe(c.method === 'd' ? Sgp4Methods.DEEP_SPACE : Sgp4Methods.NEAR_EARTH);
      expect(satrec.gsto).toBeGreaterThanOrEqual(0);
      expect(satrec.gsto).toBeLessThan(2 * Math.PI);
      expect(near(satrec.gsto, c.gsto, 1e-13, 1e-13), `gsto ${satrec.gsto} vs ${c.gsto}`).toBe(true);
      expect(near(satrec.tumin, c.tumin, 1e-13, 0), 'tumin').toBe(true);
      expect(near(satrec.xke, c.xke, 1e-13, 0), 'xke').toBe(true);
      expect(near(satrec.a, c.a, 1e-12, 0), `a ${satrec.a} vs ${c.a}`).toBe(true);
      expect(near(satrec.alta, c.alta, 1e-10, 1e-12), `alta ${satrec.alta} vs ${c.alta}`).toBe(true);
      expect(near(satrec.altp, c.altp, 1e-10, 1e-12), `altp ${satrec.altp} vs ${c.altp}`).toBe(true);
      if (c.method === 'd') {
        for (const k of ['d2', 'd3', 'd4', 't3cof', 't4cof', 't5cof'] as const) {
          expect((satrec as unknown as Record<string, number>)[k], k).toBe(0);
        }
      }
      const rec = satrec as unknown as Record<string, number>;
      const resonant12 = ['d2201', 'd2211', 'd3210', 'd3222', 'd4410', 'd4422', 'd5220', 'd5232', 'd5421', 'd5433'];
      const synchronous = ['del1', 'del2', 'del3'];

      // Vallado: 12 h terms exist only for 12 h resonance, delN only for 24 h resonance, both zero otherwise
      if (c.name === 'res e=0.4999999') {
        expect(resonant12.map((k) => rec[k])).toEqual(resonant12.map(() => 0));
      } else if (c.name.startsWith('res e=') || c.name.startsWith('deep res')) {
        expect(resonant12.every((k) => rec[k] !== 0), 'all 12 h terms set').toBe(true);
        expect(synchronous.map((k) => rec[k])).toEqual([0, 0, 0]);
      } else if (c.name.startsWith('geo')) {
        expect(resonant12.map((k) => rec[k])).toEqual(resonant12.map(() => 0));
        expect(synchronous.every((k) => rec[k] !== 0), 'all 24 h terms set').toBe(true);
      } else if (c.name === 'nonres') {
        const all = [...resonant12, ...synchronous, 'xlamo', 'xfact'];

        expect(all.map((k) => rec[k])).toEqual(all.map(() => 0));
      }
      for (const ref of c.res) {
        const out = Sgp4.propagate(satrec, ref.t);
        const label = `t=${ref.t}`;

        if (ref.e !== 0) {
          expect([label, out.position]).toEqual([label, false]);
          continue;
        }
        const p = out.position as { x: number; y: number; z: number };
        const v = out.velocity as { x: number; y: number; z: number };

        expect([label, satrec.error]).toEqual([label, 0]);
        expect(near(p.x, (ref.r as number[])[0], 1e-8, 1e-6), `${label} x ${p.x} vs ${(ref.r as number[])[0]}`).toBe(true);
        expect(near(p.y, (ref.r as number[])[1], 1e-8, 1e-6), `${label} y ${p.y} vs ${(ref.r as number[])[1]}`).toBe(true);
        expect(near(p.z, (ref.r as number[])[2], 1e-8, 1e-6), `${label} z ${p.z} vs ${(ref.r as number[])[2]}`).toBe(true);
        expect(near(v.x, (ref.v as number[])[0], 1e-8, 1e-9), `${label} vx`).toBe(true);
        expect(near(v.y, (ref.v as number[])[1], 1e-8, 1e-9), `${label} vy`).toBe(true);
        expect(near(v.z, (ref.v as number[])[2], 1e-8, 1e-9), `${label} vz`).toBe(true);
      }
    });
  }

  it('inclination 180 deg keeps xlcof finite and equal to the Vallado temp4 limit', () => {
    const c = cases.find((x) => x.name === 'inc 180.0') as RefCase;
    const satrec = Sgp4.createSatrec(c.l1, c.l2, Sgp4GravConstants.wgs72, Sgp4OpsMode.IMPROVED);
    const j3oj2 = -0.00000253881 / 0.001082616;
    // hand derivation: xlcof = -0.25*j3/j2*sin(i)*(3+5cos(i)) / 1.5e-12 with i = pi (sin = 1.2246e-16, cos = -1)
    const expected = (-0.25 * j3oj2 * Math.sin(Math.PI) * (3 - 5)) / 1.5e-12;

    expect(Number.isFinite(satrec.xlcof)).toBe(true);
    expect(Math.abs(satrec.xlcof - expected)).toBeLessThan(1e-12);
    expect(Math.abs(expected)).toBeGreaterThan(1e-8);
  });

  for (const c of cases.filter((x) => x.initError !== undefined)) {
    it(`${c.name} leaves the initial-propagation error code on the satrec (${c.initError})`, () => {
      const satrec = Sgp4.createSatrec(c.l1, c.l2, Sgp4GravConstants.wgs72, Sgp4OpsMode.IMPROVED);

      expect(satrec.error).toBe(c.initError);
    });
  }

  it('rejects an unknown gravity constant set', () => {
    const c = cases[0];

    expect(() => Sgp4.createSatrec(c.l1, c.l2, 'wgs99' as Sgp4GravConstants, Sgp4OpsMode.IMPROVED)).toThrow('unknown gravity option wgs99');
  });
});
