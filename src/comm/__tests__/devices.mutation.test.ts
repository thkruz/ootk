/* eslint-disable max-classes-per-file */
/**
 * Round-2 mutation tests for Transmitter, Receiver and CommunicationDevice (validation contracts,
 * dB arithmetic, boundaries, visibility, serialization, formatting).
 */
import { vi } from 'vitest';
import { Antenna, Decibels, Degrees, GroundStation, Hertz, Kilometers, Receiver, Transmitter, ValidationError, Watts } from '../../main';
import { CommDeviceType } from '../CommTypes';
import { llaRad2ecef } from '../../transforms/transforms';

const DATE = new Date('2024-03-01T12:00:00Z');
const DEG = Math.PI / 180;

type Vec = { x: number; y: number; z: number };
const spaceStub = (j2000: Vec, ecef: Vec, name = 'sat') => ({ id: 99, name, toJ2000: () => ({ position: j2000 }), ecef: () => ecef }) as never;
const geoEcef = (latDeg: number, lonDeg: number, altKm: number): Vec => llaRad2ecef({ lat: latDeg * DEG, lon: lonDeg * DEG, alt: altKm } as never);
const gs = (lat: number, lon: number, alt = 0, name = 'gs') => new GroundStation({ lat: lat as Degrees, lon: lon as Degrees, alt: alt as Kilometers, name });

const mkTx = (o: Record<string, unknown> = {}): Transmitter =>
  new Transmitter({ id: 1, name: 'tx', frequency: 4e9 as Hertz, power: 10 as Watts, bandwidth: 36e6 as Hertz, antenna: new Antenna({ gain: 20 as Decibels }), ...o });
