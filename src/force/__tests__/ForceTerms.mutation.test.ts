import { vi } from 'vitest';
import {
  defaultEarthOrientationData, EpochUTC, ITRF, J2000, Kilometers, KilometersPerSecond, MetersPerSecond, Moon, MoonBody, Sun, SunBody,
  Vector3D,
} from '../../main';
import { Earth } from '../../body/Earth';
import { AtmosphericDrag } from '../AtmosphericDrag';
import { DataHandler } from '../../data/DataHandler';
import { ForceModel } from '../ForceModel';
import { SolarRadiationPressure } from '../SolarRadiationPressure';
import { ThirdBodyGravity } from '../ThirdBodyGravity';
import { Thrust } from '../Thrust';

const epoch = EpochUTC.fromDateTimeString('2024-03-20T12:00:00.000Z');
const zeroV = Vector3D.origin as Vector3D<KilometersPerSecond>;
const v3 = (x: number, y: number, z: number): Vector3D => new Vector3D<Kilometers>(x as Kilometers, y as Kilometers, z as Kilometers);
const km = (x: number, y: number, z: number): Vector3D<Kilometers> => new Vector3D<Kilometers>(x as Kilometers, y as Kilometers, z as Kilometers);
const kmps = (x: number, y: number, z: number): Vector3D<KilometersPerSecond> =>
  new Vector3D<KilometersPerSecond>(x as KilometersPerSecond, y as KilometersPerSecond, z as KilometersPerSecond);

afterEach(() => {
  vi.restoreAllMocks();
});

describe('SolarRadiationPressure against P = 4.56e-6 N/m^2 (AU/r)^2, a = P Cr A / m', () => {
  const AU = 149597870.7;
  const state = new J2000(epoch, km(-5200, 3100, 4400), kmps(1, 2, 3));

  it('matches the hand-derived magnitude and points away from the Sun', () => {
    vi.spyOn(Sun, 'lightingRatio').mockReturnValue(1);
    const mass = 800;
    const area = 12;
    const cr = 1.3;
    const acc = new SolarRadiationPressure(mass, area, cr).acceleration(state);
    const sun = Sun.eciApparent(epoch.toDateTime());
    const r = state.position.subtract(sun);
    const d = r.magnitude();
    const expectedMag = ((4.56e-6 * (AU / d) ** 2 * cr * area) / mass) * 1e-3;


    expect(acc.magnitude() / expectedMag).toBeCloseTo(1, 6);
    expect(acc.x / acc.magnitude()).toBeCloseTo(r.x / d, 12);
    expect(acc.y / acc.magnitude()).toBeCloseTo(r.y / d, 12);
    expect(acc.z / acc.magnitude()).toBeCloseTo(r.z / d, 12);
  });

  it('scales linearly with lighting ratio, area and reflectivity, inversely with mass', () => {
    vi.spyOn(Sun, 'lightingRatio').mockReturnValue(1);
    const base = new SolarRadiationPressure(500, 4, 1.0).acceleration(state).magnitude();

    expect(new SolarRadiationPressure(1000, 4, 1.0).acceleration(state).magnitude() / base).toBeCloseTo(0.5, 12);
    expect(new SolarRadiationPressure(500, 8, 1.0).acceleration(state).magnitude() / base).toBeCloseTo(2, 12);
    expect(new SolarRadiationPressure(500, 4, 1.5).acceleration(state).magnitude() / base).toBeCloseTo(1.5, 12);
    vi.spyOn(Sun, 'lightingRatio').mockReturnValue(0.25);
    expect(new SolarRadiationPressure(500, 4, 1.0).acceleration(state).magnitude() / base).toBeCloseTo(0.25, 12);
  });
});

describe('ThirdBodyGravity against the direct-minus-indirect point-mass formula', () => {
  const state = new J2000(epoch, km(-5200, 3100, 4400), kmps(1, 2, 3));

  const expected = (body: Vector3D, mu: number): Vector3D => {
    const d = body.subtract(state.position);
    const dm = d.magnitude();
    const bm = body.magnitude();

    return v3(
      mu * (d.x / dm ** 3 - body.x / bm ** 3),
      mu * (d.y / dm ** 3 - body.y / bm ** 3),
      mu * (d.z / dm ** 3 - body.z / bm ** 3),
    );
  };

  it('Moon term', () => {
    const e = expected(Moon.eci(epoch.toDateTime()), MoonBody.MU);
    const a = new ThirdBodyGravity(true, false).acceleration(state);

    expect(Math.abs(a.x - e.x)).toBeLessThan(1e-15);
    expect(Math.abs(a.y - e.y)).toBeLessThan(1e-15);
    expect(Math.abs(a.z - e.z)).toBeLessThan(1e-15);
    expect(a.magnitude()).toBeGreaterThan(1e-10);
  });

  it('Sun term', () => {
    const e = expected(Sun.eciGeometric(epoch.toDateTime()), SunBody.MU);
    const a = new ThirdBodyGravity(false, true).acceleration(state);

    expect(Math.abs(a.x - e.x)).toBeLessThan(1e-14);
    expect(Math.abs(a.y - e.y)).toBeLessThan(1e-14);
    expect(Math.abs(a.z - e.z)).toBeLessThan(1e-14);
    expect(a.magnitude()).toBeGreaterThan(1e-10);
  });
});

