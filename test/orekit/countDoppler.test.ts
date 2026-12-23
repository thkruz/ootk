import { describe, expect, it } from 'vitest';
import {
  EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond, oneWayObservation,
  RungeKutta89Propagator, Seconds, twoWayRadarObservation, Vector3D,
} from '../../src/main';
import { countDoppler } from '../../src/observation/CountDoppler';

const vacuum = { shapiro: false };
const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const at = (dt: number) => epoch.roll(dt as Seconds);
const state = (t: EpochUTC, x: number, y: number, vx: number, vy: number) => new J2000(
  t, new Vector3D(x, y, 0) as Vector3D<Kilometers>, new Vector3D(vx, vy, 0) as Vector3D<KilometersPerSecond>,
);
const fixed = (t: EpochUTC) => state(t, 6378, 0, 0, 0);
const target = (t: EpochUTC) => state(t, 37000, 0, 0, 0);

describe('Finite-count Doppler', () => {
  it('matches 60 s of Orekit TwoLeggedSignalTimer phases for a fast retrograde pass', () => {
    // Equator, 1.23 rad longitude, 800 m height, 45 degree elevation,
    // 500 km altitude and speed 1.26 times circular. Initial axes aligned.
    const w = 7.292115e-5;
    const site = (t: EpochUTC) => {
      const angle = 1.23 + w * t.difference(epoch);
      const x = 6378.937 * Math.cos(angle);
      const y = 6378.937 * Math.sin(angle);

      return state(t, x, y, -w * y, w * x);
    };
    const initial = state(epoch, 1838.7392166981117, 6627.805570756087, 9.242787318961568, -2.564208520232115);
    const observe = (dt: number) => {
      const prop = new RungeKutta89Propagator(initial, new ForceModel().setGravity(398600.4418));
      const source = (t: EpochUTC) => prop.propagate(t);
      const observer = site(at(dt));

      return {
        down: oneWayObservation(observer, source, vacuum),
        echo: twoWayRadarObservation(observer, source, site, vacuum),
      };
    };
    const a = observe(-30);
    const b = observe(30);
    const radar = countDoppler(a.echo, b.echo, 10e9);
    const down = countDoppler(a.down, b.down, 1575420000);

    expect(radar.duration).toBe(60);
    expect(radar.shiftHz).toBeCloseTo(10e9 * (0.006052636937297697 - 0.0035393455863323353) / 60, 6);
    expect(down.shiftHz).toBeCloseTo(1575420000 * (0.003026314411046564 - 0.0017696718616527405) / 60, 6);
    expect(Math.abs(10e9 * (observe(0).echo.dopplerFactor - 1) - radar.shiftHz)).toBeGreaterThan(22000);
  });

  it.each([-9.5, 0, 9.5])('agrees with exact constant radial speed %i km/s', (speed) => {
    const moving = (t: EpochUTC) => state(t, 37000 + speed * t.difference(epoch), 0, speed, 0);
    const echo = (dt: number) => twoWayRadarObservation(fixed(at(dt)), moving, fixed, vacuum);
    const count = countDoppler(echo(-30), echo(30), 10e9);
    const ratio = (299792.458 - speed) / (299792.458 + speed);

    expect(count.dopplerFactor).toBeCloseTo(ratio, 14);
    expect(count.receivedHz).toBeCloseTo(10e9 * ratio, 4);
    expect(count.shiftHz).toBeCloseTo(-2e10 * speed / (299792.458 + speed), 6);
  });

  it('uses carrier phase delay in preference to group delay and checks the carrier', () => {
    const first = oneWayObservation(fixed(epoch), target);
    const last = oneWayObservation(fixed(at(2)), target);
    const a = { ...first, carrierLightTime: first.lightTime, carrierFrequencyHz: 1e9 };
    const b = { ...last, carrierLightTime: (last.lightTime - 2e-9) as Seconds, carrierFrequencyHz: 1e9 };

    expect(countDoppler(a, b, 1e9).shiftHz).toBeCloseTo(1, 7);
    expect(() => countDoppler(a, b, 2e9)).toThrow(/frequency/u);
  });

  it('rejects mismatched links, invalid frequencies and unordered reception epochs', () => {
    const a = oneWayObservation(fixed(epoch), target);
    const b = oneWayObservation(fixed(at(1)), target);

    expect(() => countDoppler(a, twoWayRadarObservation(fixed(at(1)), target, fixed), 1e9)).toThrow(/link/u);
    expect(() => countDoppler(b, a, 1e9)).toThrow(/after/u);
    expect(() => countDoppler(a, a, 1e9)).toThrow(/after/u);
    expect(() => countDoppler(a, b, NaN)).toThrow(/frequency/u);
    expect(() => countDoppler(a, b, 0)).toThrow(/frequency/u);
  });
});
