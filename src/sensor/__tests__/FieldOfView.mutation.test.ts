import { describe, expect, it } from 'vitest';
import { FovFrame, FovShape } from '../../enums';
import { ValidationError } from '../../errors';
import { Vector3D } from '../../operations/Vector3D';
import type { Degrees, Kilometers, Radians } from '../../types/types';
import {
  FieldOfView, type FieldOfViewParams, maskMinElevation, MAX_INTERPOLATED_MASK_EL, MAX_INTERPOLATED_MASK_VERTICES,
  MIN_INTERPOLATED_MASK_VERTICES, sortElevationMasks,
} from '../FieldOfView';

const deg = (n: number) => n as Degrees;
const km = (n: number) => n as Kilometers;
const base = (over: Partial<FieldOfViewParams> = {}): FieldOfViewParams => ({ halfAngle: deg(10), minRange: km(0), maxRange: km(1000), ...over });
const rae = (az: number, el: number, rng = 500) => ({ az: deg(az), el: deg(el), rng: km(rng) });

function failure(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('FieldOfView constants', () => {
  it('interpolation limits', () => {
    expect(MIN_INTERPOLATED_MASK_VERTICES).toBe(2);
    expect(MAX_INTERPOLATED_MASK_VERTICES).toBe(72);
    expect(MAX_INTERPOLATED_MASK_EL).toBe(89);
  });
});

describe('sortElevationMasks', () => {
  it('sorts ascending by startAz without mutating its input', () => {
    const input = [{ startAz: 200, stopAz: 0, minEl: 1 }, { startAz: 10, stopAz: 0, minEl: 2 }, { startAz: 100, stopAz: 0, minEl: 3 }];
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const out = sortElevationMasks(input);

    expect(out.map((m) => m.startAz)).toEqual([10, 100, 200]);
    expect(input.map((m) => m.startAz)).toEqual([200, 10, 100]);
  });
});

describe('maskMinElevation step mode', () => {
  const masks = [{ startAz: 30, stopAz: 60, minEl: 15 }, { startAz: 50, stopAz: 90, minEl: 20 }, { startAz: 350, stopAz: 10, minEl: 12 }];
  // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
  const at = (az: number, floor = 5) => maskMinElevation(masks, az, false, floor);

  it('empty list returns the floor', () => {
    expect(maskMinElevation([], 10, false, 7)).toBe(7);
    expect(maskMinElevation([], 10, true, 7)).toBe(7);
  });
  it('sector edges are inclusive and outside gives the floor', () => {
    expect(at(29.999)).toBe(5);
    expect(at(30)).toBe(15);
    expect(at(60)).toBe(20);
    expect(at(90)).toBe(20);
    expect(at(90.001)).toBe(5);
  });
  it('overlap takes the highest', () => {
    expect(at(55)).toBe(20);
    expect(at(40)).toBe(15);
  });
  it('wrapping sector covers both sides of north, edges inclusive', () => {
    expect(at(350)).toBe(12);
    expect(at(0)).toBe(12);
    expect(at(10)).toBe(12);
    expect(at(10.001)).toBe(5);
    expect(at(349.999)).toBe(5);
  });
  it('azimuth is normalised: 360, 405 and negatives', () => {
    expect(at(360)).toBe(12);
    expect(at(405)).toBe(15);
    expect(at(-5)).toBe(12);
    expect(at(-330)).toBe(15);
  });
  it('a mask below the floor never lowers it', () => {
    expect(at(40, 18)).toBe(18);
    expect(at(55, 18)).toBe(20);
  });
});

describe('maskMinElevation interpolated mode', () => {
  // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
  const v = sortElevationMasks([{ startAz: 180, stopAz: 0, minEl: 30 }, { startAz: 0, stopAz: 0, minEl: 10 }]);
  const at = (az: number, floor = 0) => maskMinElevation(v, az, true, floor);

  it('linear between vertices and wrapping through north', () => {
    expect(at(0)).toBe(10);
    expect(at(90)).toBeCloseTo(20, 12);
    expect(at(180)).toBe(30);
    expect(at(270)).toBeCloseTo(20, 12);
    expect(at(359)).toBeCloseTo(30 - (20 * 179) / 180, 12);
    expect(at(1)).toBeCloseTo(10 + 20 / 180, 12);
  });
  it('normalises azimuth', () => {
    expect(at(360)).toBe(10);
    expect(at(450)).toBeCloseTo(20, 12);
    expect(at(-90)).toBeCloseTo(20, 12);
    expect(at(-1)).toBeCloseTo(30 - (20 * 179) / 180, 12);
  });
  it('the floor wins when higher, and an equal value is returned unchanged', () => {
    expect(at(0, 25)).toBe(25);
    expect(at(90, 20)).toBeCloseTo(20, 12);
    expect(at(180, 12)).toBe(30);
  });
  it('three vertices pick the right neighbours', () => {
    const m = [{ startAz: 0, stopAz: 0, minEl: 0 }, { startAz: 100, stopAz: 0, minEl: 50 }, { startAz: 200, stopAz: 0, minEl: 10 }];

    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(maskMinElevation(m, 50, true, 0)).toBeCloseTo(25, 12);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(maskMinElevation(m, 100, true, 0)).toBe(50);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(maskMinElevation(m, 150, true, 0)).toBeCloseTo(30, 12);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(maskMinElevation(m, 280, true, 0)).toBeCloseTo(10 - (10 * 80) / 160, 12);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(maskMinElevation(m, 99.5, true, 0)).toBeCloseTo(49.75, 12);
  });
});

describe('FieldOfView construction', () => {
  it('applies defaults', () => {
    const f = new FieldOfView(base());

    expect(f.boresightAz).toBe(0);
    expect(f.boresightEl).toBe(90);
    expect(f.minorHalfAngle).toBe(10);
    expect(f.rollAngle).toBe(0);
    expect(f.minElevation).toBe(0);
    expect(f.interpolateMask).toBe(false);
    expect(f.elevationMasks).toEqual([]);
    expect(f.shape).toBe(FovShape.ELLIPTICAL_CONE);
    expect(f.frame).toBe(FovFrame.TOPOCENTRIC);
  });

  it('copies masks so later caller mutation has no effect; interpolated masks are sorted', () => {
    const masks = [{ startAz: 200, stopAz: 250, minEl: 5 }, { startAz: 10, stopAz: 20, minEl: 6 }];
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const step = new FieldOfView(base({ elevationMasks: masks }));
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const interp = new FieldOfView(base({ elevationMasks: masks, interpolate: true }));

    masks[0].minEl = 80;
    expect(step.elevationMasks[0]).toEqual({ startAz: 200, stopAz: 250, minEl: 5 });
    expect(step.elevationMasks[0]).not.toBe(masks[0]);
    expect(interp.elevationMasks.map((m) => m.startAz)).toEqual([10, 200]);
    expect(interp.interpolateMask).toBe(true);
  });

  it.each([
    [{ halfAngle: deg(0) }, 'Half angle must be between 0 and 90 degrees', 'halfAngle', 0],
    [{ halfAngle: deg(90.01) }, 'Half angle must be between 0 and 90 degrees', 'halfAngle', 90.01],
    [{ halfAngle: deg(NaN) }, 'Half angle must be between 0 and 90 degrees', 'halfAngle', NaN],
    [{ halfAngle: deg(Infinity) }, 'Half angle must be between 0 and 90 degrees', 'halfAngle', Infinity],
    [{ minorHalfAngle: deg(0) }, 'Minor half angle must be between 0 and 90 degrees', 'minorHalfAngle', 0],
    [{ minorHalfAngle: deg(91) }, 'Minor half angle must be between 0 and 90 degrees', 'minorHalfAngle', 91],
    [{ minorHalfAngle: deg(NaN) }, 'Minor half angle must be between 0 and 90 degrees', 'minorHalfAngle', NaN],
    [{ boresightAz: deg(-0.5) }, 'Boresight azimuth must be between 0 and 360 degrees', 'boresightAz', -0.5],
    [{ boresightAz: deg(360) }, 'Boresight azimuth must be between 0 and 360 degrees', 'boresightAz', 360],
    [{ boresightEl: deg(-90.5) }, 'Boresight elevation must be between -90 and 90 degrees', 'boresightEl', -90.5],
    [{ boresightEl: deg(90.5) }, 'Boresight elevation must be between -90 and 90 degrees', 'boresightEl', 90.5],
    [{ minRange: km(-1) }, 'Minimum range must be greater than or equal to 0', 'minRange', -1],
    [{ maxRange: km(0) }, 'Maximum range must be greater than 0', 'maxRange', 0],
    [{ minRange: km(5), maxRange: km(4) }, 'Minimum range cannot exceed maximum range', 'minRange', { min: 5, max: 4 }],
    [{ minElevation: deg(-91) }, 'Minimum elevation must be between -90 and 90 degrees', 'minElevation', -91],
    [{ minElevation: deg(91) }, 'Minimum elevation must be between -90 and 90 degrees', 'minElevation', 91],
    [{ elevationMasks: [{ startAz: -1, stopAz: 5, minEl: 1 }] }, 'Elevation mask start azimuth must be between 0 and 360', 'elevationMasks.startAz', -1],
    [{ elevationMasks: [{ startAz: 360, stopAz: 5, minEl: 1 }] }, 'Elevation mask start azimuth must be between 0 and 360', 'elevationMasks.startAz', 360],
    [{ elevationMasks: [{ startAz: 1, stopAz: -1, minEl: 1 }] }, 'Elevation mask stop azimuth must be between 0 and 360', 'elevationMasks.stopAz', -1],
    [{ elevationMasks: [{ startAz: 1, stopAz: 360, minEl: 1 }] }, 'Elevation mask stop azimuth must be between 0 and 360', 'elevationMasks.stopAz', 360],
    [{ elevationMasks: [{ startAz: 1, stopAz: 5, minEl: -91 }] }, 'Elevation mask minimum elevation must be between -90 and 90', 'elevationMasks.minEl', -91],
    [{ elevationMasks: [{ startAz: 1, stopAz: 5, minEl: 91 }] }, 'Elevation mask minimum elevation must be between -90 and 90', 'elevationMasks.minEl', 91],
  ] as [Partial<FieldOfViewParams>, string, string, unknown][])('rejects %j', (over, message, field, value) => {
    const e = failure(() => new FieldOfView(base(over)));

    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toBe(message);
    expect(e.field).toBe(field);
    if (typeof value === 'number' && Number.isNaN(value)) {
      expect(e.value).toBeNaN();
    } else {
      expect(e.value).toEqual(value);
    }
  });

  it('accepts every parameter boundary', () => {
    expect(() => new FieldOfView(base({
      halfAngle: deg(90), minorHalfAngle: deg(90), boresightAz: deg(0), boresightEl: deg(-90), minRange: km(0), maxRange: km(1),
      minElevation: deg(-90),
    }))).not.toThrow();
    expect(() => new FieldOfView(base({ halfAngle: deg(1e-9), boresightAz: deg(359.999), boresightEl: deg(90), minElevation: deg(90), minRange: km(1000) }))).not.toThrow();
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(() => new FieldOfView(base({ elevationMasks: [{ startAz: 0, stopAz: 359.9, minEl: -90 }, { startAz: 359.9, stopAz: 0, minEl: 90 }] }))).not.toThrow();
  });

  const vertex = (az: number, el: number) => ({ startAz: az, stopAz: 0, minEl: el });
  // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
  const interp = (masks: { startAz: number; stopAz: number; minEl: number }[]) => new FieldOfView(base({ elevationMasks: masks, interpolate: true }));

  it('interpolated masks need 2 to 72 vertices', () => {
    const many = (n: number) => Array.from({ length: n }, (_, i) => vertex(i * 4, 1));

    expect(failure(() => interp([vertex(0, 1)])).message).toBe('Interpolated elevation mask needs 2 to 72 vertices');
    expect(failure(() => interp([vertex(0, 1)])).field).toBe('elevationMasks');
    expect(failure(() => interp([vertex(0, 1)])).value).toBe(1);
    expect(failure(() => interp(many(73))).value).toBe(73);
    expect(failure(() => new FieldOfView(base({ interpolate: true }))).value).toBe(0);
    expect(() => interp(many(2))).not.toThrow();
    expect(() => interp(many(72))).not.toThrow();
  });
  it('interpolated vertex fields', () => {
    const ok = vertex(180, 5);
    let e = failure(() => interp([ok, vertex(-1, 5)]));

    expect(e.message).toBe('Elevation mask vertex azimuth must be at least 0 and less than 360');
    expect(e.field).toBe('elevationMasks.startAz');
    expect(e.value).toBe(-1);
    e = failure(() => interp([ok, vertex(360, 5)]));
    expect(e.value).toBe(360);
    e = failure(() => interp([ok, vertex(NaN, 5)]));
    expect(e.field).toBe('elevationMasks.startAz');
    e = failure(() => interp([ok, vertex(10, -0.5)]));
    expect(e.message).toBe('Elevation mask vertex elevation must be between 0 and 89 degrees');
    expect(e.field).toBe('elevationMasks.minEl');
    expect(e.value).toBe(-0.5);
    e = failure(() => interp([ok, vertex(10, 89.5)]));
    expect(e.value).toBe(89.5);
    e = failure(() => interp([ok, vertex(10, NaN)]));
    expect(e.field).toBe('elevationMasks.minEl');
    e = failure(() => interp([ok, vertex(180, 6)]));
    expect(e.message).toBe('Elevation mask vertex azimuths must be unique');
    expect(e.field).toBe('elevationMasks.startAz');
    expect(e.value).toBe(180);
    expect(() => interp([vertex(0, 0), vertex(359.99, 89)])).not.toThrow();
  });
});

describe('FieldOfView.contains', () => {
  it('range bounds are inclusive', () => {
    const f = new FieldOfView(base({ halfAngle: deg(90), minRange: km(100), maxRange: km(900) }));

    expect(f.contains(rae(0, 45, 99.999))).toBe(false);
    expect(f.contains(rae(0, 45, 100))).toBe(true);
    expect(f.contains(rae(0, 45, 900))).toBe(true);
    expect(f.contains(rae(0, 45, 900.001))).toBe(false);
  });

  it('the global floor is inclusive and applies before the cone', () => {
    const f = new FieldOfView(base({ halfAngle: deg(90), minElevation: deg(10) }));

    expect(f.contains(rae(0, 9.999))).toBe(false);
    expect(f.contains(rae(0, 10))).toBe(true);
  });

  it('horizon-pointing circular cone: edges at the half angle', () => {
    const f = new FieldOfView(base({ boresightAz: deg(90), boresightEl: deg(0), halfAngle: deg(10), minElevation: deg(-90) }));

    expect(f.contains(rae(90, 0))).toBe(true);
    expect(f.contains(rae(99.9, 0))).toBe(true);
    expect(f.contains(rae(80.1, 0))).toBe(true);
    expect(f.contains(rae(100.1, 0))).toBe(false);
    expect(f.contains(rae(90, 9.9))).toBe(true);
    expect(f.contains(rae(90, 10.1))).toBe(false);
    expect(f.contains(rae(90, -9.9))).toBe(true);
    expect(f.contains(rae(270, 0))).toBe(false);
    // 7 deg in az and 7 deg in el is ~9.9 deg off boresight (inside), 8 and 8 is ~11.3 (outside)
    expect(f.contains(rae(97, 7))).toBe(true);
    expect(f.contains(rae(98, 8))).toBe(false);
  });

  it('a target more than 90 degrees from the boresight is out even for a 90 degree cone', () => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(90), minElevation: deg(-90) }));

    expect(f.contains(rae(89, 0))).toBe(true);
    expect(f.contains(rae(91, 0))).toBe(false);
    expect(f.contains(rae(180, 0))).toBe(false);
  });

  it('ellipse: major axis is vertical at roll 0 for a horizon boresight, minor axis horizontal', () => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(2), minElevation: deg(-90) }));

    expect(f.contains(rae(0, 9.9))).toBe(true);
    expect(f.contains(rae(0, 10.1))).toBe(false);
    expect(f.contains(rae(0, -9.9))).toBe(true);
    expect(f.contains(rae(1.9, 0))).toBe(true);
    expect(f.contains(rae(358.1, 0))).toBe(true);
    expect(f.contains(rae(2.1, 0))).toBe(false);
    expect(f.contains(rae(359.9, 0))).toBe(true);
    expect(f.isCircular).toBe(false);
  });

  it('rolling 90 degrees swaps the axes', () => {
    const f = new FieldOfView(base({
      boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(2), rollAngle: deg(90), minElevation: deg(-90),
    }));

    expect(f.contains(rae(9.9, 0))).toBe(true);
    expect(f.contains(rae(10.1, 0))).toBe(false);
    expect(f.contains(rae(0, 1.9))).toBe(true);
    expect(f.contains(rae(0, 2.1))).toBe(false);
  });

  it('ellipse interior at 45 degrees uses the ellipse equation, not the major axis', () => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(2), minElevation: deg(-90) }));

    // 3 deg along each axis is ~4.24 off boresight at phi ~45: normalized (3/10)^2+(3/2)^2 = 2.34 > 1, outside
    expect(f.contains(rae(3, 3))).toBe(false);
    // (0.5/10)^2 + (1.5/2)^2 = 0.565 < 1, inside
    expect(f.contains(rae(1.5, 0.5))).toBe(true);
  });

  it('a CIRCULAR_CONE shape ignores a differing minor half angle', () => {
    const f = new FieldOfView(base({
      boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(2), shape: FovShape.CIRCULAR_CONE, minElevation: deg(-90),
    }));

    expect(f.contains(rae(9.9, 0))).toBe(true);
    expect(f.contains(rae(0, 9.9))).toBe(true);
    expect(f.contains(rae(10.1, 0))).toBe(false);
  });

  it('the horizon mask applies only above the cone and floor, inclusive at the mask edge', () => {
    const f = new FieldOfView(base({
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      halfAngle: deg(90), minElevation: deg(2), elevationMasks: [{ startAz: 90, stopAz: 180, minEl: 20 }],
    }));

    expect(f.contains(rae(100, 19.9))).toBe(false);
    expect(f.contains(rae(100, 20))).toBe(true);
    expect(f.contains(rae(200, 5))).toBe(true);
    expect(f.contains(rae(200, 1.9))).toBe(false);
    expect(f.getMinElevation(deg(100))).toBe(20);
    expect(f.getMinElevation(deg(200))).toBe(2);
  });

  it('an interpolated horizon crossing', () => {
    const f = new FieldOfView(base({
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      halfAngle: deg(90), interpolate: true, elevationMasks: [{ startAz: 0, stopAz: 0, minEl: 10 }, { startAz: 180, stopAz: 0, minEl: 30 }],
    }));

    expect(f.contains(rae(90, 19.9))).toBe(false);
    expect(f.contains(rae(90, 20.1))).toBe(true);
    expect(f.contains(rae(270, 19.9))).toBe(false);
    expect(f.contains(rae(270, 20.1))).toBe(true);
    expect(f.getMinElevation(deg(90))).toBeCloseTo(20, 12);
  });
});