describe('ForceModel composition', () => {
  const state = new J2000(epoch, km(7000, 0, 0), kmps(0, 7.5, 0));

  it('includes atmospheric drag in the sum', () => {
    const drag = new AtmosphericDrag(500, 5, 2.2, 4, 150);
    const lowState = new J2000(epoch, km(6578, 0, 0), kmps(0, 7.8, 0));
    const model = new ForceModel().setAtmosphericDrag(500, 5, 2.2, 4, 150);
    const a = model.acceleration(lowState);
    const e = drag.acceleration(lowState);

    expect(e.magnitude()).toBeGreaterThan(0);
    expect(a.x + 0).toBe(e.x + 0);
    expect(a.y + 0).toBe(e.y + 0);
    expect(a.z + 0).toBe(e.z + 0);
  });

  it('includes a loaded maneuver in the sum and removes it on clear', () => {
    const model = new ForceModel();
    const thrust = new Thrust(epoch, 0 as MetersPerSecond, 10 as MetersPerSecond, 0 as MetersPerSecond, 1 as never);

    model.loadManeuver(thrust);
    const a = model.acceleration(state);

    // 10 m/s over 10 s in-track on a circular state: 1e-3 km/s^2 along +y.
    expect(a.x).toBeCloseTo(0, 12);
    expect(a.y).toBeCloseTo(1e-3, 12);
    expect(a.z).toBeCloseTo(0, 12);
    model.clearManeuver();
    expect(model.acceleration(state).magnitude()).toBe(0);
  });
});

describe('Thrust acceleration direction and size', () => {
  const state = new J2000(epoch, km(7000, 0, 0), kmps(0, 7.5, 0));

  it('radial and cross-track components map to +x and +z for an equatorial prograde state', () => {
    const t = new Thrust(epoch, 20 as MetersPerSecond, 0 as MetersPerSecond, 30 as MetersPerSecond, 0.5 as never);
    const a = t.acceleration(state);
    const dur = Math.hypot(20, 30) * 0.5;

    expect(a.x).toBeCloseTo(20e-3 / dur, 12);
    expect(a.y).toBeCloseTo(0, 12);
    expect(a.z).toBeCloseTo(30e-3 / dur, 12);
  });
});