const mkRx = (o: Record<string, unknown> = {}): Receiver =>
  new Receiver({ id: 2, name: 'rx', frequency: 4e9 as Hertz, bandwidth: 36e6 as Hertz, noiseFigure: 3 as Decibels, minimumSnr: 6 as Decibels, antenna: new Antenna({ gain: 30 as Decibels }), ...o });

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('Receiver validation and dB arithmetic', () => {
  it('names field and value in every constructor error', () => {
    const f = thrown(() => mkRx({ frequency: 0 }));

    expect(f.field).toBe('frequency');
    expect(f.message).toBe('Receiver frequency must be positive');
    expect(f.value).toBe(0);
    const b = thrown(() => mkRx({ bandwidth: 0 }));

    expect(b.field).toBe('bandwidth');
    expect(b.message).toBe('Receiver bandwidth must be positive');
    const n = thrown(() => mkRx({ noiseFigure: -0.5 }));

    expect(n.field).toBe('noiseFigure');
    expect(n.message).toBe('Receiver noise figure must be non-negative');
    expect(n.value).toBe(-0.5);
    expect(thrown(() => mkRx({ frequency: -1 })).field).toBe('frequency');
    expect(thrown(() => mkRx({ bandwidth: -1 })).field).toBe('bandwidth');
  });

  it('noise floor is -204 dBW/Hz + 10 log10(B) + NF (1 MHz, 3 dB -> -141 dBW)', () => {
    const rx = mkRx({ bandwidth: 1e6, noiseFigure: 3 });

    expect(rx.noiseFloor).toBeCloseTo(-204 + 60 + 3, 9);
    expect(mkRx({ bandwidth: 1e3, noiseFigure: 0 }).noiseFloor).toBeCloseTo(-204 + 30, 9);
  });

  it('system temperature is 290 K * 10^(NF/10) and G/T is G - 10 log10(Tsys)', () => {
    const rx = mkRx({ noiseFigure: 3, antenna: new Antenna({ gain: 30 as Decibels }) });
    // 290 * 10^0.3 = 290 * 1.995262 = 578.626 K

    expect(rx.systemTemperature).toBeCloseTo(578.626, 2);
    // 30 - 10 log10(578.626) = 30 - 27.6240 = 2.376 dB/K
    expect(rx.gOverT).toBeCloseTo(2.376, 3);
    expect(mkRx({ noiseFigure: 0 }).systemTemperature).toBe(290);
  });

  it('defaults line loss to zero and copies it on clone', () => {
    expect(mkRx().lineLoss).toBe(0);
    const rx = mkRx({ lineLoss: 1.5, metadata: { a: 1 } });
    const c = rx.clone();

    expect(c).not.toBe(rx);
    expect(c.lineLoss).toBe(1.5);
    expect(c.id).toBe(2);
    expect(c.name).toBe('rx');
    expect(c.minimumSnr).toBe(6);
    expect(c.noiseFigure).toBe(3);
    expect(c.frequency).toBe(4e9);
    expect(c.bandwidth).toBe(36e6);
    expect(c.antenna).not.toBe(rx.antenna);
    expect(c.antenna.gain).toBe(30);
    expect(c.metadata).toEqual({ a: 1 });
    expect(c.metadata).not.toBe(rx.metadata);
    expect(mkRx().clone().metadata).toBeUndefined();
  });

  it('frequency compatibility is inclusive at half the bandwidth', () => {
    const rx = mkRx({ frequency: 4e9, bandwidth: 36e6 });

    expect(rx.isFrequencyCompatible(mkTx({ frequency: 4e9 + 18e6 }))).toBe(true);
    expect(rx.isFrequencyCompatible(mkTx({ frequency: 4e9 - 18e6 }))).toBe(true);
    expect(rx.isFrequencyCompatible(mkTx({ frequency: 4e9 + 18e6 + 1 }))).toBe(false);
    expect(rx.isFrequencyCompatible(mkTx({ frequency: 4e9 - 18e6 - 1 }))).toBe(false);
  });

  it('serializes and deserializes every field including line loss and metadata', () => {
    const rx = mkRx({ lineLoss: 2.25, metadata: { site: 'x' } });
    const s = rx.serialize();

    expect(s).toMatchObject({ type: 'Receiver', id: 2, name: 'rx', deviceType: CommDeviceType.RECEIVER, frequency: 4e9, bandwidth: 36e6, noiseFigure: 3, minimumSnr: 6, lineLoss: 2.25, metadata: { site: 'x' } });
    expect(s.parentId).toBeUndefined();
    const back = Receiver.deserialize(s as unknown as Record<string, unknown>);

    expect(back.lineLoss).toBe(2.25);
    expect(back.minimumSnr).toBe(6);
    expect(back.noiseFigure).toBe(3);
    expect(back.antenna.gain).toBe(30);
    expect(back.metadata).toEqual({ site: 'x' });
    expect(back.id).toBe(2);
  });

  it('toString includes the line loss and parent only when set', () => {
    const rx = mkRx();

    expect(rx.toString()).not.toContain('Line Loss');
    expect(rx.toString()).not.toContain('Parent');
    expect(rx.toString()).toContain('Noise Figure: 3.0 dB');
    expect(rx.toString()).toContain('Minimum SNR: 6.0 dB');
    expect(rx.toString()).toContain('Antenna Gain: 30.0 dB');
    expect(rx.toString()).toContain('G/T: 2.4 dB/K');
    expect(mkRx({ lineLoss: 0.04 }).toString()).toContain('Line Loss: 0.0 dB');
    rx.lineLoss = 1.26 as Decibels;
    rx.setParent(gs(0, 0, 0, 'Site A'));
    expect(rx.toString()).toContain('  Line Loss: 1.3 dB');
    expect(rx.toString()).toContain('  Parent: Site A');
    expect(rx.toString().split('\n')[0]).toBe('[Receiver]');
  });
});