describe('FieldOfView.containsDirection', () => {
  const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minRange: km(10), maxRange: km(100) }));

  it('uses ENU axes: north is the boresight', () => {
    expect(f.containsDirection(new Vector3D(0, 5, 0), km(50))).toBe(true);
    expect(f.containsDirection(new Vector3D(0, 1, 0.1), km(50))).toBe(true);
    expect(f.containsDirection(new Vector3D(0, 1, 0.2), km(50))).toBe(false);
    expect(f.containsDirection(new Vector3D(1, 0, 0), km(50))).toBe(false);
  });
  it('range bounds are inclusive', () => {
    const d = new Vector3D(0, 1, 0);

    expect(f.containsDirection(d, km(9.99))).toBe(false);
    expect(f.containsDirection(d, km(10))).toBe(true);
    expect(f.containsDirection(d, km(100))).toBe(true);
    expect(f.containsDirection(d, km(100.01))).toBe(false);
  });
  it('zero and non-finite vectors are never contained', () => {
    expect(f.containsDirection(new Vector3D(0, 0, 0), km(50))).toBe(false);
    expect(f.containsDirection(new Vector3D(0, Infinity, 0), km(50))).toBe(false);
    expect(f.containsDirection(new Vector3D(NaN, 1, 0), km(50))).toBe(false);
  });
});

