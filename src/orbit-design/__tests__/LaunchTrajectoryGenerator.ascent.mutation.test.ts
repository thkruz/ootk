import { Earth } from '../../body/Earth';
import { J2000 } from '../../coordinate/J2000';
import { DEG2RAD, RAD2DEG } from '../../utils/constants';
import { LaunchTrajectoryConfig, LaunchTrajectoryGenerator as G } from '../LaunchTrajectoryGenerator';

const T0 = new Date('2024-06-15T12:00:00Z');
const cfg: LaunchTrajectoryConfig = {
  launchLatDeg: 28.5,
  launchLonDeg: -80.65,
  perigeeAltKm: 400,
  apogeeAltKm: 400,
  inclinationDeg: 51.6,
  direction: 'N',
  launchTime: T0,
  orbitDurationHours: 1,
  ascentStepSec: 10,
  orbitalStepSec: 60,
};

const insertionInc = (s: J2000): number => {
  const h = s.position.cross(s.velocity);

  return Math.acos(h.z / h.magnitude()) * RAD2DEG;
};

const hav = (lat1: number, lon1: number, lat2: number, lon2: number): number => {
  const a = Math.sin((lat2 - lat1) / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin((lon2 - lon1) / 2) ** 2;

  return 2 * Earth.radiusMean * Math.asin(Math.sqrt(a));
};

describe('LaunchTrajectoryGenerator ascent profile (independent Hermite references)', () => {
  const alt0 = 400;
  const duration = 420 + 0.225 * alt0; // 510 s, documented ascent-time model
  const vOrb = Math.sqrt(Earth.mu / (alt0 + 6378.137));
  const dMax = 0.5 * vOrb * duration;

  it('samples the ascent in equal steps ending at the insertion time', () => {
    for (const step of [10, 7]) {
      const r = G.generateWithBoundary({ ...cfg, ascentStepSec: step });
      const n = Math.ceil(duration / step);

      expect(r.insertionIndex).toBe(n);
      for (const i of [0, 1, Math.floor(n / 2), n]) {
        expect(r.states[i].epoch.posix - T0.getTime() / 1000).toBeCloseTo((i * duration) / n, 6);
      }
    }
  });

  it('follows the Hermite radius profile from the elevated pad through insertion', () => {
    const r = G.generateWithBoundary({ ...cfg, launchAltKm: 1.5 });
    const n = r.insertionIndex;
    const padRadius = r.states[0].position.magnitude();
    const climb = 6378.137 + alt0 - padRadius;

    expect(r.states[0].toITRF().toGeodetic().alt).toBeCloseTo(1.5, 6);
    for (const i of [1, 5, 15, 30, 45, n - 1, n]) {
      const t = i / n;
      const s = t * t * (3 - 2 * t);
      const expected = padRadius + climb * s + climb * 0.3 * t * (1 - t) * (1 - t);

      expect(r.states[i].position.magnitude()).toBeCloseTo(expected, 6);
    }
  });

  it('follows the cubic Hermite downrange (end slope = orbital speed times duration)', () => {
    const r = G.generateWithBoundary(cfg);
    const n = r.insertionIndex;
    const g0 = r.states[0].toITRF().toGeodetic();

    for (const i of [10, 25, 40, n]) {
      const t = i / n;
      const expected = t * t * (3 - 2 * t) * dMax + t * t * (t - 1) * vOrb * duration;
      const g = r.states[i].toITRF().toGeodetic();
      const d = hav(g0.lat, g0.lon, g.lat, g.lon);

      expect(Math.abs(d - expected)).toBeLessThan(0.02 * expected + 1);
    }
  });

  it('uses central differences inside, forward at the start, and a horizontal vis-viva speed at insertion', () => {
    const r = G.generateWithBoundary({ ...cfg, ascentStepSec: 10 });
    const n = r.insertionIndex;
    const dt = duration / n;
    const p = (i: number) => r.states[i].position;
    const v = (i: number) => r.states[i].velocity;

    expect(v(0).x).toBeCloseTo((p(1).x - p(0).x) / dt, 9);
    expect(v(0).z).toBeCloseTo((p(1).z - p(0).z) / dt, 9);
    for (const i of [1, 20]) {
      expect(v(i).x).toBeCloseTo((p(i + 1).x - p(i - 1).x) / (2 * dt), 9);
      expect(v(i).y).toBeCloseTo((p(i + 1).y - p(i - 1).y) / (2 * dt), 9);
      expect(v(i).z).toBeCloseTo((p(i + 1).z - p(i - 1).z) / (2 * dt), 9);
    }
    const rMag = p(n).magnitude();
    const speed = v(n).magnitude();

    expect(speed).toBeCloseTo(Math.sqrt(Earth.mu * (2 / rMag - 2 / (rMag + 400 + 6378.137))), 9); // vis-viva, requested apoapsis radius, actual insertion radius
    expect(Math.abs(p(n).dot(v(n))) / (rMag * speed)).toBeLessThan(1e-9);
  });

  it('inserts at the perigee of an eccentric LEO with the vis-viva speed for the requested apogee', () => {
    const r = G.generateWithBoundary({ ...cfg, perigeeAltKm: 300, apogeeAltKm: 800 });
    const s = r.states[r.insertionIndex];
    const rMag = s.position.magnitude();
    const rAp = 800 + 6378.137;
    const energy = (s.velocity.magnitude() ** 2) / 2 - Earth.mu / rMag;

    expect(energy).toBeCloseTo(-Earth.mu / (rMag + rAp), 8);
    expect(Math.abs(s.position.dot(s.velocity))).toBeLessThan(1e-6 * rMag * s.velocity.magnitude());
  });

  it('the second burn is skipped for a LEO and the orbit phase starts one step after insertion', () => {
    const r = G.generateWithBoundary(cfg);
    const ins = r.states[r.insertionIndex].epoch.posix;

    expect(r.states[r.insertionIndex + 1].epoch.posix - ins).toBeCloseTo(60, 6);
    expect(r.states.length - 1 - r.insertionIndex).toBe(60);
  });
});

describe('LaunchTrajectoryGenerator azimuth correction reaches the requested inclination', () => {
  const cases: Array<[string, Partial<LaunchTrajectoryConfig>, number]> = [
    ['KSC ISS northbound', { inclinationDeg: 51.6 }, 51.6],
    ['KSC 40 deg', { inclinationDeg: 40 }, 40],
    ['Vandenberg SSO southbound', { launchLatDeg: 34.7, launchLonDeg: -120.6, inclinationDeg: 98.2, direction: 'S' }, 98.2],
    ['KSC 70 deg northbound', { inclinationDeg: 70 }, 70],
  ];

  it.each(cases)('%s inserts within 1e-4 deg of the requested inclination', (_n, over, inc) => {
    const r = G.generateWithBoundary({ ...cfg, ...over });

    expect(Math.abs(insertionInc(r.states[r.insertionIndex]) - inc)).toBeLessThan(1e-4);
  });

  it('keeps northbound azimuths in the northern half and southbound ones in the southern half', () => {
    const north = G.generateWithBoundary({ ...cfg, inclinationDeg: 60 });
    const south = G.generateWithBoundary({ ...cfg, inclinationDeg: 60, direction: 'S' });
    const gN = north.states[north.insertionIndex].toITRF().toGeodetic();
    const gS = south.states[south.insertionIndex].toITRF().toGeodetic();

    expect(gN.latDeg).toBeGreaterThan(28.5);
    expect(gS.latDeg).toBeLessThan(28.5);
  });

  it('flies the analytic clamped azimuth when the inclination is below the site latitude', () => {
    const r = G.generateWithBoundary({ ...cfg, inclinationDeg: 10 });
    const az = G.computeLaunchAzimuth(10, 28.5, 'N');
    const g0 = r.states[0].toITRF().toGeodetic();
    const gN = r.states[r.insertionIndex].toITRF().toGeodetic();
    // initial bearing of the ground track from the site
    // eslint-disable-next-line max-statements-per-line
    const l1 = g0.lat; const l2 = gN.lat; const dl = gN.lon - g0.lon;
    const brg = Math.atan2(Math.sin(dl) * Math.cos(l2), Math.cos(l1) * Math.sin(l2) - Math.sin(l1) * Math.cos(l2) * Math.cos(dl));

    expect(az).toBeCloseTo(Math.PI / 2, 6); // clamped to due east
    expect(Math.abs(brg - az) * RAD2DEG).toBeLessThan(0.5);
    expect(DEG2RAD).toBeGreaterThan(0);
  });
});
