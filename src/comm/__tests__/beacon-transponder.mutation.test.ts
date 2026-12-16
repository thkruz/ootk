/**
 * Round-2 mutation tests for Beacon (duty-cycle windows, boundaries) and Transponder (relay budget, validation).
 */
import { Antenna, Decibels, Degrees, GroundStation, Hertz, Kilometers, Receiver, Transmitter, ValidationError, Watts } from '../../main';
import { Beacon } from '../Beacon';
import { CommDeviceType } from '../CommTypes';
import { Transponder } from '../Transponder';
import { llaRad2ecef } from '../../transforms/transforms';

const DATE_X = new Date('2024-03-01T12:00:00Z');
const EPOCH = new Date('2024-01-01T00:00:00Z');
const at = (s: number): Date => new Date(EPOCH.getTime() + s * 1000);
const mkTx = (o: Record<string, unknown> = {}): Transmitter =>
  new Transmitter({ id: 1, name: 'tx', frequency: 4e9 as Hertz, power: 10 as Watts, bandwidth: 36e6 as Hertz, antenna: new Antenna({ gain: 20 as Decibels }), ...o });
const mkRx = (o: Record<string, unknown> = {}): Receiver =>
  new Receiver({ id: 2, name: 'rx', frequency: 4e9 as Hertz, bandwidth: 36e6 as Hertz, noiseFigure: 3 as Decibels, minimumSnr: 6 as Decibels, antenna: new Antenna({ gain: 30 as Decibels }), ...o });
const gs = (lat: number, lon: number, alt = 0, name = 'gs') => new GroundStation({ lat: lat as Degrees, lon: lon as Degrees, alt: alt as Kilometers, name });

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

const mkBeacon = (o: Record<string, unknown> = {}): Beacon =>
  new Beacon({
    id: 5,
    name: 'bcn',
    frequency: 437.5e6 as Hertz,
    power: 1.5 as Watts,
    bandwidth: 25e3 as Hertz,
    antenna: new Antenna({ gain: 2 as Decibels }),
    transmitInterval: 60,
    transmitDuration: 10,
    epoch: EPOCH,
    ...o,
  });

describe('Beacon validation', () => {
  it('names field and value', () => {
    const i = thrown(() => mkBeacon({ transmitInterval: 0 }));

    expect(i.field).toBe('transmitInterval');
    expect(i.message).toBe('Beacon transmit interval must be positive');
    expect(i.value).toBe(0);
    const d = thrown(() => mkBeacon({ transmitDuration: 0 }));

    expect(d.field).toBe('transmitDuration');
    expect(d.message).toBe('Beacon transmit duration must be positive');
    const x = thrown(() => mkBeacon({ transmitDuration: 61 }));

    expect(x.field).toBe('transmitDuration');
    expect(x.message).toBe('Beacon transmit duration cannot exceed transmit interval');
    expect(x.value).toBe(61);
    expect(thrown(() => mkBeacon({ transmitInterval: -1, transmitDuration: -2 })).field).toBe('transmitInterval');
    expect(thrown(() => mkBeacon({ transmitDuration: -1 })).field).toBe('transmitDuration');
  });

  it('allows a continuous beacon (duration equals interval)', () => {
    const b = mkBeacon({ transmitDuration: 60 });

    expect(b.dutyCycle).toBe(1);
    expect(b.isTransmitting(at(59.999))).toBe(true);
    expect(b.isTransmitting(at(60))).toBe(true);
  });
});

