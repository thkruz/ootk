import { ClassicalElements, DEG2RAD, Earth, EpochUTC, Kilometers, Radians, Seconds } from '../../main';
import { PlaneChangeBurn } from '../PlaneChangeBurn';

const epoch = EpochUTC.fromDateTimeString('2024-01-01T00:00:00.000Z');
const TWO_PI = 2 * Math.PI;

const make = (a: number, e: number, wDeg: number, vDeg: number) => new ClassicalElements({
  epoch,
  semimajorAxis: a as Kilometers,
  eccentricity: e,
  inclination: (40 * DEG2RAD) as Radians,
  rightAscension: (20 * DEG2RAD) as Radians,
  argPerigee: (wDeg * DEG2RAD) as Radians,
  trueAnomaly: (vDeg * DEG2RAD) as Radians,
});

/** Argument of latitude (w + nu) wrapped to [0, 2pi) at the given time. */
const latArgAt = (el: ClassicalElements, seconds: number): number => {
  const p = el.propagate(epoch.roll(seconds as Seconds));
  const u = (p.argPerigee + p.trueAnomaly) % TWO_PI;

  return u < 0 ? u + TWO_PI : u;
};

describe('PlaneChangeBurn node timing (circular, hand derived)', () => {
  const a = 7000;
  const periodSec = TWO_PI * Math.sqrt(a ** 3 / Earth.mu);

  it('time to ascending and descending node is the angular distance over mean motion', () => {
    const el = make(a, 0, 0, 45);
    const t = PlaneChangeBurn.timeToNodes(el);

    expect(t.ascending).toBeCloseTo(periodSec * (315 / 360), 3);
    expect(t.descending).toBeCloseTo(periodSec * (135 / 360), 3);
  });

  it('wraps forward when the node is behind the satellite and needs a full period when sitting on a node', () => {
    const behind = PlaneChangeBurn.timeToNodes(make(a, 0, 0, 200));

    expect(behind.ascending).toBeCloseTo(periodSec * (160 / 360), 3);
    expect(behind.descending).toBeCloseTo(periodSec * (340 / 360), 3);
    const onAsc = PlaneChangeBurn.timeToNodes(make(a, 0, 0, 0));

    expect(onAsc.ascending).toBeCloseTo(periodSec, 3);
    expect(onAsc.descending).toBeCloseTo(periodSec / 2, 3);
  });

  it('eccentric orbit: propagating by the returned time lands on the node (u = 0 or pi)', () => {
    const el = make(15000, 0.4, 70, 130);
    const t = PlaneChangeBurn.timeToNodes(el);
    const uAsc = latArgAt(el, t.ascending);
    const uDesc = latArgAt(el, t.descending);

    expect(Math.min(uAsc, TWO_PI - uAsc)).toBeLessThan(1e-6);
    expect(Math.abs(uDesc - Math.PI)).toBeLessThan(1e-6);
    expect(t.ascending).toBeGreaterThan(0);
    expect(t.descending).toBeGreaterThan(0);
  });
});