describe('AtmosphericDrag Harris-Priester density through acceleration()', () => {
  const dh = DataHandler.getInstance();

  /** Build a J2000 state at the given geodetic height, in the given ITRF direction. */
  const stateAt = (heightKm: number, dir: Vector3D, vel: Vector3D<KilometersPerSecond>): J2000 => {
    let r = 6378.137 + heightKm;
    const mk = (rr: number): ITRF => new ITRF(epoch, dir.scale(rr) as Vector3D<Kilometers>, zeroV);
    let st = mk(r);

    for (let i = 0; i < 4; i++) {
      r += heightKm - st.height;
      st = mk(r);
    }

    return new J2000(epoch, st.toJ2000().position, vel);
  };

  const sunItrf = new J2000(epoch, Sun.eciApparent(epoch.toDateTime()), zeroV).toITRF().position.normalize();
  const bulge = sunItrf.rotZ((-30 * Math.PI) / 180 as never).normalize();

  /** Independent expectation: M&G eq. 3.103/3.105 exponential interpolation and cos^n(psi/2). */
  const expected = (s: J2000, cd: number, area: number, mass: number, n: number): Vector3D => {
    const itrf = s.toITRF();
    const hpa = dh.getHpAtmosphere(itrf.height)!;
    const [h0, min0, max0] = hpa.hp0;
    const [h1, min1, max1] = hpa.hp1;
    const frac = (h0 - hpa.height) / (h0 - h1);
    const rhoMin = min0 * (min1 / min0) ** frac;
    const rhoMax = max0 * (max1 / max0) ** frac;
    const cosPsi = bulge.dot(itrf.position.normalize());
    const rho = rhoMin + (rhoMax - rhoMin) * ((1 + cosPsi) / 2) ** (n / 2);
    // Apply polar motion to the intermediate z axis before expressing it in J2000.
    const { xp, yp, lod } = defaultEarthOrientationData.at(epoch)!;
    const pole = km(Math.sin(xp), -Math.sin(yp) * Math.cos(xp), Math.cos(yp) * Math.cos(xp));
    const zAxis = ITRF.rotateToJ2000(pole, epoch).scale(Earth.rotation.z * (1 - lod / 86400));
    const r = s.position;
    const vE = kmps(
      zAxis.y * r.z - zAxis.z * r.y,
      zAxis.z * r.x - zAxis.x * r.z,
      zAxis.x * r.y - zAxis.y * r.x,
    );
    const vRel = s.velocity.subtract(vE).scale(1000);
    const f = -0.5 * rho * ((cd * area) / mass) * vRel.magnitude();

    return vRel.scale(f / 1000);
  };

  const dirs = [bulge, bulge.rotZ((70 * Math.PI) / 180 as never).normalize(), bulge.scale(-1)];
  const heights = [105, 155, 255, 450, 750];

  for (const n of [2, 4, 6]) {
    it(`matches the Harris-Priester formula for cosine exponent ${n}`, () => {
      for (const h of heights) {
        for (const d of dirs) {
          const s = stateAt(h, d, kmps(3, 4.5, 5));
          const e = expected(s, 2.2, 7, 450, n);
          const a = new AtmosphericDrag(450, 7, 2.2, n, 150).acceleration(s);
          const scale = e.magnitude();

          expect(Math.abs(a.x - e.x) / scale).toBeLessThan(1e-9);
          expect(Math.abs(a.y - e.y) / scale).toBeLessThan(1e-9);
          expect(Math.abs(a.z - e.z) / scale).toBeLessThan(1e-9);
        }
      }
    });
  }

  it('returns exactly the zero vector outside the density table (below 90 km and above 1000 km)', () => {
    for (const h of [60, 1200]) {
      const s = stateAt(h, bulge, kmps(3, 4.5, 5));
      const a = new AtmosphericDrag(450, 7, 2.2, 4, 150).acceleration(s);

      expect(a.x).toBe(0);
      expect(a.y).toBe(0);
      expect(a.z).toBe(0);
    }
  });

  describe('F10.7 factor', () => {
    const ratio = (h: number, f: number): number => {
      const s = stateAt(h, bulge, kmps(3, 4.5, 5));

      return new AtmosphericDrag(450, 7, 2.2, 4, f).acceleration(s).magnitude() /
        new AtmosphericDrag(450, 7, 2.2, 4, 150).acceleration(s).magnitude();
    };

    it('is exactly 1 at the reference flux and below the 120 km model floor', () => {
      expect(ratio(300, 150)).toBe(1);
      expect(ratio(100, 250)).toBe(1);
      expect(ratio(110, 70)).toBe(1);
    });

    it('blends linearly from 1 at 120 km to the 200 km value', () => {
      const top = ratio(200, 250);
      const mid = ratio(160, 250);
      const quarter = ratio(140, 250);

      expect(top).toBeGreaterThan(1.04);
      expect(mid).toBeCloseTo(1 + 0.5 * (top - 1), 6);
      expect(quarter).toBeCloseTo(1 + 0.25 * (top - 1), 6);
      expect(ratio(160, 70)).toBeLessThan(1);
    });

    it('uses the full thermospheric ratio at and above 200 km, in the physical range', () => {
      // Solar-maximum vs mean-activity density ratios from published empirical models (Jacchia 71,
      // NRLMSISE-00): about 1.2-1.6 near 250 km, 2-3 near 400 km, 4-8 near 600 km (for F10.7 250 vs 150).
      expect(ratio(250, 250)).toBeGreaterThan(1.1);
      expect(ratio(250, 250)).toBeLessThan(1.7);
      expect(ratio(400, 250)).toBeGreaterThan(1.8);
      expect(ratio(400, 250)).toBeLessThan(3.2);
      expect(ratio(600, 250)).toBeGreaterThan(3);
      expect(ratio(600, 250)).toBeLessThan(8);
      expect(ratio(400, 70)).toBeLessThan(0.5);
      expect(ratio(400, 70)).toBeGreaterThan(0.1);
    });

    it('is continuous across 200 km', () => {
      expect(Math.abs(ratio(199.9, 250) - ratio(200.1, 250))).toBeLessThan(2e-3);
    });
  });
});