describe('Beacon timing (interval 60 s, duration 10 s)', () => {
  const b = mkBeacon();

  it('duty cycle and device type', () => {
    expect(b.dutyCycle).toBeCloseTo(1 / 6, 12);
    expect(b.deviceType).toBe(CommDeviceType.BEACON);
  });

  it('isTransmitting at the window edges', () => {
    expect(b.isTransmitting(at(0))).toBe(true);
    expect(b.isTransmitting(at(9.999))).toBe(true);
    expect(b.isTransmitting(at(10))).toBe(false);
    expect(b.isTransmitting(at(59.999))).toBe(false);
    expect(b.isTransmitting(at(60))).toBe(true);
    expect(b.isTransmitting(at(69.999))).toBe(true);
    expect(b.isTransmitting(at(70))).toBe(false);
    expect(b.isTransmitting(at(-0.001))).toBe(false);
    expect(b.isTransmitting(at(-3))).toBe(false);
  });

  it('remaining transmit time counts down to the window end', () => {
    expect(b.getRemainingTransmitTime(at(0))).toBeCloseTo(10, 9);
    expect(b.getRemainingTransmitTime(at(3))).toBeCloseTo(7, 9);
    expect(b.getRemainingTransmitTime(at(63))).toBeCloseTo(7, 9);
    expect(b.getRemainingTransmitTime(at(10))).toBe(0);
    expect(b.getRemainingTransmitTime(at(-1))).toBe(0);
    expect(b.getRemainingTransmitTime(at(30))).toBe(0);
  });

  it('current transmission window', () => {
    const w = b.getCurrentTransmission(at(65));

    expect(w?.start.getTime()).toBe(at(60).getTime());
    expect(w?.end.getTime()).toBe(at(70).getTime());
    expect(b.getCurrentTransmission(at(0))?.start.getTime()).toBe(at(0).getTime());
    expect(b.getCurrentTransmission(at(0))?.end.getTime()).toBe(at(10).getTime());
    expect(b.getCurrentTransmission(at(9.999))).not.toBeNull();
    expect(b.getCurrentTransmission(at(10))).toBeNull();
    expect(b.getCurrentTransmission(at(75))).toBeNull();
    expect(b.getCurrentTransmission(at(-0.001))).toBeNull();
    // Window k=2 reached through the floor division, not rounding.
    expect(b.getCurrentTransmission(at(179.9))).toBeNull();
    expect(b.getCurrentTransmission(at(125))?.start.getTime()).toBe(at(120).getTime());
  });

  it('next transmission window is strictly after the date', () => {
    expect(b.getNextTransmission(at(65)).start.getTime()).toBe(at(120).getTime());
    expect(b.getNextTransmission(at(65)).end.getTime()).toBe(at(130).getTime());
    expect(b.getNextTransmission(at(0)).start.getTime()).toBe(at(60).getTime());
    expect(b.getNextTransmission(at(60)).start.getTime()).toBe(at(120).getTime());
    expect(b.getNextTransmission(at(59.999)).start.getTime()).toBe(at(60).getTime());
    expect(b.getNextTransmission(at(-100)).start.getTime()).toBe(at(0).getTime());
    expect(b.getNextTransmission(at(-0.001)).start.getTime()).toBe(at(0).getTime());
  });

  it('windows in range are clipped to the range', () => {
    const w = b.getTransmissionsInRange(at(0), at(130));

    expect(w.map((x) => [x.start.getTime(), x.end.getTime()])).toEqual([
      [at(0).getTime(), at(10).getTime()],
      [at(60).getTime(), at(70).getTime()],
      [at(120).getTime(), at(130).getTime()],
    ]);
    const clipped = b.getTransmissionsInRange(at(8), at(64));

    expect(clipped.map((x) => [x.start.getTime(), x.end.getTime()])).toEqual([
      [at(8).getTime(), at(10).getTime()],
      [at(60).getTime(), at(64).getTime()],
    ]);
    expect(b.getTransmissionsInRange(at(-100), at(5)).map((x) => [x.start.getTime(), x.end.getTime()])).toEqual([[at(0).getTime(), at(5).getTime()]]);
  });

  it('range edge cases: touching windows, empty and reversed ranges, before the epoch', () => {
    expect(b.getTransmissionCount(at(10), at(60))).toBe(0);
    expect(b.getTransmissionCount(at(10.001), at(59.999))).toBe(0);
    expect(b.getTransmissionCount(at(9.999), at(60))).toBe(1);
    expect(b.getTransmissionCount(at(10), at(60.001))).toBe(1);
    expect(b.getTransmissionCount(at(5), at(65))).toBe(2);
    expect(b.getTransmissionCount(at(0), at(130))).toBe(3);
    expect(b.getTransmissionCount(at(0), at(120))).toBe(2);
    expect(b.getTransmissionCount(at(30), at(30))).toBe(0);
    expect(b.getTransmissionCount(at(100), at(5))).toBe(0);
    expect(b.getTransmissionsInRange(at(100), at(5))).toEqual([]);
    expect(b.getTransmissionCount(at(-200), at(-100))).toBe(0);
    expect(b.getTransmissionsInRange(at(-200), at(-100))).toEqual([]);
    expect(b.getTransmissionCount(at(-100), at(5))).toBe(1);
  });

  it('caps the returned window list at 10001 entries while the count is exact', () => {
    const fast = mkBeacon({ transmitInterval: 1, transmitDuration: 1 });

    expect(fast.getTransmissionCount(at(0), at(20000))).toBe(20000);
    expect(fast.getTransmissionsInRange(at(0), at(20000))).toHaveLength(10001);
  });
});

