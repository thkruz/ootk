import { ValidationError } from '../../errors';
import type { Degrees } from '../../types/types';
import { HorizonProfile } from '../HorizonProfile';

function catchErr(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('expected throw');
}

describe('HorizonProfile.fromPoints validation', () => {
  it('needs at least two points and reports the count', () => {
    const e = catchErr(() => HorizonProfile.fromPoints([{ az: 0, el: 1 }]));

    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toBe('HorizonProfile needs at least 2 points');
    expect(e.field).toBe('points');
    expect(e.value).toBe(1);
    expect(catchErr(() => HorizonProfile.fromPoints([])).value).toBe(0);
  });

  it('rejects azimuths outside [0, 360) and non-finite ones with the offending value', () => {
    for (const bad of [-0.001, 360, 400, NaN, Infinity]) {
      const e = catchErr(() => HorizonProfile.fromPoints([{ az: 10, el: 0 }, { az: bad, el: 0 }]));

      expect(e.message).toBe('HorizonProfile azimuth must be in [0, 360) degrees');
      expect(e.field).toBe('az');
      expect(e.value).toBe(bad);
    }
  });

  it('accepts az 0 and 359.999', () => {
    expect(() => HorizonProfile.fromPoints([{ az: 0, el: 0 }, { az: 359.999, el: 0 }])).not.toThrow();
  });

  it('rejects elevations outside [-90, 90] and non-finite ones, accepting the bounds', () => {
    for (const bad of [-90.001, 90.001, NaN, -Infinity]) {
      const e = catchErr(() => HorizonProfile.fromPoints([{ az: 0, el: 0 }, { az: 10, el: bad }]));

      expect(e.message).toBe('HorizonProfile elevation must be in [-90, 90] degrees');
      expect(e.field).toBe('el');
      expect(e.value).toBe(bad);
    }
    expect(() => HorizonProfile.fromPoints([{ az: 0, el: -90 }, { az: 10, el: 90 }])).not.toThrow();
  });

  it('rejects duplicate azimuths even when given out of order', () => {
    const e = catchErr(() => HorizonProfile.fromPoints([{ az: 90, el: 1 }, { az: 10, el: 2 }, { az: 90, el: 3 }]));

    expect(e.message).toBe('HorizonProfile azimuths must be unique');
    expect(e.field).toBe('az');
    expect(e.value).toBe(90);
  });
});

describe('HorizonProfile queries', () => {
  const ramp = (): HorizonProfile => HorizonProfile.fromPoints([{ az: 180, el: 20 }, { az: 0, el: 0 }]);

  it('sorts points by azimuth', () => {
    expect(ramp().points).toEqual([{ az: 0, el: 0 }, { az: 180, el: 20 }]);
  });

  it('interpolates linearly between vertices and wraps through north', () => {
    const p = ramp();

    expect(p.elevationAt(0)).toBeCloseTo(0, 9);
    expect(p.elevationAt(90)).toBeCloseTo(10, 9);
    expect(p.elevationAt(135)).toBeCloseTo(15, 9);
    expect(p.elevationAt(180)).toBeCloseTo(20, 9);
    expect(p.elevationAt(270)).toBeCloseTo(10, 9);
    expect(p.elevationAt(315)).toBeCloseTo(5, 9);
  });

  it('normalizes query azimuths outside [0, 360)', () => {
    const p = ramp();

    expect(p.elevationAt(360)).toBeCloseTo(0, 9);
    expect(p.elevationAt(450)).toBeCloseTo(10, 9);
    expect(p.elevationAt(-90)).toBeCloseTo(10, 9);
  });

  it('constant profiles return the same elevation everywhere', () => {
    const p = HorizonProfile.constant(12.5);

    for (const az of [0, 45, 180, 271.3, 359.9]) {
      expect(p.elevationAt(az)).toBeCloseTo(12.5, 9);
    }
  });

  it('serializes and deserializes to an equal profile', () => {
    const p = ramp();
    const back = HorizonProfile.deserialize(p.serialize());

    expect(p.serialize()).toEqual({ points: [{ az: 0, el: 0 }, { az: 180, el: 20 }] });
    expect(back.points).toEqual(p.points);
  });

  it('exposes copies, so edits to returned points do not change the profile', () => {
    const p = ramp();

    p.points[0].el = 80 as Degrees;
    p.serialize().points[0].el = 80;

    expect(p.elevationAt(0)).toBeCloseTo(0, 9);
  });

  it('describes itself with count and elevation range', () => {
    expect(ramp().toString()).toBe('HorizonProfile: 2 points, elevation 0.0 to 20.0 deg');
    expect(HorizonProfile.constant(-3).toString()).toBe('HorizonProfile: 2 points, elevation -3.0 to -3.0 deg');
  });
});