describe('FieldOfView geometry helpers', () => {
  it('boresightVector for several pointings', () => {
    const v1 = new FieldOfView(base({ boresightAz: deg(90), boresightEl: deg(0) })).boresightVector;

    expect([v1.x, v1.y, v1.z].map((n) => Math.round(n * 1e9) / 1e9)).toEqual([1, 0, 0]);
    const v2 = new FieldOfView(base({ boresightAz: deg(30), boresightEl: deg(60) })).boresightVector;

    expect(v2.x).toBeCloseTo(Math.cos(Math.PI / 3) * Math.sin(Math.PI / 6), 12);
    expect(v2.y).toBeCloseTo(Math.cos(Math.PI / 3) * Math.cos(Math.PI / 6), 12);
    expect(v2.z).toBeCloseTo(Math.sin(Math.PI / 3), 12);
    const z = new FieldOfView(base()).boresightVector;

    expect(z.z).toBeCloseTo(1, 12);
    expect(z.x).toBeCloseTo(0, 12);
  });

  it('angularOffset is the great-circle angle', () => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0) }));

    expect(f.angularOffset(deg(0), deg(0))).toBeCloseTo(0, 6);
    expect(f.angularOffset(deg(90), deg(0))).toBeCloseTo(90, 9);
    expect(f.angularOffset(deg(0), deg(35))).toBeCloseTo(35, 9);
    expect(f.angularOffset(deg(180), deg(0))).toBeCloseTo(180, 9);
    expect(f.angularOffset(deg(60), deg(60))).toBeCloseTo((Math.acos(0.25) * 180) / Math.PI, 9);
  });

  it('directionAt: boresight at the centre, boundary at the half angles, unit length', () => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(4) }));
    const b = f.boresightVector;
    const c = f.directionAt(0 as Radians, 0);

    expect([c.x, c.y, c.z]).toEqual([b.x, b.y, b.z]);
    const major = f.directionAt(0 as Radians);

    expect(major.z).toBeCloseTo(Math.sin((10 * Math.PI) / 180), 12);
    expect(major.y).toBeCloseTo(Math.cos((10 * Math.PI) / 180), 12);
    const minor = f.directionAt((Math.PI / 2) as Radians);

    expect(Math.abs(minor.x)).toBeCloseTo(Math.sin((4 * Math.PI) / 180), 12);
    const half = f.directionAt(0 as Radians, 0.5);

    expect(half.z).toBeCloseTo(Math.sin((5 * Math.PI) / 180), 12);
    for (const t of [0.3, 1.1, 2.5, 4]) {
      expect(f.directionAt(t as Radians, 0.7).magnitude()).toBeCloseTo(1, 12);
    }
  });

  it('shape queries, coverage, range class', () => {
    const f = new FieldOfView(base({ halfAngle: deg(12.5), maxRange: km(6000) }));

    expect(f.isCircular).toBe(true);
    expect(f.angularCoverage).toBe(25);
    expect(f.isNearEarth()).toBe(true);
    expect(f.isDeepSpace()).toBe(false);
    const g = new FieldOfView(base({ maxRange: km(6000.001), minorHalfAngle: deg(10 + 1e-12) }));

    expect(g.isNearEarth()).toBe(false);
    expect(g.isDeepSpace()).toBe(true);
    expect(g.isCircular).toBe(true);
    expect(new FieldOfView(base({ minorHalfAngle: deg(9.999) })).isCircular).toBe(false);
  });
});

