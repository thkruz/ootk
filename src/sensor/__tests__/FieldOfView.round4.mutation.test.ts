import { describe, expect, it } from 'vitest';
import type { Degrees, Kilometers, Radians } from '../../types/types';
import { Vector3D } from '../../operations/Vector3D';
import { boresightFrameFromAzElRoll, FieldOfView, maskMinElevation } from '../FieldOfView';

const rad = (d: number) => (d * Math.PI) / 180 as Radians;

type V = { x: number; y: number; z: number };
const close = (v: V, x: number, y: number, z: number, digits = 10) => {
  expect(v.x).toBeCloseTo(x, digits);
  expect(v.y).toBeCloseTo(y, digits);
  expect(v.z).toBeCloseTo(z, digits);
};
const dot = (a: V, b: V) => a.x * b.x + a.y * b.y + a.z * b.z;

describe('maskMinElevation edge cases', () => {
  const mk = (startAz: number, stopAz: number, minEl: number) => ({ startAz: startAz as Degrees, stopAz: stopAz as Degrees, minEl: minEl as Degrees });

  it('step mode: a mask whose start equals its stop covers only that azimuth', () => {
    const masks = [mk(90, 90, 30)];

    expect(maskMinElevation(masks, 90, false, 5)).toBe(30);
    expect(maskMinElevation(masks, 0, false, 5)).toBe(5);
    expect(maskMinElevation(masks, 180, false, 5)).toBe(5);
    expect(maskMinElevation(masks, 91, false, 5)).toBe(5);
  });

  it('interpolated mode: a negative azimuth beyond -(last vertex) is normalised modulo 360', () => {
    const masks = [mk(0, 0, 10), mk(120, 120, 20), mk(240, 240, 30)];

    // -300 deg = 60 deg: halfway between the vertices at 0 (10) and 120 (20)
    expect(maskMinElevation(masks, -300, true, 0)).toBeCloseTo(15, 10);
    // -100 deg = 260 deg: 20/120 of the way from 240 (30) to 360=0 (10)
    expect(maskMinElevation(masks, -100, true, 0)).toBeCloseTo(30 - (20 * 20) / 120, 10);
    expect(maskMinElevation(masks, 60, true, 0)).toBeCloseTo(15, 10);
  });

  it('interpolated mode: a single vertex gives its elevation at every azimuth', () => {
    const masks = [mk(90, 90, 20)];

    for (const az of [0, 10, 90, 200, 359]) {
      expect(maskMinElevation(masks, az, true, 5)).toBeCloseTo(20, 10);
    }
    expect(maskMinElevation(masks, 10, true, 25)).toBe(25);
  });
});

describe('boresightFrameFromAzElRoll with a tilted boresight', () => {
  it('roll 0, az 0, el 35: u = (0, -sin el, cos el), v = west (-1, 0, 0), hand-derived', () => {
    const el = rad(35);
    const { b, u, v } = boresightFrameFromAzElRoll(rad(0), el, rad(0));

    close(b, 0, Math.cos(el), Math.sin(el));
    close(u, 0, -Math.sin(el), Math.cos(el));
    close(v, -1, 0, 0);
  });

  it('roll rotates u toward v by the roll angle in every component (az 50, el 35, roll 40)', () => {
    const az = rad(50);
    const el = rad(35);
    const r = rad(40);
    const base = boresightFrameFromAzElRoll(az, el, rad(0));
    const rolled = boresightFrameFromAzElRoll(az, el, r);

    close(rolled.b, base.b.x, base.b.y, base.b.z);
    close(
      rolled.u,
      Math.cos(r) * base.u.x + Math.sin(r) * base.v.x,
      Math.cos(r) * base.u.y + Math.sin(r) * base.v.y,
      Math.cos(r) * base.u.z + Math.sin(r) * base.v.z,
    );
    close(
      rolled.v,
      Math.cos(r) * base.v.x - Math.sin(r) * base.u.x,
      Math.cos(r) * base.v.y - Math.sin(r) * base.u.y,
      Math.cos(r) * base.v.z - Math.sin(r) * base.u.z,
    );
  });

  it.each([[0, 10, 20], [50, 35, 40], [200, -20, 130], [310, 60, -75]])('frame stays orthonormal and right-handed (az %d el %d roll %d)', (az, el, roll) => {
    const { b, u, v } = boresightFrameFromAzElRoll(rad(az), rad(el), rad(roll));

    expect(dot(u, u)).toBeCloseTo(1, 12);
    expect(dot(v, v)).toBeCloseTo(1, 12);
    expect(dot(b, u)).toBeCloseTo(0, 12);
    expect(dot(b, v)).toBeCloseTo(0, 12);
    expect(dot(u, v)).toBeCloseTo(0, 12);
    // u x v = b rotation-invariant orientation: sign of (u x v) . b equals that of the unrolled frame
    const cx = u.y * v.z - u.z * v.y;
    const cy = u.z * v.x - u.x * v.z;
    const cz = u.x * v.y - u.y * v.x;
    const base = boresightFrameFromAzElRoll(rad(az), rad(el), rad(0));
    const bcx = base.u.y * base.v.z - base.u.z * base.v.y;
    const bcy = base.u.z * base.v.x - base.u.x * base.v.z;
    const bcz = base.u.x * base.v.y - base.u.y * base.v.x;

    expect(cx).toBeCloseTo(bcx, 10);
    expect(cy).toBeCloseTo(bcy, 10);
    expect(cz).toBeCloseTo(bcz, 10);
  });
});

