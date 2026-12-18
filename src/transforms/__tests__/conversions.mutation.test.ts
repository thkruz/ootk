import { describe, expect, it } from 'vitest';
import { deg2rad, getDegLat, getDegLon, getRadLat, getRadLon, rad2deg } from '../conversions';
import { ValidationError } from '../../errors';
import { Degrees, Radians } from '../../types/types';

const fieldOf = (fn: () => unknown): [string | undefined, unknown] => {
  try {
    fn();
  } catch (e) {
    return [(e as ValidationError).field, (e as ValidationError).value];
  }

  return [undefined, undefined];
};

describe('conversions boundaries and exact values', () => {
  it('rad2deg/deg2rad exact references', () => {
    expect(rad2deg(Math.PI as Radians)).toBeCloseTo(180, 12);
    expect(rad2deg((Math.PI / 2) as Radians)).toBeCloseTo(90, 12);
    expect(deg2rad(180 as Degrees)).toBeCloseTo(Math.PI, 12);
    expect(deg2rad(90 as Degrees)).toBeCloseTo(Math.PI / 2, 12);
    expect(deg2rad(-45 as Degrees)).toBeCloseTo(-Math.PI / 4, 12);
    expect(rad2deg(0 as Radians)).toBe(0);
  });

  it('getDegLat accepts the poles and rejects just beyond', () => {
    expect(getDegLat((Math.PI / 2) as Radians)).toBeCloseTo(90, 12);
    expect(getDegLat((-Math.PI / 2) as Radians)).toBeCloseTo(-90, 12);
    expect(getDegLat(0 as Radians)).toBe(0);
    expect(() => getDegLat((Math.PI / 2 + 1e-9) as Radians)).toThrow(ValidationError);
    expect(() => getDegLat((-Math.PI / 2 - 1e-9) as Radians)).toThrow(ValidationError);
    expect(() => getDegLat(Math.PI as Radians)).toThrow(/Latitude radians/u);
    expect(fieldOf(() => getDegLat(2 as Radians))).toEqual(['radians', 2]);
  });

  it('getDegLon accepts the antimeridian and rejects just beyond', () => {
    expect(getDegLon(Math.PI as Radians)).toBeCloseTo(180, 12);
    expect(getDegLon(-Math.PI as Radians)).toBeCloseTo(-180, 12);
    expect(getDegLon(2 as Radians)).toBeCloseTo(114.591559026165, 9);
    expect(() => getDegLon((Math.PI + 1e-9) as Radians)).toThrow(ValidationError);
    expect(() => getDegLon((-Math.PI - 1e-9) as Radians)).toThrow(/Longitude radians/u);
    expect(fieldOf(() => getDegLon(4 as Radians))).toEqual(['radians', 4]);
  });

  it('getRadLat accepts +-90 and rejects beyond', () => {
    expect(getRadLat(90 as Degrees)).toBeCloseTo(Math.PI / 2, 12);
    expect(getRadLat(-90 as Degrees)).toBeCloseTo(-Math.PI / 2, 12);
    expect(getRadLat(45 as Degrees)).toBeCloseTo(Math.PI / 4, 12);
    expect(() => getRadLat(90.0001 as Degrees)).toThrow(ValidationError);
    expect(() => getRadLat(-90.0001 as Degrees)).toThrow(/Latitude degrees/u);
    expect(fieldOf(() => getRadLat(100 as Degrees))).toEqual(['degrees', 100]);
  });

  it('getRadLon accepts +-180 and rejects beyond', () => {
    expect(getRadLon(180 as Degrees)).toBeCloseTo(Math.PI, 12);
    expect(getRadLon(-180 as Degrees)).toBeCloseTo(-Math.PI, 12);
    expect(getRadLon(90 as Degrees)).toBeCloseTo(Math.PI / 2, 12);
    expect(() => getRadLon(180.0001 as Degrees)).toThrow(ValidationError);
    expect(() => getRadLon(-180.0001 as Degrees)).toThrow(/Longitude degrees/u);
    expect(fieldOf(() => getRadLon(200 as Degrees))).toEqual(['degrees', 200]);
  });

  it('error carries the offending value', () => {
    try {
      getRadLat(100 as Degrees);
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ValidationError);
      expect(JSON.stringify(e, Object.getOwnPropertyNames(e))).toContain('100');
    }
  });
});
