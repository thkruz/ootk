/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 *
 * Orbital Object ToolKit is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * Orbital Object ToolKit is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * Orbital Object ToolKit. If not, see <http://www.gnu.org/licenses/>.
 */

import { PropagationError, ValidationError } from '../errors';
import { Sun } from '../body/SunBody';
import { EpochUTC } from '../time/EpochUTC';
import { ForceModel } from '../force/ForceModel';
import { J2000 } from '../coordinate/J2000';
import { Kilometers, KilometersPerSecond, Seconds } from '../types/types';
import { RkCheckpoint } from './RkCheckpoint';
import { RkResult } from './RkResult';
import { Thrust } from '../force/Thrust';
import { Vector } from '../operations/Vector';
import { Vector3D } from '../operations/Vector3D';
import { VerletBlendInterpolator } from '../interpolator/VerletBlendInterpolator';

import { sampleManeuvers } from './ManeuverEphemeris';
import { Propagator } from './Propagator';

// / Adaptive Runge-Kutta propagator base class.
export abstract class RungeKuttaAdaptive extends Propagator {
  /**
   * Create a new [RungeKuttaAdaptive] object from an initial state vector
   * along with an optional [ForceModel] and [tolerance].
   * @param initState_ Initial state vector.
   * @param forceModel_ Numerical integration force model.
   * @param tolerance_ Minimum allowable local error tolerance.
   */
  constructor(
    private readonly initState_: J2000,
    protected forceModel_: ForceModel = new ForceModel().setGravity(),
    private readonly tolerance_: number = 1e-9,
  ) {
    super();
    this._cacheState = this.initState_;
    this.tolerance_ = Math.max(RungeKuttaAdaptive._minTolerance, Math.abs(tolerance_));
  }

  // / Initial state vector.
  private _cacheState: J2000;

  private readonly _checkpoints: RkCheckpoint[] = [];

  // Limit steps across changing illumination. The embedded pair can agree even when
  // a single trial skips the penumbra. The cap applies in both time directions.
  private static readonly eclipseStep_ = 1;

  // A grazing eclipse can start and finish inside one trial with both endpoints sunlit.
  // Bracket the minimum squared distance to the Sun-Earth axis using its endpoint
  // slopes. This is only a probe location. Use the full shadow model for the decision.
  private static shadowSlope_(state: J2000, sun: Vector3D<Kilometers>): number {
    const { position, velocity } = state;

    return position.dot(velocity) - position.dot(sun) * velocity.dot(sun) / sun.dot(sun);
  }

  private static crossesEclipse_(start: J2000, end: J2000, dt: Seconds): boolean {
    const sun0 = Sun.eciApparent(start.epoch.toDateTime());
    const sun1 = Sun.eciApparent(end.epoch.toDateTime());
    const light = Sun.lightingRatio(start.position, sun0);

    if (light !== Sun.lightingRatio(end.position, sun1)) {
      return true;
    }
    if (light !== 1) {
      return light !== 0;
    }

    const slope0 = dt * this.shadowSlope_(start, sun0);
    const slope1 = dt * this.shadowSlope_(end, sun1);

    if (slope0 >= 0 || slope1 <= 0) {
      return false;
    }

    // Interpolate the trial with cubic Hermite position and velocity data. A chord
    // cuts inside the orbit and would spuriously clip the shadow on near misses.
    const u = slope0 / (slope0 - slope1);
    const v = 1 - u;
    const position = start.position.scale(v * v * (1 + 2 * u) as Kilometers)
      .add(end.position.scale(u * u * (1 + 2 * v) as Kilometers))
      .add(start.velocity.scale(dt * u * v * v as Kilometers))
      .add(end.velocity.scale(-dt * u * u * v as Kilometers));
    const sun = Sun.eciApparent(start.epoch.roll(dt * u as Seconds).toDateTime());

    return Sun.lightingRatio(position, sun) < 1;
  }

  // / Integration step size _(seconds)_.
  private _stepSize = 60.0;

  // / Minimum allowable local error tolerance.
  private static readonly _minTolerance: number = 1e-15;

  /**
   * Multiple of machine epsilon times the state-vector norm below which the embedded error
   * estimate is pure floating-point roundoff (|y1 - y2| cannot resolve differences smaller than
   * a few ulps of the state). The floor is 16 eps |y|: about 2.4e-11 km for a LEO state
   * (|y| about 6700, 16 x 2.22e-16 x 6700 = 2.4e-11).
   */
  private static readonly _roundoffFactor: number = 16;

  /**
   * Tolerance actually enforced for a step from [state]: the requested tolerance, floored at
   * the roundoff level of the state vector. A tolerance below that floor cannot be met by any
   * step size, so without the floor the controller would shrink the step to its minimum and
   * reject forever (for example 1e-12 km requested for a 6700 km position vector).
   * @param state State the step starts from.
   * @returns Effective absolute tolerance (same units as the state vector, km and km/s).
   */
  private effectiveTolerance_(state: J2000): number {
    const yNorm = Math.sqrt(state.position.magnitude() ** 2 + state.velocity.magnitude() ** 2);

    return Math.max(this.tolerance_, RungeKuttaAdaptive._roundoffFactor * Number.EPSILON * yNorm);
  }

