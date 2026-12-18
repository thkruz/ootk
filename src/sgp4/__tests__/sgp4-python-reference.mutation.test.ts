import { Sgp4OpsMode } from '../../enums/Sgp4OpsMode';
import { Sgp4, Sgp4GravConstants, Sgp4Methods } from '../sgp4';
import reference from './sgp4-python-reference.json';

/*
 * Independent oracle: the python-sgp4 2.27 package (Vallado's reference C++ SGP4, MIT licensed) was run on
 * these TLEs and times; the numbers live in sgp4-python-reference.json. The set covers the published
 * Spacetrack Report #3 TLEs at large positive and negative tsince, the AFSPC operation mode, WGS-84
 * constants, high-drag low orbits, 12 h and 24 h resonances, the near/deep boundary, inclinations of 0
 * and 180 degrees and invalid or decaying elements. Positions are in km, velocities in km/s.
 */
interface RefResult {
  t: number;
  e: number;
  r: number[] | null;
  v: number[] | null;
}
interface RefCase {
  name: string;
  l1: string;
  l2: string;
  grav: string;
  ops: string;
  method: string;
  res: RefResult[];
}

const cases = reference as unknown as RefCase[];
const close = (actual: number, expected: number, rel: number, abs: number): boolean => Math.abs(actual - expected) <= abs + rel * Math.abs(expected);

describe('SGP4 against python-sgp4 reference vectors', () => {
  for (const c of cases) {
    it(`${c.name} (${c.grav}, ${c.ops})`, () => {
      const satrec = Sgp4.createSatrec(c.l1, c.l2, c.grav as Sgp4GravConstants, c.ops as Sgp4OpsMode);

      expect(satrec.method).toBe(c.method === 'd' ? Sgp4Methods.DEEP_SPACE : Sgp4Methods.NEAR_EARTH);
      for (const ref of c.res) {
        const out = Sgp4.propagate(satrec, ref.t);
        const label = `t=${ref.t}`;

        const absurd = ref.r !== null && Math.hypot(...ref.r) > 1e6;

        if (absurd) {
          // Documented ootk deviation: tempa <= 0 reports SATELLITE_DECAYED where the reference code
          // continues and returns a nonsense state (here millions of km from Earth).
          expect([label, out.position, out.velocity, satrec.error]).toEqual([label, false, false, 6]);
        } else if (ref.e !== 0) {
          // ootk's extra tempa <= 0 check can report SATELLITE_DECAYED (6) before the reference's eccentricity check (1)
          const accepted = ref.e === 1 ? [1, 6] : [ref.e];

          expect([label, out.position, out.velocity, accepted.includes(satrec.error)]).toEqual([label, false, false, true]);
        } else {
          expect(out.position, label).not.toBe(false);
          const p = out.position as { x: number; y: number; z: number };
          const v = out.velocity as { x: number; y: number; z: number };

          expect(satrec.error, label).toBe(0);
          expect(close(p.x, (ref.r as number[])[0], 1e-8, 1e-6), `${label} x ${p.x} vs ${(ref.r as number[])[0]}`).toBe(true);
          expect(close(p.y, (ref.r as number[])[1], 1e-8, 1e-6), `${label} y ${p.y} vs ${(ref.r as number[])[1]}`).toBe(true);
          expect(close(p.z, (ref.r as number[])[2], 1e-8, 1e-6), `${label} z ${p.z} vs ${(ref.r as number[])[2]}`).toBe(true);
          expect(close(v.x, (ref.v as number[])[0], 1e-8, 1e-9), `${label} vx ${v.x} vs ${(ref.v as number[])[0]}`).toBe(true);
          expect(close(v.y, (ref.v as number[])[1], 1e-8, 1e-9), `${label} vy ${v.y} vs ${(ref.v as number[])[1]}`).toBe(true);
          expect(close(v.z, (ref.v as number[])[2], 1e-8, 1e-9), `${label} vz ${v.z} vs ${(ref.v as number[])[2]}`).toBe(true);
        }
      }
    });
  }
});
