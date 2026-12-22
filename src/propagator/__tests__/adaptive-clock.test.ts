import {
  DormandPrince54Propagator, Earth, EpochUTC, ForceModel, J2000, Kilometers, KilometersPerSecond,
  RungeKutta89Propagator, Seconds, Vector3D,
} from '../../main';

const initial = (epoch: EpochUTC) => new J2000(
  epoch,
  new Vector3D(7000, 0, 0) as Vector3D<Kilometers>,
  new Vector3D(0, Math.sqrt(Earth.mu / 7000), 0) as Vector3D<KilometersPerSecond>,
);

for (const Solver of [DormandPrince54Propagator, RungeKutta89Propagator]) {
  describe(`${Solver.name} elapsed time`, () => {
    const origin = new EpochUTC(0 as Seconds);
    const modern = EpochUTC.fromDateTimeString('2024-04-09T12:00:00.125Z');

    it('keeps autonomous dynamics independent of epoch across fractional and reverse segments', () => {
      const a = new Solver(initial(origin));
      const b = new Solver(initial(modern));

      for (const seconds of [4321.125, 15000.75, -950.25, -950.25, 0]) {
        const expected = a.propagate(origin.roll(seconds as Seconds));
        const target = modern.roll(seconds as Seconds);
        const actual = b.propagate(target);

        expect(actual.epoch.posix).toBe(target.posix);
        expect(actual.position).toEqual(expected.position);
        expect(actual.velocity).toEqual(expected.velocity);
      }
    });

    it('uses absolute stage epochs and reaches a target one clock tick away', () => {
      const force = new ForceModel().setGravity(Earth.mu);
      const derivative = force.derivative.bind(force);
      const times: number[] = [];

      force.derivative = (sample) => {
        times.push(sample.epoch.posix);

        return derivative(sample);
      };
      const solver = new Solver(initial(modern), force);
      const end = modern.roll(2500.125 as Seconds);

      solver.propagate(end);
      expect(Math.min(...times)).toBe(modern.posix);
      expect(Math.max(...times)).toBe(end.posix);
      const next = end.roll(2 ** -22 as Seconds);

      expect(solver.propagate(next).epoch.posix).toBe(next.posix);
      expect(solver.propagate(end).epoch.posix).toBe(end.posix);
    });
  });
}