  // / Butcher tableau `A` values.
  protected abstract get a(): Float64Array;

  // / Butcher tableau `B` values.
  protected abstract get b(): Float64Array[];

  // / Butcher tableau `CH` values.
  protected abstract get ch(): Float64Array;

  // / Butcher tableau `C` values
  protected abstract get c(): Float64Array;

  /** Select the embedded state without changing the error estimate or step controller. */
  protected get advanceWithEmbedded(): boolean {
    return false;
  }

  /**
   * Order of the local error estimate (lower order of the embedded pair plus one); the step
   * controller scales the step by (tolerance / error)^(1 / order).
   */
  protected abstract get order(): number;

  get state(): J2000 {
    return this._cacheState;
  }

  reset(): void {
    this._cacheState = this.initState_;
    this._stepSize = 60.0;
  }

  // / Set numerical integration force model.
  setForceModel(forceModel: ForceModel): void {
    this.forceModel_ = forceModel;
  }

  private kfn_(
    epoch: EpochUTC,
    rv: Vector<Kilometers | KilometersPerSecond>,
    kArg: Vector<Kilometers>,
    step: Seconds,
  ): Vector {
    const rvNew = rv.add(kArg);
    const sample = new J2000(
      epoch,
      rvNew.toVector3D(0) as Vector3D<Kilometers>,
      rvNew.toVector3D(3) as Vector3D<KilometersPerSecond>,
    );

    return this.forceModel_.derivative(sample).scale(step);
  }

  private integrate_(state: J2000, step: Seconds, start: EpochUTC, elapsed: number, end: EpochUTC): RkResult {
    // Check for NaN in input
    if (!Number.isFinite(step)) {
      throw new ValidationError('Step size must be a finite number', 'step', step);
    }
    if (!Number.isFinite(state.epoch.posix)) {
      throw new ValidationError('Epoch must be a finite number', 'epoch', state.epoch.posix);
    }

    const k: Vector[] = new Array(this.a.length).fill(Vector.origin3);
    const y = state.position.join(state.velocity) as Vector<Kilometers>;

    for (let i = 0; i < this.a.length; i++) {
      let kArg = Vector.origin6 as Vector<Kilometers>;

      if (i !== 0) {
        for (let j = 0; j < i; j++) {
          kArg = kArg.add(k[j].scale(this.b[i][j])) as Vector<Kilometers>;
        }
      }
      const node = this.a[i];
      const stage = node === 1 ? end : start.roll(elapsed + node * step as Seconds);

      k[i] = this.kfn_(stage, y, kArg, step);
    }
    let y1 = y;
    let y2 = y;

    for (let i = 0; i < k.length; i++) {
      y1 = y1.add(k[i].scale(this.ch[i])) as Vector<Kilometers>;
      y2 = y2.add(k[i].scale(this.c[i])) as Vector<Kilometers>;
    }
    let teVal = y1.distance(y2);

    if (teVal === 0) {
      teVal = Number.EPSILON;
    }

    // Guard against division by zero or very small errors
    if (!Number.isFinite(teVal) || teVal === 0) {
      throw new ValidationError('Integration error value must be finite and non-zero', 'error', teVal);
    }

    const hOld = Math.abs(step);
    let hNew = 0.9 * hOld * (this.effectiveTolerance_(state) / teVal) ** (1.0 / this.order);

    hNew = Math.max(0.2 * hOld, Math.min(5.0 * hOld, hNew));
    hNew = Math.max(1e-5, Math.min(1000.0, hNew));

    // Verify step size is valid
    if (!Number.isFinite(hNew)) {
      throw new ValidationError('Computed step size must be finite', 'stepSize', hNew);
    }

    if (!Number.isFinite(end.posix)) {
      throw new ValidationError('Computed epoch must be finite', 'epoch', end.posix);
    }

    const nextState = this.advanceWithEmbedded ? y2 : y1;

    return new RkResult(
      new J2000(
        end,
        nextState.toVector3D(0) as Vector3D<Kilometers>,
        nextState.toVector3D(3) as Vector3D<KilometersPerSecond>,
      ),
      teVal,
      hNew,
    );
  }

