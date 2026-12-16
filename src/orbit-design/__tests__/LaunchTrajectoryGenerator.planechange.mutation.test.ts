import { J2000 } from '../../coordinate/J2000';
import { RAD2DEG } from '../../utils/constants';
import { LaunchTrajectoryConfig, LaunchTrajectoryGenerator as G } from '../LaunchTrajectoryGenerator';

const incDeg = (s: J2000): number => s.toClassicalElements().inclination * RAD2DEG;

const leo: LaunchTrajectoryConfig = {
  launchLatDeg: 28.5,
  launchLonDeg: -80.65,
  perigeeAltKm: 400,
  apogeeAltKm: 400,
  inclinationDeg: 28.5,
  direction: 'N',
  launchTime: new Date('2024-06-15T12:00:00Z'),
  orbitDurationHours: 4,
  ascentStepSec: 10,
  orbitalStepSec: 60,
};

describe('LaunchTrajectoryGenerator.generateWithPlaneChange: delegation', () => {
  it('without a plane-change request returns exactly generateWithBoundary', () => {
    const a = G.generateWithPlaneChange(leo);
    const b = G.generateWithBoundary(leo);

    expect(a.states.length).toBe(b.states.length);
    expect(a.insertionIndex).toBe(b.insertionIndex);
    expect(a.planeChangeIndex).toBeUndefined();
    expect(a.states[a.states.length - 1].position.x).toBe(b.states[b.states.length - 1].position.x);
  });

  it('a target at or above the site latitude needs no plane change (equality included)', () => {
    for (const target of [28.5, 40]) {
      const a = G.generateWithPlaneChange({ ...leo, inclinationDeg: 40 }, { targetInclinationDeg: target });
      const b = G.generateWithBoundary({ ...leo, inclinationDeg: 40 });

      expect(a.planeChangeIndex).toBeUndefined();
      expect(a.states.length).toBe(b.states.length);
    }
  });

  it('uses the absolute value of a southern site latitude as the minimum inclination', () => {
    const south = { ...leo, launchLatDeg: -28.5, launchLonDeg: 120, direction: 'S' as const };
    const same = G.generateWithPlaneChange(south, { targetInclinationDeg: 30 });

    expect(same.planeChangeIndex).toBeUndefined();
    const r = G.generateWithPlaneChange(south, { targetInclinationDeg: 10 });

    expect(r.planeChangeIndex).toBeDefined();
  });
});