describe('Transmitter validation and dB arithmetic', () => {
  it('names field and value in every constructor error', () => {
    const p = thrown(() => mkTx({ power: 0 }));

    expect(p.field).toBe('power');
    expect(p.message).toBe('Transmitter power must be positive');
    expect(p.value).toBe(0);
    const f = thrown(() => mkTx({ frequency: 0 }));

    expect(f.field).toBe('frequency');
    expect(f.message).toBe('Transmitter frequency must be positive');
    const b = thrown(() => mkTx({ bandwidth: 0 }));

    expect(b.field).toBe('bandwidth');
    expect(b.message).toBe('Transmitter bandwidth must be positive');
    expect(thrown(() => mkTx({ power: -3 })).field).toBe('power');
    expect(thrown(() => mkTx({ frequency: -3 })).field).toBe('frequency');
    expect(thrown(() => mkTx({ bandwidth: -3 })).field).toBe('bandwidth');
  });

  it('EIRP = 10 log10(P) + G - Lline and wavelength = c / f', () => {
    // 100 W = 20 dBW; + 25 dBi - 3 dB = 42 dBW
    expect(mkTx({ power: 100, antenna: new Antenna({ gain: 25 as Decibels }), lineLoss: 3 }).eirp).toBeCloseTo(42, 9);
    expect(mkTx({ frequency: 2.99792458e9 }).wavelength).toBeCloseTo(0.1, 12);
  });

  it('clone copies every field with an independent antenna', () => {
    const tx = mkTx({ lineLoss: 1, modulation: 'QPSK', metadata: { k: 2 } });
    const c = tx.clone();

    expect(c).not.toBe(tx);
    expect(c.lineLoss).toBe(1);
    expect(c.modulation).toBe('QPSK');
    expect(c.power).toBe(10);
    expect(c.bandwidth).toBe(36e6);
    expect(c.frequency).toBe(4e9);
    expect(c.id).toBe(1);
    expect(c.name).toBe('tx');
    expect(c.antenna).not.toBe(tx.antenna);
    expect(c.metadata).toEqual({ k: 2 });
    expect(c.metadata).not.toBe(tx.metadata);
    expect(mkTx().clone().metadata).toBeUndefined();
  });

  it('serialization round-trip keeps line loss, modulation and metadata', () => {
    const tx = mkTx({ lineLoss: 1.75, modulation: 'QPSK', metadata: { k: 2 } });
    const s = tx.serialize();

    expect(s).toMatchObject({ type: 'Transmitter', deviceType: CommDeviceType.TRANSMITTER, power: 10, lineLoss: 1.75, modulation: 'QPSK', metadata: { k: 2 } });
    const back = Transmitter.deserialize(s as unknown as Record<string, unknown>);

    expect(back.lineLoss).toBe(1.75);
    expect(back.modulation).toBe('QPSK');
    expect(back.power).toBe(10);
    expect(back.bandwidth).toBe(36e6);
    expect(back.antenna.gain).toBe(20);
    expect(back.metadata).toEqual({ k: 2 });
    expect(Transmitter.deserialize(mkTx().serialize() as unknown as Record<string, unknown>).lineLoss).toBe(0);
  });

  it('toString prints modulation, line loss and parent only when present', () => {
    const tx = mkTx();

    expect(tx.toString()).not.toContain('Modulation');
    expect(tx.toString()).not.toContain('Line Loss');
    expect(tx.toString()).not.toContain('Parent');
    expect(tx.toString()).toContain('Power: 10.0 W (10.0 dBW)');
    expect(tx.toString()).toContain('EIRP: 30.0 dBW');
    expect(tx.toString()).toContain('Frequency: 4.000 GHz');
    expect(tx.toString()).toContain('Bandwidth: 36.0 MHz');
    tx.modulation = 'QPSK' as never;
    tx.lineLoss = 0.04 as Decibels;
    expect(tx.toString()).toContain('  Modulation: QPSK');
    expect(tx.toString()).toContain('Line Loss: 0.0 dB');
    tx.setParent(gs(0, 0, 0, 'Site B'));
    expect(tx.toString()).toContain('  Parent: Site B');
    expect(tx.toString().split('\n')[0]).toBe('[Transmitter]');
  });
});

