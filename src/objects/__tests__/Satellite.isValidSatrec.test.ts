import { expect, it } from 'vitest';
import { Satellite } from '../Satellite';
it('isValidSatrec accepts a satrec built from a valid TLE', () => {
  const s = new Satellite({
    tle1: '1 25544U 98067A   22203.46960946  .00003068  00000+0  61583-4 0  9996' as never,
    tle2: '2 25544  51.6415 161.8339 0005168  35.9781  54.7009 15.50067047350657' as never,
  });

  s.eci(new Date('2022-07-22T12:00:00Z'));
  expect(Satellite.isValidSatrec(s.satrec)).toBe(true); // observed false: satrec.am and satrec.em are undefined
});