describe('PlaneChangeBurn.compute node selection and delay', () => {
  const a = 7000;
  const periodSec = TWO_PI * Math.sqrt(a ** 3 / Earth.mu);
  const target = 45 * DEG2RAD;

  it('ascending request burns at u = 0 even when the descending node is sooner', () => {
    const el = make(a, 0, 0, 100); // descending 80 deg away, ascending 260 deg away
    const r = PlaneChangeBurn.compute(el, target, 0, 'ascending');

    expect(r.nodeType).toBe('ascending');
    expect(r.burnEpoch.difference(epoch)).toBeCloseTo(periodSec * (260 / 360), 3);
  });

  it('descending request burns at u = pi even when the ascending node is sooner', () => {
    const el = make(a, 0, 0, 300); // ascending 60 deg away, descending 240 deg away
    const r = PlaneChangeBurn.compute(el, target, 0, 'descending');

    expect(r.nodeType).toBe('descending');
    expect(r.burnEpoch.difference(epoch)).toBeCloseTo(periodSec * (240 / 360), 3);
  });

  it('default (nearest) picks the descending node when it comes first', () => {
    const el = make(a, 0, 0, 100);
    const r = PlaneChangeBurn.compute(el, target);

    expect(r.nodeType).toBe('descending');
    expect(r.burnEpoch.difference(epoch)).toBeCloseTo(periodSec * (80 / 360), 3);
  });

  it('nearest picks the ascending node when it comes first', () => {
    const el = make(a, 0, 0, 300);
    const r = PlaneChangeBurn.compute(el, target, 0, 'nearest');

    expect(r.nodeType).toBe('ascending');
    expect(r.burnEpoch.difference(epoch)).toBeCloseTo(periodSec * (60 / 360), 3);
  });

  it('burn delay adds whole periods to the burn time', () => {
    const el = make(a, 0, 0, 300);
    const r0 = PlaneChangeBurn.compute(el, target, 0, 'ascending');
    const r2 = PlaneChangeBurn.compute(el, target, 2, 'ascending');

    expect(r2.burnEpoch.difference(r0.burnEpoch)).toBeCloseTo(2 * periodSec, 3);
  });

  it('eccentric burn happens on the requested node and keeps the post-burn orbit shape', () => {
    const el = make(15000, 0.4, 70, 130);
    const asc = PlaneChangeBurn.compute(el, target, 0, 'ascending');
    const desc = PlaneChangeBurn.compute(el, target, 0, 'descending');

    expect(asc.postBurnElements.inclination).toBeCloseTo(target, 12);
    const uA = (asc.postBurnElements.argPerigee + asc.postBurnElements.trueAnomaly) % TWO_PI;

    expect(Math.min(Math.abs(uA), TWO_PI - Math.abs(uA))).toBeLessThan(1e-6);
    const uD = (desc.postBurnElements.argPerigee + desc.postBurnElements.trueAnomaly) % TWO_PI;

    expect(Math.abs(uD - Math.PI)).toBeLessThan(1e-6);
    expect(asc.postBurnElements.semimajorAxis).toBeCloseTo(15000, 6);
    expect(asc.postBurnElements.eccentricity).toBeCloseTo(0.4, 9);
  });
});

describe('PlaneChangeBurn.velocityAtTrueAnomaly (vis-viva)', () => {
  const mu = Earth.mu;

  it('is sqrt(mu/a) on a circular orbit', () => {
    expect(PlaneChangeBurn.velocityAtTrueAnomaly(7000 as Kilometers, 0, 1 as Radians, mu)).toBeCloseTo(Math.sqrt(mu / 7000), 12);
  });

  it('matches the periapsis and apoapsis speeds of an eccentric orbit', () => {
    const a = 10000;
    const e = 0.5;
    const vp = PlaneChangeBurn.velocityAtTrueAnomaly(a as Kilometers, e, 0 as Radians, mu);
    const va = PlaneChangeBurn.velocityAtTrueAnomaly(a as Kilometers, e, Math.PI as Radians, mu);

    expect(vp).toBeCloseTo(Math.sqrt(mu * (2 / 5000 - 1 / a)), 12);
    expect(va).toBeCloseTo(Math.sqrt(mu * (2 / 15000 - 1 / a)), 12);
    // angular momentum conservation: rp * vp = ra * va
    expect(5000 * vp).toBeCloseTo(15000 * va, 8);
  });

  it('conserves specific energy at an arbitrary true anomaly', () => {
    const a = 12000;
    const e = 0.3;
    const nu = 1.1;
    const r = a * (1 - e * e) / (1 + e * Math.cos(nu));
    const v = PlaneChangeBurn.velocityAtTrueAnomaly(a as Kilometers, e, nu as Radians, mu);

    expect(v * v / 2 - mu / r).toBeCloseTo(-mu / (2 * a), 9);
  });
});
