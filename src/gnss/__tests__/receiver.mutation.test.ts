/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import { ValidationError } from '../../errors';
import type { GroundObject } from '../../objects/GroundObject';
import type { SpaceObject } from '../../objects/SpaceObject';
import { calculateDop } from '../dop';
import { GnssAntenna } from '../GnssAntenna';
import { GnssReceiver, type GnssReceiverParams, type GnssSatellite } from '../GnssReceiver';
import { GPS_L1_CA } from '../GnssSignal';

const T0 = 1_800_000_000_000;
const at = (sec: number): Date => new Date(T0 + sec * 1000);
const RX = { llaAt: () => ({ lat: 0, lon: 0, alt: 0 }) } as unknown as GroundObject;
const NOISE = { noiseFigureDb: 2, antennaTemperatureK: 100 };

interface Look {
  az: number;
  el: number;
}

/** A satellite stub whose look angle can be changed between steps. */
function stub(id: string, look: Look | null, powerOffsetDb = 0): GnssSatellite & { look: Look | null } {
  const s = {
    id,
    look,
    powerOffsetDb,
    object: { rae: () => (s.look ? { az: s.look.az, el: s.look.el, rng: 20000 } : null) } as unknown as SpaceObject,
  };

  return s;
}

const make = (over: Partial<GnssReceiverParams> = {}): GnssReceiver =>
  new GnssReceiver({ signal: GPS_L1_CA, antenna: GnssAntenna.typicalFrpa(), noise: NOISE, acquisitionThresholdDbHz: 32, elevationMaskDeg: 0, ...over });

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('did not throw');
}

// A fixed good geometry: zenith plus three horizon satellites 120 degrees apart (PDOP sqrt(8/3)).
const GEOM: Look[] = [
  { az: 0, el: 90 },
  { az: 0, el: 0 },
  { az: 120, el: 0 },
  { az: 240, el: 0 },
];
const geomSats = (n = 4): ReturnType<typeof stub>[] => GEOM.slice(0, n).map((l, i) => stub(`s${i}`, l));

describe('GnssReceiver constructor validation (mutation campaign)', () => {
  it('rejects non-finite thresholds with message and field', () => {
    for (const bad of [{ acquisitionThresholdDbHz: NaN }, { trackingThresholdDbHz: Infinity, acquisitionThresholdDbHz: Infinity }]) {
      const e = thrown(() => make(bad));

      expect(e.message).toBe('Thresholds must be finite');
      expect(e.field).toBe('acquisitionThresholdDbHz');
    }
  });

  it('allows acquisition equal to tracking but rejects below it', () => {
    expect(() => make({ acquisitionThresholdDbHz: 28 })).not.toThrow();
    const e = thrown(() => make({ acquisitionThresholdDbHz: 27.99 }));

    expect(e.message).toBe('Acquisition threshold must be at least the tracking threshold');
    expect(e.field).toBe('acquisitionThresholdDbHz');
    expect(e.value).toBe(27.99);
  });

  it.each([
    ['receiverBandwidthHz', 0, 'Receiver bandwidth must be positive'],
    ['receiverBandwidthHz', -1, 'Receiver bandwidth must be positive'],
    ['reacquisitionTimeSec', -0.5, 'Reacquisition time must be non-negative'],
    ['minSatellitesForFix', 3, 'At least 4 satellites are needed for a fix'],
    ['minSatellitesForFix', 4.5, 'At least 4 satellites are needed for a fix'],
    ['maxPdop', 0, 'maxPdop must be positive'],
    ['maxPdop', -2, 'maxPdop must be positive'],
  ])('rejects %s = %s', (field, value, message) => {
    const e = thrown(() => make({ [field]: value } as Partial<GnssReceiverParams>));

    expect(e.message).toBe(message);
    expect(e.field).toBe(field);
    expect(e.value).toBe(value);
  });

  it('accepts zero reacquisition time and exactly four satellites', () => {
    expect(() => make({ reacquisitionTimeSec: 0, minSatellitesForFix: 4 })).not.toThrow();
  });

  it('reports an unknown signal id on deserialize', () => {
    const data = make().serialize();
    const e = thrown(() => GnssReceiver.deserialize({ ...data, signalId: 'nope' }));

    expect(e.message).toBe('Unknown GNSS signal id');
    expect(e.field).toBe('signalId');
    expect(e.value).toBe('nope');
  });
});

describe('GnssReceiver.step guards (mutation campaign)', () => {
  it('rejects stepping backwards with message and field, but allows the same time', () => {
    const rx = make();

    rx.step(at(10), RX, []);
    expect(() => rx.step(at(10), RX, [])).not.toThrow();
    const e = thrown(() => rx.step(at(9.999), RX, []));

    expect(e.message).toBe('Step time must not go backwards');
    expect(e.field).toBe('date');
  });

  it('throws when the receiver has no position', () => {
    const noPos = { llaAt: () => null } as unknown as GroundObject;
    const e = thrown(() => make().step(at(0), noPos, []));

    expect(e.message).toBe('Receiver has no position at this time');
    expect(e.field).toBe('receiver');
    expect(e.value).toBe(noPos);
  });
});