describe('HorizonProfile.max and combine', () => {
  const tent = (): HorizonProfile => HorizonProfile.fromPoints([{ az: 0, el: 0 }, { az: 180, el: 20 }]);

  it('takes the pointwise maximum, inserting crossover vertices', () => {
    const m = HorizonProfile.max(HorizonProfile.constant(10), tent());

    // tent crosses 10 deg at az 90 and 270, so the max profile must stay at 10 there
    expect(m.elevationAt(0)).toBeCloseTo(10, 6);
    expect(m.elevationAt(45)).toBeCloseTo(10, 6);
    expect(m.elevationAt(90)).toBeCloseTo(10, 6);
    expect(m.elevationAt(135)).toBeCloseTo(15, 6);
    expect(m.elevationAt(180)).toBeCloseTo(20, 6);
    expect(m.elevationAt(225)).toBeCloseTo(15, 6);
    expect(m.elevationAt(270)).toBeCloseTo(10, 6);
    expect(m.elevationAt(315)).toBeCloseTo(10, 6);
  });

  it('adds exactly the hand-derived crossover vertices and no others', () => {
    const up = HorizonProfile.max(HorizonProfile.constant(10), tent()).points;

    expect(up.map((p) => p.az)).toEqual([0, 90, 180, 270].map((az) => expect.closeTo(az, 6)));
    expect(up.map((p) => p.el)).toEqual([10, 10, 20, 10].map((el) => expect.closeTo(el, 6)));

    const down = HorizonProfile.max(
      HorizonProfile.constant(10),
      HorizonProfile.fromPoints([{ az: 0, el: 20 }, { az: 180, el: 0 }]),
    ).points;

    expect(down.map((p) => p.az)).toEqual([0, 90, 180, 270].map((az) => expect.closeTo(az, 6)));
    expect(down.map((p) => p.el)).toEqual([20, 10, 10, 10].map((el) => expect.closeTo(el, 6)));
  });

  it('adds no vertices when the profiles never cross', () => {
    const m = HorizonProfile.max(HorizonProfile.constant(10), HorizonProfile.constant(5));

    expect(m.points).toEqual([{ az: 0, el: 10 }, { az: 180, el: 10 }]);
  });

  it('is symmetric in its arguments and combine delegates to it', () => {
    const a = HorizonProfile.constant(10);
    const b = tent();

    for (const az of [10, 60, 100, 150, 200, 260, 300, 350]) {
      expect(HorizonProfile.max(a, b).elevationAt(az)).toBeCloseTo(HorizonProfile.max(b, a).elevationAt(az), 6);
      expect(a.combine(b).elevationAt(az)).toBeCloseTo(HorizonProfile.max(a, b).elevationAt(az), 6);
    }
  });

  it('handles crossings that run from above to below as well as below to above', () => {
    const down = HorizonProfile.fromPoints([{ az: 0, el: 20 }, { az: 180, el: 0 }]);
    const m = HorizonProfile.max(HorizonProfile.constant(10), down);

    expect(m.elevationAt(90)).toBeCloseTo(10, 6);
    expect(m.elevationAt(45)).toBeCloseTo(15, 6);
    expect(m.elevationAt(135)).toBeCloseTo(10, 6);
  });

  it('is never lower than either input at sampled azimuths', () => {
    const a = HorizonProfile.fromPoints([{ az: 20, el: 5 }, { az: 140, el: 40 }, { az: 300, el: 2 }]);
    const b = HorizonProfile.fromPoints([{ az: 0, el: 25 }, { az: 100, el: 3 }, { az: 250, el: 30 }]);
    const m = HorizonProfile.max(a, b);

    for (let az = 0; az < 360; az += 7) {
      expect(m.elevationAt(az)).toBeGreaterThanOrEqual(Math.max(a.elevationAt(az), b.elevationAt(az)) - 1e-6);
    }
  });

  it('does not alter its inputs', () => {
    const a = HorizonProfile.constant(10);
    const b = tent();

    HorizonProfile.max(a, b);

    expect(a.points).toEqual([{ az: 0, el: 10 }, { az: 180, el: 10 }]);
    expect(b.points).toEqual([{ az: 0, el: 0 }, { az: 180, el: 20 }]);
  });
});