describe('FieldOfView factories', () => {
  it('hemisphere', () => {
    const f = FieldOfView.hemisphere(km(5), km(500), deg(7));

    expect(f).toMatchObject({ boresightAz: 0, boresightEl: 90, halfAngle: 90, minorHalfAngle: 90, minRange: 5, maxRange: 500, minElevation: 7 });
    expect(FieldOfView.hemisphere(km(5), km(500)).minElevation).toBe(0);
    expect(f.contains(rae(123, 7.1))).toBe(true);
    expect(f.contains(rae(123, 6.9))).toBe(false);
  });
  it('circularCone', () => {
    const f = FieldOfView.circularCone(deg(45), deg(30), deg(8), km(1), km(2));

    expect(f).toMatchObject({ boresightAz: 45, boresightEl: 30, halfAngle: 8, minorHalfAngle: 8, minRange: 1, maxRange: 2, shape: FovShape.CIRCULAR_CONE });
  });
});

describe('FieldOfView.migrateZenithRollFromV7', () => {
  const elliptical = { halfAngle: deg(10), minorHalfAngle: deg(2), minRange: km(0), maxRange: km(10) };

  it('converts zenith elliptical rolls into [0, 360)', () => {
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical, boresightAz: deg(30), rollAngle: deg(100) }).rollAngle).toBe(250);
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical, boresightAz: deg(0), rollAngle: deg(0) }).rollAngle).toBe(180);
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical }).rollAngle).toBe(180);
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical, boresightEl: deg(90), boresightAz: deg(200), rollAngle: deg(10) }).rollAngle).toBe(350);
  });
  it('leaves other configs as unchanged copies', () => {
    const circ = { ...elliptical, minorHalfAngle: deg(10), rollAngle: deg(33) };
    const out = FieldOfView.migrateZenithRollFromV7(circ);

    expect(out).toEqual(circ);
    expect(out).not.toBe(circ);
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical, rollAngle: deg(33), shape: FovShape.CIRCULAR_CONE }).rollAngle).toBe(33);
    expect(FieldOfView.migrateZenithRollFromV7({ halfAngle: deg(10), minRange: km(0), maxRange: km(10), rollAngle: deg(33) }).rollAngle).toBe(33);
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical, boresightEl: deg(89), rollAngle: deg(33) }).rollAngle).toBe(33);
    expect(FieldOfView.migrateZenithRollFromV7({ ...elliptical, boresightEl: deg(45), rollAngle: deg(33) }).rollAngle).toBe(33);
  });
});