describe('link budget composition', () => {
  const ground = gs(38, -77, 0.1);
  const p = ground.toJ2000(DATE).position;
  const sat = (d: number) => spaceStub({ x: p.x + d, y: p.y, z: p.z }, geoEcef(0, 0, 35786));

  it('subtracts additional losses (explicit plus model terms) and receiver line loss', () => {
    const tx = mkTx({ power: 100, lineLoss: 1, antenna: new Antenna({ gain: 40 as Decibels }) });
    const rx = mkRx({ lineLoss: 0.5, antenna: new Antenna({ gain: 10 as Decibels }) });

    tx.setParent(ground);
    rx.setParent(sat(2000));
    const model = () => [{ name: 'model', db: 2.5 }] as never;
    const b = tx.calculateLinkBudget(rx, DATE, { losses: [{ name: 'a', db: 1 }, { name: 'b', db: 0.25 }] as never, lossModels: [model] });
    const fspl = 20 * Math.log10(2000) + 20 * Math.log10(4e9) - 87.55;

    expect(b.totalAdditionalLoss).toBeCloseTo(3.75, 12);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(b.losses.map((l) => l.db)).toEqual([1, 0.25, 2.5]);
    expect(b.receivedPower).toBeCloseTo(20 + 40 - 1 - fspl - 3.75 + 10 - 0.5, 9);
    expect(b.snr).toBeCloseTo(b.receivedPower - rx.noiseFloor, 12);
    expect(b.frequency).toBe(4e9);
    expect(b.txAntennaGain).toBe(40);
    expect(b.rxAntennaGain).toBe(10);
  });

  it('getLinkMargin is SNR minus the minimum SNR and canReceive is inclusive at zero margin', () => {
    const tx = mkTx();
    const rx = mkRx();

    tx.setParent(ground);
    rx.setParent(sat(2000));
    const snr = tx.calculateLinkBudget(rx, DATE).snr;

    expect(rx.getLinkMargin(tx, DATE)).toBeCloseTo(snr - 6, 12);
    rx.minimumSnr = snr as Decibels;
    expect(rx.canReceive(tx, DATE)).toBe(true);
    rx.minimumSnr = (snr + 1e-6) as Decibels;
    expect(rx.canReceive(tx, DATE)).toBe(false);
  });

  it('canReceive is false when the frequencies are incompatible even with a strong link', () => {
    const tx = mkTx({ frequency: 5e9 });
    const rx = mkRx({ minimumSnr: -100 });

    tx.setParent(ground);
    rx.setParent(sat(2000));
    expect(rx.canReceive(tx, DATE)).toBe(false);
  });

  it('propagation delay is distance / c', () => {
    const tx = mkTx();
    const rx = mkRx();

    tx.setParent(ground);
    rx.setParent(sat(299792.458));
    expect(tx.getPropagationDelay(rx, DATE)).toBeCloseTo(1, 6);
  });
});

describe('visibility', () => {
  const ground = gs(0, 0, 0);
  const gEcef = geoEcef(0, 0, 0);
  const tx = (): Transmitter => mkTx();
  const rx = (): Receiver => mkRx();

  it('is false without parents on either end', () => {
    const t = tx();
    const r = rx();

    expect(t.isVisible(r, DATE)).toBe(false);
    t.setParent(ground);
    expect(t.isVisible(r, DATE)).toBe(false);
    const t2 = tx();
    const r2 = rx();

    r2.setParent(ground);
    expect(t2.isVisible(r2, DATE)).toBe(false);
  });

  it('ground transmitter to space receiver needs the satellite above the local horizon (a stub is not a SpaceObject, so the reverse ordering is not testable here)', () => {
    const up = spaceStub({ x: 1, y: 0, z: 0 }, geoEcef(0, 0, 500));
    const down = spaceStub({ x: 1, y: 0, z: 0 }, geoEcef(0, 180, 500));
    const a = tx();
    const b = rx();

    a.setParent(ground);
    b.setParent(up);
    expect(a.isVisible(b, DATE)).toBe(true);
    b.setParent(down);
    expect(a.isVisible(b, DATE)).toBe(false);
    // Slightly below the horizon from the station (elevation < 0) is not visible.
    const below = spaceStub({ x: 1, y: 0, z: 0 }, { x: gEcef.x - 100, y: gEcef.y + 6000, z: gEcef.z });
    const e = tx();
    const f = rx();

    e.setParent(ground);
    f.setParent(below);
    expect(e.isVisible(f, DATE)).toBe(false);
  });

  it('ground to ground is not visible when either end sees the other below its horizon', () => {
    const a = tx();
    const b = rx();

    a.setParent(gs(0, 0, 0));
    b.setParent(gs(0, 0, 20));
    // The upper station sees the lower one straight down (elevation -90), so the pair is not visible.
    expect(a.isVisible(b, DATE)).toBe(false);
    const c = mkTx();
    const d = mkRx();

    c.setParent(gs(0, 0, 20));
    d.setParent(gs(0, 0, 0));
    expect(c.isVisible(d, DATE)).toBe(false);
  });

  it('space to space is blocked by the Earth and clear on the same side', () => {
    const r = 7000;
    const a = tx();
    const b = rx();

    a.setParent(spaceStub({ x: r, y: 0, z: 0 }, gEcef));
    b.setParent(spaceStub({ x: -r, y: 0, z: 0 }, gEcef));
    expect(a.isVisible(b, DATE)).toBe(false);
    b.setParent(spaceStub({ x: r, y: 1000, z: 0 }, gEcef));
    expect(a.isVisible(b, DATE)).toBe(true);
  });
});