describe('HorizonProfile.fromElevationMasks', () => {
  it('interpolating masks use each start azimuth and min elevation as vertices', () => {
    const p = HorizonProfile.fromElevationMasks(
      [
        { startAz: 0 as Degrees, stopAz: 90 as Degrees, minEl: 10 as Degrees },
        { startAz: 180 as Degrees, stopAz: 270 as Degrees, minEl: 30 as Degrees },
      ],
      true,
    );

    expect(p.points).toEqual([{ az: 0, el: 10 }, { az: 180, el: 30 }]);
    expect(p.elevationAt(90)).toBeCloseTo(20, 9);
  });

  it('empty step masks give a constant floor', () => {
    const p = HorizonProfile.fromElevationMasks([], false, 7);

    expect(p.elevationAt(33)).toBeCloseTo(7, 9);
    expect(p.elevationAt(300)).toBeCloseTo(7, 9);
  });

  it('step masks hold the mask elevation inside the span and the floor outside', () => {
    const p = HorizonProfile.fromElevationMasks(
      [{ startAz: 90 as Degrees, stopAz: 180 as Degrees, minEl: 20 as Degrees }],
      false,
      5,
    );

    expect(p.elevationAt(135)).toBeCloseTo(20, 6);
    expect(p.elevationAt(100)).toBeCloseTo(20, 6);
    expect(p.elevationAt(170)).toBeCloseTo(20, 6);
    expect(p.elevationAt(45)).toBeCloseTo(5, 6);
    expect(p.elevationAt(89.99)).toBeCloseTo(5, 3);
    expect(p.elevationAt(200)).toBeCloseTo(5, 6);
    expect(p.elevationAt(300)).toBeCloseTo(5, 6);
  });

  it('step masks starting at azimuth 0 hold the mask elevation just after 0 and the floor just before it', () => {
    const p = HorizonProfile.fromElevationMasks(
      [{ startAz: 0 as Degrees, stopAz: 90 as Degrees, minEl: 20 as Degrees }],
      false,
      5,
    );

    expect(p.elevationAt(0.5)).toBeCloseTo(20, 6);
    expect(p.elevationAt(45)).toBeCloseTo(20, 6);
    expect(p.elevationAt(89.5)).toBeCloseTo(20, 6);
    expect(p.elevationAt(90.5)).toBeCloseTo(5, 6);
    expect(p.elevationAt(180)).toBeCloseTo(5, 6);
    expect(p.elevationAt(359.5)).toBeCloseTo(5, 6);
  });

  it('step masks that wrap through north apply on both sides of 0 degrees', () => {
    const p = HorizonProfile.fromElevationMasks(
      [{ startAz: 350 as Degrees, stopAz: 10 as Degrees, minEl: 30 as Degrees }],
      false,
    );

    expect(p.elevationAt(0)).toBeCloseTo(30, 6);
    expect(p.elevationAt(355)).toBeCloseTo(30, 6);
    expect(p.elevationAt(5)).toBeCloseTo(30, 6);
    expect(p.elevationAt(180)).toBeCloseTo(0, 6);
  });
});