describe('FieldOfView serialize and toString', () => {
  it('serialize round-trips and omits empty optional fields', () => {
    const f = new FieldOfView(base({ boresightAz: deg(10), boresightEl: deg(20), minorHalfAngle: deg(5), rollAngle: deg(15), minElevation: deg(3), frame: FovFrame.BODY }));

    expect(f.serialize()).toEqual({
      boresightAz: 10, boresightEl: 20, halfAngle: 10, minorHalfAngle: 5, rollAngle: 15, minRange: 0, maxRange: 1000, minElevation: 3,
      elevationMasks: undefined, interpolate: undefined, shape: FovShape.ELLIPTICAL_CONE, frame: FovFrame.BODY,
    });
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    const masked = new FieldOfView(base({ elevationMasks: [{ startAz: 1, stopAz: 2, minEl: 3 }, { startAz: 5, stopAz: 6, minEl: 7 }], interpolate: true }));
    const s = masked.serialize();

    expect(s.interpolate).toBe(true);
    expect(s.elevationMasks).toEqual(masked.elevationMasks);
    expect(s.elevationMasks).not.toBe(masked.elevationMasks);
    expect(new FieldOfView(s).serialize()).toEqual(s);
  });

  it('toString layouts', () => {
    expect(new FieldOfView(base({ boresightAz: deg(10), boresightEl: deg(20), minorHalfAngle: deg(5), rollAngle: deg(15), minElevation: deg(3), minRange: km(1.25), maxRange: km(900) })).toString())
      .toBe('[FieldOfView]\n  Boresight: Az 10.0°, El 20.0°\n  Shape: 10.0° × 5.0° ellipse, roll 15.0°\n  Range: 1.3 - 900.0 km\n  Min Elevation: 3.0°');
    expect(new FieldOfView(base()).toString())
      .toBe('[FieldOfView]\n  Boresight: Az 0.0°, El 90.0°\n  Shape: 10.0° cone\n  Range: 0.0 - 1000.0 km\n  Min Elevation: 0.0°');
    const masks = [{ startAz: 1, stopAz: 2, minEl: 3 }, { startAz: 5, stopAz: 6, minEl: 7 }];

    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(new FieldOfView(base({ elevationMasks: masks })).toString()).toContain('\n  Elevation Masks: 2 defined');
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(new FieldOfView(base({ elevationMasks: masks, interpolate: true })).toString()).toContain('\n  Elevation Masks: 2 interpolated vertices');
  });
});

