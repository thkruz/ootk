import { expect, it } from 'vitest';
import { Tle } from '../Tle';
import type { Seconds } from '../../types/types';

it('throws PropagationError when SGP4 fails (decayed / invalid elements)', () => {
  const t = new Tle(
    '1 99999U 98067A   08264.51782528  .00000000  00000-0  99999-1 0  9990',
    '2 99999  51.6416 247.4627 0006703 130.5360 325.0288 16.40000000563530',
  );

  // Observed: propagate(+0.01 d) is finite, propagate(+1 d) returns position NaN
  expect(() => t.propagate(t.epoch.roll(86400 as Seconds))).toThrow('TLE propagation failed');
});