describe('CommunicationDevice parent handling', () => {
  it('throws a ValidationError naming the device when no parent is assigned', () => {
    const e = thrown(() => mkTx({ name: 'Orphan' }).parent);

    expect(e.field).toBe('parent');
    expect(e.message).toBe('Communication device "Orphan" has no parent platform assigned');
    expect(e.value).toBeUndefined();
  });

  it('records the parent id in the serialized form', () => {
    const t = mkTx();

    t.setParent(gs(0, 0, 0));
    expect(t.hasParent()).toBe(true);
    expect(t.serialize().parentId).toBe(t.parent.id);
  });

  it('distance between two devices is the Euclidean J2000 separation', () => {
    const t = mkTx();
    const r = mkRx();

    t.setParent(spaceStub({ x: 1, y: 2, z: 3 }, { x: 0, y: 0, z: 0 }));
    r.setParent(spaceStub({ x: 4, y: 6, z: 15 }, { x: 0, y: 0, z: 0 }));
    // sqrt(9 + 16 + 144) = 13
    expect(t.getDistanceTo(r, DATE)).toBe(13);
    expect(r.getDistanceTo(t, DATE)).toBe(13);
  });

  it('uses a moving ground object state when the platform is one, and rejects a missing state', () => {
    const t = mkTx();
    const state = { position: { x: 1, y: 1, z: 1 } };
    const moving = { id: 5, name: 'mover', startTime: new Date(0), endTime: new Date(1e13), getJ2000: () => state, toJ2000: () => ({ position: { x: 9, y: 9, z: 9 } }) } as never;

    t.setParent(moving);
    expect(t.getJ2000(DATE)).toBe(state);
    const none = { id: 6, name: 'gone', startTime: new Date(0), endTime: new Date(1), getJ2000: () => null } as never;
    const u = mkTx();

    u.setParent(none);
    const e = thrown(() => u.getJ2000(DATE));

    expect(e.field).toBe('date');
    expect(e.message).toBe('Moving ground object has no position at this time');
    expect(e.value).toBe(DATE);
    // Only 'startTime' present is not a moving ground object.
    const half = { id: 7, name: 'half', startTime: 1, toJ2000: () => ({ position: { x: 3, y: 3, z: 3 } }), getJ2000: () => state } as never;
    const w = mkTx();

    w.setParent(half);
    expect(w.getJ2000(DATE).position).toEqual({ x: 3, y: 3, z: 3 });
  });

  it('base toString lists id, name, type and parent', () => {
    // Use a Transponder-free base: Receiver/Transmitter override, so exercise through a minimal subclass.
    class Probe extends Transmitter {
      override toString(): string {
        return Object.getPrototypeOf(Transmitter.prototype).toString.call(this);
      }
    }
    const pr = new Probe({ id: 77, name: 'probe', frequency: 1e9 as Hertz, power: 1 as Watts, bandwidth: 1e6 as Hertz, antenna: new Antenna({ gain: 0 as Decibels }) });

    expect(pr.toString()).toBe(['[Probe]', '  ID: 77', '  Name: probe', `  Type: ${CommDeviceType.TRANSMITTER}`].join('\n'));
    pr.setParent(gs(0, 0, 0, 'P'));
    expect(pr.toString()).toContain('  Parent: P');
    expect(pr.serialize().type).toBe('Probe');
  });
});