describe('boresightFrameFromAzElRoll near and at the poles', () => {
  it('zenith frame is finite and equals the limit of the general branch', () => {
    const az = rad(30);
    const roll = rad(25);
    const zen = boresightFrameFromAzElRoll(az, rad(90), roll);
    const near = boresightFrameFromAzElRoll(az, (Math.PI / 2 - 1e-7) as Radians, roll);

    for (const k of ['b', 'u', 'v'] as const) {
      expect(Number.isFinite(zen[k].x + zen[k].y + zen[k].z)).toBe(true);
      close(zen[k], near[k].x, near[k].y, near[k].z, 5);
    }
  });

  it('an elevation just above the zenith tolerance still uses the general branch and agrees with the limit', () => {
    const az = rad(-70);
    const zen = boresightFrameFromAzElRoll(az, rad(90), rad(0));
    const near = boresightFrameFromAzElRoll(az, rad(89.9), rad(0));

    close(near.u, zen.u.x, zen.u.y, zen.u.z, 2);
    close(near.v, zen.v.x, zen.v.y, zen.v.z, 2);
  });
});

describe('boresightFrameFromAzElRoll at the nadir', () => {
  it('matches the limit of the general branch (nadir is not treated like the zenith)', () => {
    const az = rad(30);
    const nadir = boresightFrameFromAzElRoll(az, rad(-90), rad(0));
    const near = boresightFrameFromAzElRoll(az, (-Math.PI / 2 + 1e-7) as Radians, rad(0));

    for (const k of ['b', 'u', 'v'] as const) {
      close(nadir[k], near[k].x, near[k].y, near[k].z, 5);
    }
  });
});

describe('FieldOfView elliptical containment with a tilted boresight', () => {
  const fov = new FieldOfView({
    halfAngle: 20 as Degrees,
    minorHalfAngle: 5 as Degrees,
    boresightAz: 50 as Degrees,
    boresightEl: 35 as Degrees,
    rollAngle: 0 as Degrees,
    minRange: 0 as Kilometers,
    maxRange: 1000 as Kilometers,
  });
  const frame = boresightFrameFromAzElRoll(rad(50), rad(35), rad(0));
  const target = (thetaDeg: number, phiDeg: number) => {
    const t = rad(thetaDeg);
    const p = rad(phiDeg);
    const ux = Math.cos(p);
    const vx = Math.sin(p);

    return new Vector3D(
      Math.cos(t) * frame.b.x + Math.sin(t) * (ux * frame.u.x + vx * frame.v.x),
      Math.cos(t) * frame.b.y + Math.sin(t) * (ux * frame.u.y + vx * frame.v.y),
      Math.cos(t) * frame.b.z + Math.sin(t) * (ux * frame.u.z + vx * frame.v.z),
    );
  };
  const inside = (theta: number, phi: number) => fov.containsDirection(target(theta, phi), 100 as Kilometers);

  it('along the major axis (u) the limit is the half angle', () => {
    expect(inside(18, 0)).toBe(true);
    expect(inside(22, 0)).toBe(false);
    expect(inside(18, 180)).toBe(true);
    expect(inside(22, 180)).toBe(false);
  });

  it('along the minor axis (v) the limit is the minor half angle', () => {
    expect(inside(4, 90)).toBe(true);
    expect(inside(6, 90)).toBe(false);
    expect(inside(4, 270)).toBe(true);
    expect(inside(6, 270)).toBe(false);
  });

  it('on the 45 degree diagonal the limit follows the ellipse equation (theta <= 6.86 deg)', () => {
    // (theta cos45 / 20)^2 + (theta sin45 / 5)^2 = 1  =>  theta = 1 / sqrt(0.5/400 + 0.5/25)
    const limit = 1 / Math.sqrt(0.5 / 400 + 0.5 / 25);

    expect(limit).toBeCloseTo(6.86, 1);
    expect(inside(limit - 0.3, 45)).toBe(true);
    expect(inside(limit + 0.3, 45)).toBe(false);
    expect(inside(limit - 0.3, 135)).toBe(true);
    expect(inside(limit + 0.3, 225)).toBe(false);
  });
});