describe('Beacon clone, serialization and formatting', () => {
  it('clone is deep for the epoch and keeps timing fields', () => {
    const b = mkBeacon({ messageFormat: 'AX.25', lineLoss: 1, modulation: 'BPSK', metadata: { z: 1 } });
    const c = b.clone();

    expect(c).toBeInstanceOf(Beacon);
    expect(c.epoch).not.toBe(b.epoch);
    expect(c.epoch.getTime()).toBe(b.epoch.getTime());
    expect(c.transmitInterval).toBe(60);
    expect(c.transmitDuration).toBe(10);
    expect(c.messageFormat).toBe('AX.25');
    expect(c.lineLoss).toBe(1);
    expect(c.modulation).toBe('BPSK');
    expect(c.power).toBe(1.5);
    expect(c.bandwidth).toBe(25e3);
    expect(c.frequency).toBe(437.5e6);
    expect(c.id).toBe(5);
    expect(c.name).toBe('bcn');
    expect(c.antenna).not.toBe(b.antenna);
    expect(c.metadata).toEqual({ z: 1 });
    expect(c.metadata).not.toBe(b.metadata);
    expect(mkBeacon().clone().metadata).toBeUndefined();
  });

  it('serializes the epoch as ISO text and round-trips', () => {
    const b = mkBeacon({ messageFormat: 'AX.25', lineLoss: 0.5, modulation: 'BPSK', metadata: { z: 1 } });
    const s = b.serialize();

    expect(s).toMatchObject({ type: 'Beacon', deviceType: CommDeviceType.BEACON, epoch: '2024-01-01T00:00:00.000Z', transmitInterval: 60, transmitDuration: 10, messageFormat: 'AX.25', power: 1.5 });
    const back = Beacon.deserialize(s as unknown as Record<string, unknown>);

    expect(back.epoch.getTime()).toBe(EPOCH.getTime());
    expect(back.transmitInterval).toBe(60);
    expect(back.transmitDuration).toBe(10);
    expect(back.messageFormat).toBe('AX.25');
    expect(back.lineLoss).toBe(0.5);
    expect(back.modulation).toBe('BPSK');
    expect(back.bandwidth).toBe(25e3);
    expect(back.frequency).toBe(437.5e6);
    expect(back.metadata).toEqual({ z: 1 });
    expect(back.id).toBe(5);
    expect(back.name).toBe('bcn');
  });

  it('toString formats MHz, watts, timing and optional parts', () => {
    const b = mkBeacon();

    expect(b.toString()).toBe(
      ['[Beacon]', '  ID: 5', '  Name: bcn', '  Frequency: 437.500 MHz', '  Power: 1.50 W', '  Interval: 60 s', '  Duration: 10 s', '  Duty Cycle: 16.7%', '  Epoch: 2024-01-01T00:00:00.000Z'].join('\n'),
    );
    const f = mkBeacon({ messageFormat: 'AX.25' });

    f.setParent(gs(0, 0, 0, 'Home'));
    expect(f.toString()).toContain('  Format: AX.25');
    expect(f.toString()).toContain('  Parent: Home');
  });
});


describe('Beacon with an epoch that is not a multiple of the interval (17 s offset)', () => {
  const E2 = new Date('2024-01-01T00:00:17Z');
  const b = mkBeacon({ epoch: E2 });
  const at2 = (sec: number): Date => new Date(E2.getTime() + sec * 1000);

  it('measures the cycle position from the epoch, not from the Unix origin', () => {
    expect(b.isTransmitting(at2(3))).toBe(true);
    expect(b.isTransmitting(at2(10))).toBe(false);
    expect(b.isTransmitting(at2(63))).toBe(true);
    expect(b.getRemainingTransmitTime(at2(3))).toBeCloseTo(7, 9);
    expect(b.getRemainingTransmitTime(at2(63))).toBeCloseTo(7, 9);
    expect(b.getRemainingTransmitTime(at2(30))).toBe(0);
  });

  it('dates just before the epoch are never transmitting and have no current window', () => {
    expect(b.getCurrentTransmission(at2(-55))).toBeNull();
    expect(b.getCurrentTransmission(at2(-1))).toBeNull();
    expect(mkBeacon().getCurrentTransmission(at(-55))).toBeNull();
    expect(mkBeacon().getRemainingTransmitTime(at(-55))).toBe(0);
  });

  it('range counting with a start inside a later cycle and with reversed or equal bounds', () => {
    const base = mkBeacon();

    expect(base.getTransmissionCount(at(125), at(190))).toBe(2);
    expect(base.getTransmissionsInRange(at(125), at(190)).map((w) => [w.start.getTime(), w.end.getTime()])).toEqual([
      [at(125).getTime(), at(130).getTime()],
      [at(180).getTime(), at(190).getTime()],
    ]);
    expect(base.getTransmissionCount(at(61), at(61))).toBe(0);
    expect(base.getTransmissionCount(at(61), at(60.5))).toBe(0);
    expect(base.getTransmissionsInRange(at(61), at(60.5))).toEqual([]);
    expect(base.getTransmissionsInRange(at(61), at(61))).toEqual([]);
  });
});