describe('LaunchTrajectoryGenerator.generateWithPlaneChange: LEO direct', () => {
  const target = 10;
  const base = G.generateWithBoundary({ ...leo, orbitDurationHours: 4 });
  const r = G.generateWithPlaneChange(leo, { targetInclinationDeg: target });
  const pci = r.planeChangeIndex as number;

  it('reports the same insertion as the minimum-inclination base trajectory and no transfer end', () => {
    expect(r.insertionIndex).toBe(base.insertionIndex);
    expect(r.transferEndIndex).toBeUndefined();
    expect(pci).toBeGreaterThan(r.insertionIndex);
  });

  it('keeps the base trajectory up to the burn and then flies the target inclination', () => {
    for (const i of [0, r.insertionIndex, pci]) {
      expect(r.states[i].epoch.posix).toBe(base.states[i].epoch.posix);
      expect(r.states[i].position.x).toBe(base.states[i].position.x);
    }
    expect(incDeg(r.states[r.insertionIndex + 1])).toBeCloseTo(28.3, 0);
    expect(incDeg(r.states[pci])).toBeCloseTo(28.3, 0);
    expect(incDeg(r.states[pci + 1])).toBeCloseTo(target, 2);
    expect(incDeg(r.states[r.states.length - 1])).toBeCloseTo(target, 2);
  });

  it('truncates at the last base state at or before a node crossing', () => {
    const burnEpoch = r.states[pci + 1].epoch.posix - 60; // first post-burn state is one step after the burn
    const before = r.states[pci];

    expect(before.epoch.posix).toBeLessThanOrEqual(burnEpoch);
    expect(burnEpoch - before.epoch.posix).toBeLessThan(60);
    // at a node the position is in the equatorial plane (within one 60 s step of motion)
    expect(Math.abs(before.position.z) / before.position.magnitude()).toBeLessThan(0.04);
  });

  it('fills the corrected orbit out to the planned end (insertion + 4 h) in 60 s steps', () => {
    const ins = r.states[r.insertionIndex].epoch.posix;
    const last = r.states[r.states.length - 1].epoch.posix;

    expect(last - ins).toBeGreaterThanOrEqual(4 * 3600);
    expect(last - ins).toBeLessThan(4 * 3600 + 60 + 1e-6);
    for (let i = pci + 2; i < r.states.length; i += 7) {
      expect(r.states[i].epoch.posix - r.states[i - 1].epoch.posix).toBeCloseTo(60, 6);
    }
  });

  it('honours preferredNode and burnDelayOrbits', () => {
    const asc = G.generateWithPlaneChange(leo, { targetInclinationDeg: target, preferredNode: 'ascending' });
    const desc = G.generateWithPlaneChange(leo, { targetInclinationDeg: target, preferredNode: 'descending' });
    const posAsc = asc.states[(asc.planeChangeIndex as number)].position;
    const posDesc = desc.states[(desc.planeChangeIndex as number)].position;

    // at the ascending node the satellite moves north (vz > 0), at the descending node south
    expect(asc.states[(asc.planeChangeIndex as number)].velocity.z).toBeGreaterThan(0);
    expect(desc.states[(desc.planeChangeIndex as number)].velocity.z).toBeLessThan(0);
    expect(posAsc.magnitude()).toBeGreaterThan(6700);
    expect(posDesc.magnitude()).toBeGreaterThan(6700);

    const delayed = G.generateWithPlaneChange(leo, { targetInclinationDeg: target, preferredNode: 'ascending', burnDelayOrbits: 1 });
    const period = 2 * Math.PI * Math.sqrt((6778.137 ** 3) / 398600.4418);
    const dt = delayed.states[(delayed.planeChangeIndex as number)].epoch.posix - asc.states[(asc.planeChangeIndex as number)].epoch.posix;

    expect(dt).toBeGreaterThan(period - 61);
    expect(dt).toBeLessThan(period + 61);
  });
});

describe('LaunchTrajectoryGenerator.generateWithPlaneChange: burn beyond the base trajectory (coast)', () => {
  const cfg: LaunchTrajectoryConfig = { ...leo, orbitDurationHours: 0.5 };
  const base1h = G.generateWithBoundary({ ...cfg, orbitDurationHours: 1 });
  const r = G.generateWithPlaneChange(cfg, { targetInclinationDeg: 10, burnDelayOrbits: 2, preferredNode: 'ascending' });
  const pci = r.planeChangeIndex as number;

  it('keeps the whole base trajectory (duration clamped to at least one hour) before the coast', () => {
    const n = base1h.states.length;

    expect(pci).toBeGreaterThanOrEqual(n);
    expect(r.states[n - 1].epoch.posix).toBe(base1h.states[n - 1].epoch.posix);
    expect(r.states[n - 1].position.x).toBe(base1h.states[n - 1].position.x);
  });

  it('coasts in 60 s steps (default step when orbitalStepSec is omitted) and burns at the end of the coast', () => {
    const noStep = { ...cfg } as Partial<LaunchTrajectoryConfig>;

    delete noStep.orbitalStepSec;
    const r2 = G.generateWithPlaneChange(noStep as LaunchTrajectoryConfig, { targetInclinationDeg: 10, burnDelayOrbits: 2, preferredNode: 'ascending' });
    const n = base1h.states.length;

    expect(r2.planeChangeIndex).toBe(pci);
    for (let i = n; i <= (r2.planeChangeIndex as number); i += 11) {
      expect(r2.states[i].epoch.posix - r2.states[i - 1].epoch.posix).toBeCloseTo(60, 6);
    }
    expect(r2.states[(r2.planeChangeIndex as number) + 1].epoch.posix - r2.states[(r2.planeChangeIndex as number)].epoch.posix).toBeLessThanOrEqual(60 + 1e-6);
    expect(incDeg(r2.states[pci])).toBeCloseTo(28.3, 0);
    expect(incDeg(r2.states[pci + 1])).toBeCloseTo(10, 2);
  });

  it('flies at least one hour after the burn when the planned end has already passed', () => {
    const post = r.states.length - (pci + 1);

    expect(post).toBe(60);
  });
});

