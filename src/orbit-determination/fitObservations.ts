import type { J2000 } from '../coordinate/J2000';
import type { Observation } from '../observation/Observation';
import { SingularMatrixError } from '../operations/SingularMatrixError';
import type { Propagator } from '../propagator/Propagator';

interface Fit {
  state: J2000;
  rms: number;
  converged: boolean;
  rejectedObservation?: Observation;
}

/** Test one suspect observation. Keep the original fit if the remaining track cannot validate it. */
export function fitObservations<T extends Fit>(
  observations: Observation[], threshold: number, solve: (track: Observation[]) => T, propagate: (state: J2000) => Propagator,
): T {
  const initial = solve(observations);

  if (!initial.converged || !(threshold > 0) || !Number.isFinite(threshold) || observations.length < 6) {
    return initial;
  }

  // The total weighted sum of squares bounds every observation's contribution.
  const count = observations.reduce((sum, ob) => sum + ob.noise.rows, 0);
  const limit = threshold ** 2;

  if (initial.rms ** 2 * count <= limit) {
    return initial;
  }

  const scores = (fit: T) => {
    const prop = propagate(fit.state);

    return observations.map((ob) => {
      const residual = ob.residual(prop);

      return residual.transpose().multiply(ob.noise).multiply(residual).elements[0][0];
    });
  };
  const original = scores(initial);
  const index = original.findIndex((score) => score > limit);

  if (index < 0 || original.some((score, i) => i !== index && score > limit) || count - observations[index].noise.rows <= 6) {
    return initial;
  }

  let refit: T;

  try {
    refit = solve(observations.filter((_, i) => i !== index));
  } catch (err) {
    if (err instanceof SingularMatrixError) {
      return initial;
    }
    throw err;
  }

  if (!refit.converged || !(refit.rms < initial.rms)) {
    return initial;
  }
  const check = scores(refit);

  if (check[index] > limit && check.every((score, i) => i === index || score <= limit)) {
    refit.rejectedObservation = observations[index];

    return refit;
  }

  return initial;
}