describe('GnssReceiver elevation mask and thresholds at equality (mutation campaign)', () => {
  it('treats a satellite exactly at the elevation mask as visible', () => {
    const rx = make({ elevationMaskDeg: 5 });
    const below = stub('a', { az: 0, el: 4.999 });
    const exact = stub('b', { az: 0, el: 5 });
    const r = rx.step(at(0), RX, [below, exact]);

    expect(r.satellites[0].state).toBe('unseen');
    expect(r.satellites[0].cn0DbHz).toBeNull();
    expect(r.satellites[1].state).not.toBe('unseen');
    expect(r.satellites[1].cn0DbHz).not.toBeNull();
  });

  it('acquires at exactly the acquisition threshold and keeps lock at exactly the tracking threshold', () => {
    const probe = make().step(at(0), RX, [stub('a', { az: 0, el: 45 })]).satellites[0].effectiveCn0DbHz as number;
    const rx = make({ acquisitionThresholdDbHz: probe, trackingThresholdDbHz: probe });
    const s = stub('a', { az: 0, el: 45 });

    expect(rx.step(at(0), RX, [s]).satellites[0].state).toBe('tracking');
    expect(rx.step(at(1), RX, [s]).satellites[0].state).toBe('tracking');
    // 0.01 dB less and the lock is lost and cannot be reacquired.
    s.powerOffsetDb = -0.01;
    expect(rx.step(at(2), RX, [s]).satellites[0].state).toBe('lost');
    expect(rx.step(at(3), RX, [s]).satellites[0].state).toBe('lost');
  });

  it('does not acquire below the acquisition threshold even when above the tracking threshold', () => {
    const probe = make().step(at(0), RX, [stub('a', { az: 0, el: 45 })]).satellites[0].effectiveCn0DbHz as number;
    const rx = make({ acquisitionThresholdDbHz: probe + 0.5, trackingThresholdDbHz: probe - 5 });

    expect(rx.step(at(0), RX, [stub('a', { az: 0, el: 45 })]).satellites[0].state).toBe('lost');
  });
});

describe('GnssReceiver state hand-off (mutation campaign)', () => {
  it('drops lock when a satellite goes below the mask, so it needs the acquisition threshold again', () => {
    const rx = make();
    const probe = rx.step(at(0), RX, [stub('p', { az: 0, el: 45 })]).satellites[0].effectiveCn0DbHz as number;
    const r2 = make({ acquisitionThresholdDbHz: probe - 1, trackingThresholdDbHz: probe - 8 });
    const s = stub('a', { az: 0, el: 45 });

    expect(r2.step(at(0), RX, [s]).satellites[0].state).toBe('tracking');
    s.look = { az: 0, el: -10 };
    expect(r2.step(at(1), RX, [s]).satellites[0].state).toBe('unseen');
    s.look = { az: 0, el: 45 };
    s.powerOffsetDb = -4; // between tracking (probe-8) and acquisition (probe-1)
    expect(r2.step(at(2), RX, [s]).satellites[0].state).toBe('lost');
  });

  it('restarts the acquisition clock when a satellite goes below the mask', () => {
    const rx = make({ reacquisitionTimeSec: 10 });
    const s = stub('a', { az: 0, el: 45 });

    expect(rx.step(at(0), RX, [s]).satellites[0].state).toBe('lost'); // run starts
    s.look = { az: 0, el: -10 };
    rx.step(at(5), RX, [s]);
    s.look = { az: 0, el: 45 };
    expect(rx.step(at(10), RX, [s]).satellites[0].state).toBe('lost'); // new run started at t=10
    expect(rx.step(at(20), RX, [s]).satellites[0].state).toBe('tracking');
  });

  it('forgets a finished acquisition run so a later reacquisition starts fresh', () => {
    const rx = make({ reacquisitionTimeSec: 10 });
    const s = stub('a', { az: 0, el: 45 });

    rx.step(at(0), RX, [s]);
    expect(rx.step(at(10), RX, [s]).satellites[0].state).toBe('tracking');
    s.powerOffsetDb = -60; // below the tracking threshold: lock lost
    expect(rx.step(at(11), RX, [s]).satellites[0].state).toBe('lost');
    s.powerOffsetDb = 0;
    expect(rx.step(at(12), RX, [s]).satellites[0].state).toBe('lost'); // 0 s of 10 held
    expect(rx.step(at(21.9), RX, [s]).satellites[0].state).toBe('lost');
    expect(rx.step(at(22), RX, [s]).satellites[0].state).toBe('tracking');
  });

  it('reset clears a partly finished acquisition run', () => {
    const rx = make({ reacquisitionTimeSec: 10 });
    const s = stub('a', { az: 0, el: 45 });

    rx.step(at(0), RX, [s]);
    rx.reset();
    expect(rx.step(at(10), RX, [s]).satellites[0].state).toBe('lost');
    expect(rx.step(at(20), RX, [s]).satellites[0].state).toBe('tracking');
  });
});

describe('GnssReceiver fix criteria at equality (mutation campaign)', () => {
  it('needs the stated number of tracked satellites, not more and not fewer', () => {
    const four = make({ minSatellitesForFix: 4 }).step(at(0), RX, geomSats());

    expect(four.trackedCount).toBe(4);
    expect(four.hasFix).toBe(true);
    expect(make({ minSatellitesForFix: 5 }).step(at(0), RX, geomSats()).hasFix).toBe(false);
    const five = [...geomSats(), stub('s5', { az: 60, el: 30 })];

    expect(make({ minSatellitesForFix: 5 }).step(at(0), RX, five).hasFix).toBe(true);
  });

  it('accepts PDOP exactly equal to maxPdop and rejects a slightly smaller limit', () => {
    const pdop = calculateDop(GEOM).pdop;

    expect(pdop).toBeCloseTo(Math.sqrt(8 / 3), 9);
    expect(make({ maxPdop: pdop }).step(at(0), RX, geomSats()).hasFix).toBe(true);
    expect(make({ maxPdop: pdop * (1 - 1e-9) }).step(at(0), RX, geomSats()).hasFix).toBe(false);
  });

  it('serializes an unlimited maxPdop as null and a limited one as the number', () => {
    expect(make().serialize().maxPdop).toBeNull();
    expect(make({ maxPdop: 6 }).serialize().maxPdop).toBe(6);
  });
});
