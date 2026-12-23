import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond, oneWayObservation,
  RungeKutta89Propagator, Seconds, Vector3D,
} from '../../src/main';

type Triple = [number, number, number];
const { signal }: { signal: [[number, number], Triple, Triple][] } =
  JSON.parse(readFileSync(new URL('./vectors.json', import.meta.url), 'utf8'));
const epoch = EpochUTC.fromDateTime(new Date('2024-04-09T12:00:00Z'));
const state = (t: EpochUTC, p: Triple, v: Triple) => new J2000(t,
  new Vector3D(...p) as Vector3D<Kilometers>, new Vector3D(...v) as Vector3D<KilometersPerSecond>);
const c = 299792.458;
const receiver = state(epoch, [6378.137, 0, 0], [0, 6378.137 * 7.292115e-5, 0]);

// Orekit fixtures and analytic controls here use flat-space light time.
const flat = { shapiro: false };

describe('One-way reception', () => {
  it('matches Orekit signal delays and independently differenced rates on circular and eccentric orbits', () => {
    expect(signal).toHaveLength(6);
    for (const [[meters, mps], p, v] of signal) {
      const source = new RungeKutta89Propagator(state(epoch, p, v), new ForceModel().setGravity(398600.4418));
      const obs = oneWayObservation(receiver, (t) => source.propagate(t), flat);

      expect(Math.abs(obs.range * 1000 - meters)).toBeLessThan(1e-6);
      expect(Math.abs(obs.lightTime * c * 1000 - meters)).toBeLessThan(1e-6);
      expect(Math.abs(obs.rangeRate * 1000 - mps)).toBeLessThan(3e-7);
      expect(Math.abs((obs.dopplerFactor - 1 + mps / (1000 * c)) * 1575420000)).toBeLessThan(2e-6);
      expect(obs.emissionEpoch.posix).toBe(epoch.roll(-obs.lightTime as Seconds).posix);
      expect(obs.rae.epoch).toBe(epoch);
      expect(obs.radec.epoch).toBe(epoch);
      expect(obs.rae.rng).toBeCloseTo(obs.range, 9);
      expect(obs.rae.rngRate).toBeCloseTo(obs.rangeRate, 10);
      expect(obs.radec.rangeRate).toBeCloseTo(obs.rangeRate, 10);
      const reconstructed = obs.rae.toStateVector(receiver, true);

      expect(reconstructed.velocity.subtract(obs.apparentState.velocity).magnitude()).toBeLessThan(1e-10);
    }
  });

  it('solves the constant velocity light cone for approach and recession', () => {
    const moving = state(epoch, [6378, 0, 0], [0.25, 0, 0]);

    for (const speed of [-8, 8]) {
      const obs = oneWayObservation(moving, (t) => state(t, [37000 + speed * t.difference(epoch), 0, 0], [speed, 0, 0]), flat);
      const delay = (37000 - 6378) / (c + speed);
      const ratio = (c + 0.25) / (c + speed);

      expect(obs.lightTime).toBeCloseTo(delay, 14);
      expect(obs.rangeRate).toBeCloseTo((speed - 0.25) / (1 + speed / c), 11);
      expect(obs.dopplerFactor).toBeCloseTo(ratio, 14);
      expect(obs.apparentState.velocity.x).toBeCloseTo(speed * ratio, 12);
    }
  });

  it('rejects unavailable, mistimed, coincident and nonconverging emitter trajectories', () => {
    expect(() => oneWayObservation(receiver, () => null)).toThrow(/requested epoch/u);
    expect(() => oneWayObservation(receiver, () => state(epoch, [8000, 0, 0], [0, 0, 0]))).toThrow(/requested epoch/u);
    expect(() => oneWayObservation(receiver, () => receiver)).toThrow(/separated/u);
    expect(() => oneWayObservation(receiver, (t) =>
      state(t, [t.difference(epoch) < -0.01 ? 7000 : 20000, 0, 0], [0, 0, 0]))).toThrow(/converge/u);
  });
});
