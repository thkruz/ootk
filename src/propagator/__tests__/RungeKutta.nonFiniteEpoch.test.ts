import { ForceModel } from '../../force/ForceModel';
import { Earth } from '../../body/Earth';
import { ValidationError } from '../../errors';
import { EpochUTC, J2000, Kilometers, KilometersPerSecond, Seconds, Vector3D } from '../../main';
import { RungeKutta4Propagator } from '../RungeKutta4Propagator';
import { RungeKutta89Propagator } from '../RungeKutta89Propagator';

const t0 = EpochUTC.fromDateTime(new Date('2024-01-01T00:00:00.000Z'));
const state = (): J2000 => new J2000(
  t0,
  new Vector3D(7000, 0, 0) as Vector3D<Kilometers>,
  new Vector3D(0, Math.sqrt(Earth.mu / 7000), 0) as Vector3D<KilometersPerSecond>,
);
const forces = (): ForceModel => new ForceModel().setGravity(Earth.mu);

describe.each([
  ['RungeKutta4Propagator', () => new RungeKutta4Propagator(state(), forces(), 15)],
  ['RungeKuttaAdaptive (RK89)', () => new RungeKutta89Propagator(state(), forces())],
])('%s rejects non-finite target epochs', (_name, make) => {
  for (const bad of [Infinity, -Infinity, NaN]) {
    it(`throws ValidationError for epoch ${bad}`, () => {
      const p = make();

      expect(() => p.propagate(new EpochUTC(bad as Seconds))).toThrow(ValidationError);
      // state is untouched
      expect(p.state.epoch.posix).toBe(t0.posix);
    });
  }
});