describe('missing positions and exact layout', () => {
  const ground = (): GroundStation => gs(10, 20, 0.05);
  const geo = llaRad2ecef({ lat: 0, lon: 20 * DEG, alt: 35786 } as never);
  const p0 = (): Vec => ground().toJ2000(DATE).position as unknown as Vec;
  const stubSat = (ecef: Vec | null) => ({ id: 99, name: 'sat', toJ2000: () => ({ position: { x: p0().x + 1000, y: p0().y, z: p0().z } }), ecef: () => ecef }) as never;

  class FixedGainAntenna extends Antenna {
    override getGainToward(): Decibels {
      return 7 as Decibels;
    }
  }

  it('falls back to peak antenna gain when the look geometry cannot be computed', () => {
    // Ground end whose position is unavailable.
    const g1 = ground();

    vi.spyOn(g1, 'llaAt').mockReturnValue(null as never);
    const t1 = mkTx({ antenna: new FixedGainAntenna({ gain: 20 as Decibels }) });
    const r1 = mkRx({ antenna: new FixedGainAntenna({ gain: 30 as Decibels }) });

    t1.setParent(g1);
    r1.setParent(stubSat(geo));
    const b1 = t1.calculateLinkBudget(r1, DATE);

    expect(b1.txAntennaGain).toBe(20);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(b1.geometry.tx).toBeUndefined();
    // Other end position unavailable (space stub without ECEF).
    const t2 = mkTx({ antenna: new FixedGainAntenna({ gain: 20 as Decibels }) });
    const r2 = mkRx({ antenna: new FixedGainAntenna({ gain: 30 as Decibels }) });

    t2.setParent(ground());
    r2.setParent(stubSat(null));
    const b2 = t2.calculateLinkBudget(r2, DATE);

    expect(b2.txAntennaGain).toBe(20);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(b2.geometry.tx).toBeUndefined();
    // With both available the pattern gain is used.
    const t3 = mkTx({ antenna: new FixedGainAntenna({ gain: 20 as Decibels }) });

    t3.setParent(ground());
    r2.setParent(stubSat(geo));
    const b3 = t3.calculateLinkBudget(r2, DATE);

    expect(b3.txAntennaGain).toBe(7);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(b3.geometry.tx).toBeDefined();
  });

  it('isVisible is false (not an exception) when a ground end or the satellite has no position', () => {
    const ga = ground();
    const gb = gs(10, 20.5, 0.05);

    vi.spyOn(ga, 'llaAt').mockReturnValue(null as never);
    const a = mkTx();
    const b = mkRx();

    a.setParent(ga);
    b.setParent(gb);
    expect(a.isVisible(b, DATE)).toBe(false);
    const c = mkTx();
    const d = mkRx();

    c.setParent(gb);
    d.setParent(ga);
    expect(c.isVisible(d, DATE)).toBe(false);
    // Ground to space: satellite without ECEF, and ground without LLA.
    const e = mkTx();
    const f = mkRx();

    e.setParent(ground());
    f.setParent(stubSat(null));
    expect(e.isVisible(f, DATE)).toBe(false);
    const g2 = ground();

    vi.spyOn(g2, 'llaAt').mockReturnValue(null as never);
    const h = mkTx();
    const i = mkRx();

    h.setParent(g2);
    i.setParent(stubSat(geo));
    expect(h.isVisible(i, DATE)).toBe(false);
  });

  it('Transmitter.toString has the exact layout', () => {
    expect(mkTx().toString()).toBe(
      ['[Transmitter]', '  ID: 1', '  Name: tx', '  Frequency: 4.000 GHz', '  Power: 10.0 W (10.0 dBW)', '  Bandwidth: 36.0 MHz', '  EIRP: 30.0 dBW', '  Antenna Gain: 20.0 dB'].join('\n'),
    );
  });
});