describe('CommunicationDevice base behaviour', () => {
  class Bare extends Transmitter {
    protected override serializeSpecific(): Record<string, unknown> {
      return Object.getPrototypeOf(Transmitter.prototype.constructor.prototype).serializeSpecific.call(this);
    }
  }

  it('base serialization carries only the common fields', () => {
    const d = new Bare({ id: 3, name: 'bare', frequency: 1e9 as Hertz, power: 1 as Watts, bandwidth: 1e6 as Hertz, antenna: new Antenna({ gain: 0 as Decibels }), metadata: { m: 1 } });

    expect(d.serialize()).toEqual({ type: 'Bare', id: 3, name: 'bare', deviceType: CommDeviceType.TRANSMITTER, parentId: undefined, metadata: { m: 1 } });
  });

  it('a platform with start and end times but no getJ2000 is treated as a plain platform', () => {
    const t = mkTx();
    const plat = { id: 9, name: 'p', startTime: new Date(0), endTime: new Date(1), toJ2000: () => ({ position: { x: 5, y: 5, z: 5 } }) } as never;

    t.setParent(plat);
    expect(t.getJ2000(DATE_X).position).toEqual({ x: 5, y: 5, z: 5 });
  });
});

describe('Receiver.canReceive visibility gate', () => {
  it('is false for a compatible, strong link when the satellite is below the horizon', () => {
    const ground = gs(0, 0, 0);
    const t = mkTx({ power: 1e6 });
    const r = mkRx({ minimumSnr: -1000 });
    const below = { id: 99, name: 'sat', toJ2000: () => ({ position: { x: 7000, y: 0, z: 0 } }), ecef: () => llaRad2ecef({ lat: 0, lon: Math.PI, alt: 500 } as never) } as never;
    const above = { id: 98, name: 'sat2', toJ2000: () => ({ position: { x: 7000, y: 0, z: 0 } }), ecef: () => llaRad2ecef({ lat: 0, lon: 0, alt: 500 } as never) } as never;

    t.setParent(ground);
    r.setParent(below);
    expect(r.canReceive(t, DATE_X)).toBe(false);
    r.setParent(above);
    expect(r.canReceive(t, DATE_X)).toBe(true);
  });

  it('toString has the exact layout', () => {
    expect(mkRx().toString()).toBe(
      ['[Receiver]', '  ID: 2', '  Name: rx', '  Frequency: 4.000 GHz', '  Bandwidth: 36.0 MHz', '  Noise Figure: 3.0 dB', '  Minimum SNR: 6.0 dB', '  Antenna Gain: 30.0 dB', '  G/T: 2.4 dB/K'].join('\n'),
    );
  });
});