describe('LaunchTrajectoryGenerator.generateWithPlaneChange: defaults', () => {
  it('defaults to a 48 h orbit and 60 s step when the config omits them', () => {
    const cfg = { ...leo } as Partial<LaunchTrajectoryConfig>;

    delete cfg.orbitDurationHours;
    delete cfg.orbitalStepSec;
    const r = G.generateWithPlaneChange(cfg as LaunchTrajectoryConfig, { targetInclinationDeg: 10 });
    const ins = r.states[r.insertionIndex].epoch.posix;
    const last = r.states[r.states.length - 1].epoch.posix;

    expect(last - ins).toBeGreaterThanOrEqual(48 * 3600);
    expect(last - ins).toBeLessThan(48 * 3600 + 61);
  });
});

describe('LaunchTrajectoryGenerator.generateWithPlaneChange: transfer orbit (GEO)', () => {
  const geo: LaunchTrajectoryConfig = {
    ...leo, perigeeAltKm: 35786, apogeeAltKm: 35786, orbitDurationHours: 30, ascentStepSec: 10, orbitalStepSec: 300,
  };
  const r = G.generateWithPlaneChange(geo, { targetInclinationDeg: 0 });

  it('marks the circularisation boundary at the first state after the analytic transfer time', () => {
    const tei = r.transferEndIndex as number;
    const ins = r.states[r.insertionIndex];
    const { tTransfer } = G.computeGeneralizedTransfer(ins.position.magnitude(), 35786 + 6378.137, 35786 + 6378.137);
    const end = ins.epoch.posix + tTransfer;

    expect(tei).toBeGreaterThan(r.insertionIndex);
    expect(r.states[tei].epoch.posix).toBeGreaterThanOrEqual(end);
    expect(r.states[tei - 1].epoch.posix).toBeLessThan(end);
    expect(r.planeChangeIndex as number).toBeGreaterThanOrEqual(tei);
  });

  it('flies the circularised orbit at the minimum inclination and then at the target', () => {
    const tei = r.transferEndIndex as number;
    const pci = r.planeChangeIndex as number;

    expect(incDeg(r.states[tei])).toBeCloseTo(28.3, 0);
    expect(incDeg(r.states[pci])).toBeCloseTo(28.3, 0);
    expect(incDeg(r.states[pci + 1])).toBeLessThan(0.05);
    expect(r.states[pci + 1].position.magnitude()).toBeGreaterThan(42000);
    expect(r.states[pci + 1].position.magnitude()).toBeLessThan(42300);
  });
});

describe('LaunchTrajectoryGenerator.generateWithBoundary: empty ascent and LEO classification', () => {
  it('classifies apogee 1999 km / low e as LEO direct and 2000 km as a transfer (strict threshold)', () => {
    const a = G.generateWithBoundary({ ...leo, perigeeAltKm: 1999, apogeeAltKm: 1999, orbitDurationHours: 1 });
    const b = G.generateWithBoundary({ ...leo, perigeeAltKm: 2000, apogeeAltKm: 2000, orbitDurationHours: 1 });

    // direct insertion happens at the target altitude: the insertion radius is the orbit radius
    expect(a.states[a.insertionIndex].position.magnitude()).toBeGreaterThan(6378.137 + 1990);
    expect(b.states[b.insertionIndex].position.magnitude()).toBeLessThan(6378.137 + 300);
  });

  it('classifies e just under and over 0.1 (apogee below 2000 km)', () => {
    // rp = 6378.137 + 500, ra chosen so that e = 0.0999 / 0.1001
    const rp = 6378.137 + 300;
    const raFor = (e: number): number => (rp * (1 + e)) / (1 - e) - 6378.137;
    const under = G.generateWithBoundary({ ...leo, perigeeAltKm: 300, apogeeAltKm: raFor(0.0999), orbitDurationHours: 1 });
    const over = G.generateWithBoundary({ ...leo, perigeeAltKm: 300, apogeeAltKm: raFor(0.1001), orbitDurationHours: 1 });

    expect(raFor(0.1001)).toBeLessThan(2000);
    expect(under.states[under.insertionIndex].position.magnitude()).toBeGreaterThan(6378.137 + 290);
    expect(over.states[over.insertionIndex].position.magnitude()).toBeLessThan(6378.137 + 300);
  });
});