  /**
   * Integrate from the cached state to [epoch] with adaptive step-size control. A step is
   * accepted when its embedded error estimate is within the tolerance (floored at the
   * roundoff level of the state, see effectiveTolerance_).
   * @param epoch Target epoch.
   * @returns State at exactly [epoch].
   * @throws PropagationError after 1000 consecutive rejected steps (the step size is at its
   * floor and the error still exceeds the tolerance, for example a discontinuous force).
   */
  propagate(epoch: EpochUTC): J2000 {
    if (!Number.isFinite(epoch.posix)) {
      throw new ValidationError('Target epoch must be finite', 'epoch', epoch.posix);
    }

    // Sum accepted steps relative to this call's origin. Repeatedly subtracting rounded
    // POSIX timestamps would turn clock rounding into extra or missing integration time.
    const start = this._cacheState.epoch;
    const duration = epoch.difference(start);
    let elapsed = 0;
    let compensation = 0;
    let delta: number = duration;
    let consecutiveFailures = 0;
    const maxConsecutiveFailures = 1000;

    while (delta !== 0) {
      const direction = delta >= 0 ? 1 : -1;
      const dt = Math.min(Math.abs(delta), this._stepSize) * direction as Seconds;
      // Kahan summation keeps small steps accurate over long arcs. A rejected trial
      // changes the proposed step size only. The force model still receives UTC.
      const increment = dt - compensation;
      const next = elapsed + increment;
      const end = dt === delta ? new EpochUTC(epoch.posix) : start.roll(next as Seconds);
      const result = this.integrate_(this._cacheState, dt, start, elapsed, end);

      this._stepSize = result.newStep;
      if (this.forceModel_.hasSolarRadiationPressure && Math.abs(dt) > RungeKuttaAdaptive.eclipseStep_ &&
        RungeKuttaAdaptive.crossesEclipse_(this._cacheState, result.state, dt)) {
        // Retry from the same state and elapsed time, preserving any stricter error-based limit.
        this._stepSize = Math.min(this._stepSize, RungeKuttaAdaptive.eclipseStep_);
        continue;
      }

      const tolerance = this.effectiveTolerance_(this._cacheState);

      if (result.error > tolerance) {
        consecutiveFailures++;
        if (consecutiveFailures >= maxConsecutiveFailures) {
          /*
           * The step size is already clamped at its floor and the local error estimate still
           * exceeds the tolerance, so the integrator cannot advance. Returning the cached state
           * here would hand back a state at the wrong epoch with no signal, so fail loudly.
           */
          throw new PropagationError(
            `Adaptive step rejected ${maxConsecutiveFailures} consecutive times at ` +
            `${this._cacheState.epoch.toString()} while propagating to ${epoch.toString()}; ` +
            `local error ${result.error} exceeds tolerance ${tolerance}`,
            this._cacheState.epoch.toDateTime(),
          );
        }
        continue;
      }
      consecutiveFailures = 0;
      // Validate result.state before assigning
      if (!Number.isFinite(result.state.epoch.posix)) {
        throw new ValidationError('Propagated epoch must be finite', 'epoch', result.state.epoch.posix);
      }
      if (!Number.isFinite(result.state.position.x) ||
        !Number.isFinite(result.state.position.y) ||
        !Number.isFinite(result.state.position.z)) {
        throw new ValidationError('Propagated position must be finite', 'position', result.state.position);
      }
      if (!Number.isFinite(result.state.velocity.x) ||
        !Number.isFinite(result.state.velocity.y) ||
        !Number.isFinite(result.state.velocity.z)) {
        throw new ValidationError('Propagated velocity must be finite', 'velocity', result.state.velocity);
      }
      this._cacheState = result.state;
      if (dt === delta) {
        break;
      }
      compensation = (next - elapsed) - increment;
      elapsed = next;
      delta = (duration - elapsed) + compensation;
    }

    return this._cacheState;
  }

  maneuver(maneuver: Thrust, interval = 60.0 as Seconds): J2000[] {
    if (maneuver.isImpulsive) {
      this._cacheState = maneuver.apply(this.propagate(maneuver.center));

      return [this._cacheState];
    }
    const epochs = Propagator.sampleEpochs_(maneuver.start, maneuver.stop, interval as Seconds);
    const ephemeris = [this.propagate(epochs[0])];

    this.forceModel_.loadManeuver(maneuver);
    try {
      for (let i = 1; i < epochs.length; i++) {
        ephemeris.push(this.propagate(epochs[i]));
      }
    } finally {
      this.forceModel_.clearManeuver();
    }

    return ephemeris;
  }

  /**
   * Generate ephemeris over [start, finish] integrating through every maneuver that overlaps the
   * window (mvr.start <= finish and mvr.stop >= start), applied in chronological order. An empty
   * list gives plain ephemeris.
   * @param start Ephemeris start epoch.
   * @param finish Ephemeris stop epoch.
   * @param maneuvers Maneuvers to consider (any order).
   * @param interval Maximum sample spacing in seconds (default 60).
   * @returns Interpolator over the generated states.
   */
  ephemerisManeuver(
    start: EpochUTC,
    finish: EpochUTC,
    maneuvers: Thrust[],
    interval = 60.0 as Seconds,
  ): VerletBlendInterpolator {
    return sampleManeuvers(this, start, finish, maneuvers, interval, this.forceModel_);
  }

  checkpoint(): number {
    this._checkpoints.push(new RkCheckpoint(this._cacheState, this._stepSize));

    return this._checkpoints.length - 1;
  }

  clearCheckpoints(): void {
    this._checkpoints.length = 0;
  }

  restore(index: number): void {
    const checkpoint = this._checkpoints[index];

    this._cacheState = checkpoint.cacheState;
    this._stepSize = checkpoint.stepSize;
  }
}