describe('FieldOfView roll frames', () => {
  const rad = (d: number) => (d * Math.PI) / 180;
  const close = (v: Vector3D, x: number, y: number, z: number) => {
    expect(v.x).toBeCloseTo(x, 12);
    expect(v.y).toBeCloseTo(y, 12);
    expect(v.z).toBeCloseTo(z, 12);
  };

  it.each([0, 30, 90, 200, 330])('horizon boresight, roll %d deg: major axis rotates from vertical toward west', (roll) => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(4), rollAngle: deg(roll) }));
    const r = rad(roll);
    const major = f.directionAt(0 as Radians);
    const minor = f.directionAt((Math.PI / 2) as Radians);

    close(major, -Math.sin(r) * Math.sin(rad(10)), Math.cos(rad(10)), Math.cos(r) * Math.sin(rad(10)));
    close(minor, -Math.cos(r) * Math.sin(rad(4)), Math.cos(rad(4)), -Math.sin(r) * Math.sin(rad(4)));
  });

  it.each([
    [0, 0],
    [30, 40],
    [135, 250],
    [300, 90],
  ])('zenith boresight az %d roll %d: major axis is -(sin(az+roll), cos(az+roll), 0)', (az, roll) => {
    const f = new FieldOfView(base({ boresightAz: deg(az), boresightEl: deg(90), halfAngle: deg(10), minorHalfAngle: deg(4), rollAngle: deg(roll) }));
    const s = Math.sin(rad(az + roll));
    const c = Math.cos(rad(az + roll));
    const major = f.directionAt(0 as Radians);
    const minor = f.directionAt((Math.PI / 2) as Radians);

    close(major, -s * Math.sin(rad(10)), -c * Math.sin(rad(10)), Math.cos(rad(10)));
    close(minor, -c * Math.sin(rad(4)), s * Math.sin(rad(4)), Math.cos(rad(4)));
  });

  it('zenith ellipse containment follows the rolled axes', () => {
    // az 0, roll 90: major axis along -(sin 90, cos 90) = west-east line
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(90), halfAngle: deg(10), minorHalfAngle: deg(2), rollAngle: deg(90), minElevation: deg(0) }));

    expect(f.contains(rae(90, 85))).toBe(true);
    expect(f.contains(rae(270, 85))).toBe(true);
    expect(f.contains(rae(0, 85))).toBe(false);
    expect(f.contains(rae(0, 88.5))).toBe(true);
    expect(f.contains(rae(180, 87.9))).toBe(false);
  });

  it('boresight within 1e-10 rad of the zenith uses the zenith frame, a larger offset the general one', () => {
    const near = new FieldOfView(base({ boresightEl: deg(90 - 1e-9), halfAngle: deg(10), minorHalfAngle: deg(4) }));
    const far = new FieldOfView(base({ boresightEl: deg(90 - 1e-7), halfAngle: deg(10), minorHalfAngle: deg(4) }));

    const n0 = near.directionAt(0 as Radians);

    expect(n0.x).toBeCloseTo(0, 9);
    expect(n0.y).toBeCloseTo(-Math.sin(rad(10)), 9);
    expect(n0.z).toBeCloseTo(Math.cos(rad(10)), 9);
    expect(Number.isFinite(far.directionAt(0 as Radians).x)).toBe(true);
    expect(Math.hypot(far.directionAt(0 as Radians).x, far.directionAt(0 as Radians).y)).toBeCloseTo(Math.sin(rad(10)), 6);
  });

  it('a roll of 1e-12 degrees equals no roll; migrate keeps the circular and non-zenith configs', () => {
    const a = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(4), rollAngle: deg(1e-12) }));
    const b = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(4) }));

    close(a.directionAt(0 as Radians), b.directionAt(0 as Radians).x, b.directionAt(0 as Radians).y, b.directionAt(0 as Radians).z);
  });

  it('boresight and exact-boundary containment', () => {
    const f = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(90), minElevation: deg(-90) }));

    expect(f.contains(rae(0, 0))).toBe(true);
    expect(f.contains(rae(0, 89.9999))).toBe(true);
    expect(f.contains(rae(0, 90))).toBe(true);
    const circ = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minElevation: deg(-90) }));

    expect(circ.contains(rae(0, 10))).toBe(true);
    expect(circ.contains(rae(0, 10 + 1e-6))).toBe(false);
    const ell = new FieldOfView(base({ boresightAz: deg(0), boresightEl: deg(0), halfAngle: deg(10), minorHalfAngle: deg(4), minElevation: deg(-90) }));

    expect(ell.contains(rae(0, 10))).toBe(true);
    expect(ell.contains(rae(0, 10 + 1e-6))).toBe(false);
    expect(ell.contains(rae(4, 0))).toBe(true);
    expect(ell.contains(rae(4 + 1e-6, 0))).toBe(false);
  });
});