describe('Transponder', () => {
  const mk = (o: Record<string, unknown> = {}): Transponder =>
    new Transponder({
      id: 7,
      name: 'xpdr',
      uplinkFrequency: 14e9 as Hertz,
      downlinkFrequency: 12e9 as Hertz,
      power: 20 as Watts,
      bandwidth: 36e6 as Hertz,
      uplinkAntenna: new Antenna({ gain: 30 as Decibels }),
      downlinkAntenna: new Antenna({ gain: 28 as Decibels }),
      ...o,
    });

  it('validates with named fields', () => {
    const p = thrown(() => mk({ power: 0 }));

    expect(p.field).toBe('power');
    expect(p.message).toBe('Transponder power must be positive');
    const f = thrown(() => mk({ uplinkFrequency: 0 }));

    expect(f.field).toBe('frequency');
    expect(f.message).toBe('Transponder frequencies must be positive');
    expect(f.value).toEqual({ uplink: 0, downlink: 12e9 });
    expect(thrown(() => mk({ downlinkFrequency: 0 })).field).toBe('frequency');
    expect(thrown(() => mk({ downlinkFrequency: -1 })).value).toEqual({ uplink: 14e9, downlink: -1 });
    const b = thrown(() => mk({ bandwidth: 0 }));

    expect(b.field).toBe('bandwidth');
    expect(b.message).toBe('Transponder bandwidth must be positive');
    expect(thrown(() => mk({ power: -1 })).field).toBe('power');
    expect(thrown(() => mk({ bandwidth: -1 })).field).toBe('bandwidth');
  });

  it('builds the internal receiver and transmitter with derived ids, names and defaults', () => {
    const t = mk();

    expect(t.deviceType).toBe(CommDeviceType.TRANSPONDER);
    expect(t.receiver.id).toBe(7001);
    expect(t.transmitter.id).toBe(7002);
    expect(t.receiver.name).toBe('xpdr Receiver');
    expect(t.transmitter.name).toBe('xpdr Transmitter');
    expect(t.receiver.noiseFigure).toBe(3);
    expect(t.receiver.minimumSnr).toBe(0);
    expect(t.delay).toBe(0);
    expect(t.transponderGain).toBe(100);
    expect(t.uplinkFrequency).toBe(14e9);
    expect(t.downlinkFrequency).toBe(12e9);
    expect(t.frequencyOffset).toBe(-2e9);
    expect(t.bandwidth).toBe(36e6);
    expect(t.power).toBe(20);
    expect(t.receiver.bandwidth).toBe(36e6);
    expect(t.transmitter.bandwidth).toBe(36e6);
    const o = mk({ noiseFigure: 1.2, delay: 0.002, transponderGain: 60 });

    expect(o.receiver.noiseFigure).toBe(1.2);
    expect(o.delay).toBe(0.002);
    expect(o.transponderGain).toBe(60);
  });

  it('setParent propagates to receiver and transmitter', () => {
    const t = mk();
    const g = gs(0, 0, 0, 'Plat');

    t.setParent(g);
    expect(t.parent).toBe(g);
    expect(t.receiver.parent).toBe(g);
    expect(t.transmitter.parent).toBe(g);
  });

  it('clone and serialize round-trip all fields', () => {
    const t = mk({ noiseFigure: 1.2, delay: 0.002, transponderGain: 60, metadata: { q: 1 } });
    const c = t.clone();

    expect(c.receiver.noiseFigure).toBe(1.2);
    expect(c.delay).toBe(0.002);
    expect(c.transponderGain).toBe(60);
    expect(c.uplinkFrequency).toBe(14e9);
    expect(c.downlinkFrequency).toBe(12e9);
    expect(c.power).toBe(20);
    expect(c.bandwidth).toBe(36e6);
    expect(c.receiver.antenna).not.toBe(t.receiver.antenna);
    expect(c.transmitter.antenna).not.toBe(t.transmitter.antenna);
    expect(c.receiver.antenna.gain).toBe(30);
    expect(c.transmitter.antenna.gain).toBe(28);
    expect(c.metadata).toEqual({ q: 1 });
    expect(c.metadata).not.toBe(t.metadata);
    expect(mk().clone().metadata).toBeUndefined();
    const s = t.serialize();

    expect(s).toMatchObject({ type: 'Transponder', uplinkFrequency: 14e9, downlinkFrequency: 12e9, power: 20, bandwidth: 36e6, noiseFigure: 1.2, delay: 0.002, transponderGain: 60 });
    const back = Transponder.deserialize(s as unknown as Record<string, unknown>);

    expect(back.receiver.noiseFigure).toBe(1.2);
    expect(back.delay).toBe(0.002);
    expect(back.transponderGain).toBe(60);
    expect(back.receiver.antenna.gain).toBe(30);
    expect(back.transmitter.antenna.gain).toBe(28);
    expect(back.metadata).toEqual({ q: 1 });
    expect(back.id).toBe(7);
    expect(back.name).toBe('xpdr');
  });

  it('toString formats GHz, MHz, watts and milliseconds', () => {
    const t = mk({ delay: 0.0025 });

    expect(t.toString()).toBe(
      ['[Transponder]', '  ID: 7', '  Name: xpdr', '  Uplink: 14.000 GHz', '  Downlink: 12.000 GHz', '  Bandwidth: 36.0 MHz', '  Power: 20.0 W', '  Delay: 2.5 ms'].join('\n'),
    );
    t.setParent(gs(0, 0, 0, 'Sat'));
    expect(t.toString().split('\n').pop()).toBe('  Parent: Sat');
  });

  describe('relay link', () => {
    const DATE = new Date('2024-03-01T12:00:00Z');
    const ground = gs(38, -77, 0.1);
    const p = ground.toJ2000(DATE).position;
    const geo = llaRad2ecef({ lat: 0, lon: (-77 * Math.PI) / 180, alt: 35786 } as never);
    const sat = (d: number) => ({ id: 99, name: 'sat', toJ2000: () => ({ position: { x: p.x + d, y: p.y, z: p.z } }), ecef: () => geo }) as never;

    const setup = (upDist: number, downDist: number, delay = 0.01) => {
      const t = mk({ delay });
      const up = new Transmitter({ id: 1, name: 'up', frequency: 14e9 as Hertz, power: 100 as Watts, bandwidth: 36e6 as Hertz, antenna: new Antenna({ gain: 45 as Decibels }) });
      const down = new Receiver({ id: 2, name: 'dn', frequency: 12e9 as Hertz, bandwidth: 36e6 as Hertz, noiseFigure: 2 as Decibels, minimumSnr: 4 as Decibels, antenna: new Antenna({ gain: 40 as Decibels }) });

      up.setParent(ground);
      t.setParent(sat(upDist));
      // The downlink ground end sits at its own location; the satellite stub is fixed at upDist, so move the
      // downlink receiver instead by choosing a second ground station offset in J2000 only through distance.
      down.setParent(sat(upDist + downDist));

      return { t, up, down };
    };

    it('combines uplink and downlink SNR as 1 / (1/up + 1/down) in linear power', () => {
      const { t, up, down } = setup(2000, 1500);
      const r = t.calculateRelayLink(up, down, DATE);
      const snrUp = r.uplink.snr;
      const snrDn = r.downlink.snr;
      const expected = 10 * Math.log10(1 / (1 / 10 ** (snrUp / 10) + 1 / 10 ** (snrDn / 10)));

      expect(r.endToEndSnr).toBeCloseTo(expected, 12);
      expect(r.endToEndSnr).toBeLessThan(Math.min(snrUp, snrDn));
      // Equal branches lose exactly 3.0103 dB: independent identity.
      expect(10 * Math.log10(1 / (1 / 10 + 1 / 10)) - 10 * Math.log10(10)).toBeCloseTo(-3.0103, 4);
      expect(r.uplink.distance).toBeCloseTo(2000, 6);
      expect(r.uplink.frequency).toBe(14e9);
      expect(r.downlink.frequency).toBe(12e9);
    });

    it('total delay is up path + processing delay + down path at the speed of light', () => {
      const { t, up, down } = setup(299792.458, 299792.458 * 2, 0.25);
      const r = t.calculateRelayLink(up, down, DATE);

      // 1 s + 0.25 s + path from transponder (at d1) to downlink platform (at d1 + d2) = 2 s.
      expect(r.totalDelay).toBeCloseTo(1 + 0.25 + 2, 6);
      expect(t.getTotalDelay(up, down, DATE)).toBeCloseTo(3.25, 6);
    });

    it('canRelay needs both legs: uplink receiver SNR >= 0 dB and downlink above its minimum', () => {
      const { t, up, down } = setup(2000, 1500);

      // Not visible stubs: ground transmitter and a space stub above the horizon.
      const a = vi.spyOn(t.receiver, 'canReceive');
      const b = vi.spyOn(down, 'canReceive');

      a.mockReturnValue(false);
      b.mockReturnValue(true);
      expect(t.canRelay(up, down, DATE)).toBe(false);
      expect(b).not.toHaveBeenCalled();
      a.mockReturnValue(true);
      b.mockReturnValue(false);
      expect(t.canRelay(up, down, DATE)).toBe(false);
      b.mockReturnValue(true);
      expect(t.canRelay(up, down, DATE)).toBe(true);
      expect(b).toHaveBeenCalledWith(t.transmitter, DATE);
      expect(a).toHaveBeenCalledWith(up, DATE);
    });
  });
});
