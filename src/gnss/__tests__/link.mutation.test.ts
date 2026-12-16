/**
 * Round-2 mutation tests for src/gnss/link.ts (error contracts, boundaries, sinc^2 integration, geometry).
 */
import { ValidationError } from '../../errors';
import { GroundStation } from '../../objects/GroundStation';
import type { Degrees, Kilometers } from '../../types/types';
import { GnssAntenna } from '../GnssAntenna';
import { GPS_L1_CA } from '../GnssSignal';
import {
  calculateCn0,
  calculateEffectiveCn0,
  calculateInterfererAtReceiver,
  calculateJammingResistanceFactor,
  calculateJammingToSignalForCn0,
  calculateSignalPower,
  noiseDensityDbwHz,
  systemNoiseTemperatureK,
} from '../link';

const rc = GPS_L1_CA.chipRateHz;
const fs = GPS_L1_CA.carrierFrequencyHz;

/** Independent reference: integral of sinc^2 over [a, b] by a fine midpoint rule (sinc(x) = sin(pi x)/(pi x)). */
function refSincSq(a: number, b: number): number {
  const n = 2_000_000;
  const h = (b - a) / n;
  let s = 0;

  for (let i = 0; i < n; i++) {
    const x = a + (i + 0.5) * h;
    const v = Math.sin(Math.PI * x) / (Math.PI * x);

    s += v * v;
  }

  return s * h;
}

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('link.ts error contracts', () => {
  it('names the field and message for noise errors', () => {
    const a = thrown(() => systemNoiseTemperatureK({ noiseFigureDb: Infinity, antennaTemperatureK: 100 }));

    expect(a.field).toBe('noise');
    expect(a.message).toBe('Noise figure and antenna temperature must be finite');
    expect(thrown(() => systemNoiseTemperatureK({ noiseFigureDb: 3, antennaTemperatureK: NaN })).field).toBe('noise');
    const b = thrown(() => systemNoiseTemperatureK({ systemTemperatureK: -5 }));

    expect(b.field).toBe('systemTemperatureK');
    expect(b.value).toBe(-5);
    expect(b.message).toBe('System noise temperature must be positive');
    expect(thrown(() => systemNoiseTemperatureK({ systemTemperatureK: Infinity })).field).toBe('systemTemperatureK');
    const c = thrown(() => noiseDensityDbwHz(0));

    expect(c.field).toBe('systemTemperatureK');
    expect(c.message).toBe('System noise temperature must be positive');
    expect(c.value).toBe(0);
  });

  it('noise figure of 3 dB plus antenna temperature uses the 290 K reference', () => {
    // Tamp = 290 (10^0.3 - 1) = 290 * 0.995262 = 288.6260 K.
    expect(systemNoiseTemperatureK({ noiseFigureDb: 3, antennaTemperatureK: 10 })).toBeCloseTo(298.626, 3);
  });

  it('effective C/N0 rejects q <= 0 with field q', () => {
    const e = thrown(() => calculateEffectiveCn0(45, [{ jOverCDb: 30, q: 0 }], rc));

    expect(e.field).toBe('q');
    expect(e.message).toBe('Jamming resistance factor Q must be positive');
    expect(e.value).toBe(0);
    expect(thrown(() => calculateEffectiveCn0(45, [{ jOverCDb: 30, q: NaN }], rc)).field).toBe('q');
  });

  it('J/S target must be strictly below the unjammed C/N0', () => {
    const e = thrown(() => calculateJammingToSignalForCn0(45, 45, 1, rc));

    expect(e.field).toBe('effectiveCn0DbHz');
    expect(e.message).toBe('Target effective C/N0 must be below the unjammed C/N0');
    expect(e.value).toBe(45);
    expect(thrown(() => calculateJammingToSignalForCn0(45, 50, 1, rc)).field).toBe('effectiveCn0DbHz');
  });

  it('jamming resistance factor validation fields', () => {
    const j = { centerFrequencyHz: fs, bandwidthHz: 1e6, spectralType: 'bandlimited-noise' as const };
    const e1 = thrown(() => calculateJammingResistanceFactor(GPS_L1_CA, j, 0));

    expect(e1.field).toBe('receiverBandwidthHz');
    expect(e1.message).toBe('Receiver bandwidth must be positive');
    const e2 = thrown(() => calculateJammingResistanceFactor(GPS_L1_CA, { ...j, qOverride: 0 }, 2e6));

    expect(e2.field).toBe('qOverride');
    expect(e2.message).toBe('qOverride must be positive');
    expect(e2.value).toBe(0);
    const e3 = thrown(() => calculateJammingResistanceFactor(GPS_L1_CA, { ...j, bandwidthHz: 0 }, 2e6));

    expect(e3.field).toBe('bandwidthHz');
    expect(e3.message).toBe('Bandlimited-noise interferer needs a positive bandwidth');
    expect(thrown(() => calculateJammingResistanceFactor(GPS_L1_CA, { ...j, bandwidthHz: -1 }, 2e6)).field).toBe('bandwidthHz');
  });
});

describe('signal power with a non-zero reference antenna gain', () => {
  it('subtracts the reference antenna gain (Pmin - Gref + Grx)', () => {
    const sig = { ...GPS_L1_CA, referenceAntennaGainDbic: 3 };
    // -158.5 - 3 + 2 - 1 + 0.5 = -160

    expect(calculateSignalPower({ signal: sig, rxGainDbic: 2, implementationLossDb: 1, powerOffsetDb: 0.5 })).toBeCloseTo(-160, 12);
    // C/N0 at 290 K: -160 + 203.9752 = 43.9752
    expect(calculateCn0({ signal: sig, rxGainDbic: 2, implementationLossDb: 1, powerOffsetDb: 0.5 }, 290)).toBeCloseTo(43.9752, 3);
  });
});

describe('narrowband jammer off the spectral peak (Kaplan and Hegarty Eq. 6.13)', () => {
  const bw = 40e6;

  it('0.5 chip offset: sinc^2 = 4/pi^2, so Q = pi^2/4', () => {
    const r = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs + 0.5 * rc, bandwidthHz: 0, spectralType: 'narrowband' }, bw);

    expect(r.q).toBeCloseTo(Math.PI ** 2 / 4, 10);
    expect(r.inBandFraction).toBe(1);
  });

  it('1.5 chip offset on the negative side: Q = (1.5 pi)^2', () => {
    const r = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs - 1.5 * rc, bandwidthHz: 0, spectralType: 'narrowband' }, bw);

    expect(r.q).toBeCloseTo((1.5 * Math.PI) ** 2, 8);
  });

  it('a 1 kHz offset is still essentially on the peak (Q just above 1)', () => {
    const x = 1000 / rc;
    const r = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs + 1000, bandwidthHz: 0, spectralType: 'narrowband' }, bw);

    // 1/sinc^2(x) = 1 + (pi x)^2 / 3 to first order.
    expect(r.q).toBeCloseTo(1 + (Math.PI * x) ** 2 / 3, 9);
    expect(r.q).toBeGreaterThan(1);
  });

  it('a jammer exactly at the receiver band edge is in band; just beyond is out', () => {
    const edge = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs + bw / 2, bandwidthHz: 0, spectralType: 'narrowband' }, bw);
    const out = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs + bw / 2 + 1, bandwidthHz: 0, spectralType: 'narrowband' }, bw);

    expect(edge.inBandFraction).toBe(1);
    expect(out.inBandFraction).toBe(0);
  });

  it('a jammer inside the band but away from the carrier is in band for matched type too', () => {
    const r = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs - bw / 2, bandwidthHz: 0, spectralType: 'matched' }, bw);

    expect(r.inBandFraction).toBe(1);
    expect(r.q).toBe(1.5);
  });
});

describe('bandlimited noise Q uses the sinc^2 integral (Kaplan Eq. 6.17)', () => {
  // Q = overlap / (Rc * integral of sinc^2 over [lo/Rc, hi/Rc]); expected integral from an independent midpoint rule.
  const cases: { name: string; offsetHz: number; bandwidthHz: number; rxBw: number; digits: number }[] = [
    { name: 'wide asymmetric (range about 19.65 chips)', offsetHz: 3.3e6, bandwidthHz: 20.1e6, rxBw: 40e6, digits: 11 },
    { name: 'wide asymmetric, odd point count (range 1.005 chips)', offsetHz: 1.2e6, bandwidthHz: 1.005 * rc, rxBw: 40e6, digits: 8 },
    { name: 'narrow, below one chip', offsetHz: 0.3e6, bandwidthHz: 0.4e6, rxBw: 40e6, digits: 8 },
    { name: 'clipped by the receiver band on both sides', offsetHz: 0.7e6, bandwidthHz: 100e6, rxBw: 6.5e6, digits: 10 },
    { name: 'band entirely at positive offset', offsetHz: 5.1e6, bandwidthHz: 3.3e6, rxBw: 40e6, digits: 8 },
  ];

  for (const c of cases) {
    it(c.name, () => {
      const jam = { centerFrequencyHz: fs + c.offsetHz, bandwidthHz: c.bandwidthHz, spectralType: 'bandlimited-noise' as const };
      const r = calculateJammingResistanceFactor(GPS_L1_CA, jam, c.rxBw);
      const lo = Math.max(c.offsetHz - c.bandwidthHz / 2, -c.rxBw / 2);
      const hi = Math.min(c.offsetHz + c.bandwidthHz / 2, c.rxBw / 2);
      const expectedQ = (hi - lo) / (rc * refSincSq(lo / rc, hi / rc));

      expect(r.q / expectedQ).toBeCloseTo(1, c.digits);
      expect(r.inBandFraction).toBeCloseTo((hi - lo) / c.bandwidthHz, 12);
    });
  }

  it('adjacent but non-overlapping band gives infinite Q and zero fraction', () => {
    const r = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs + 30e6, bandwidthHz: 2e6, spectralType: 'bandlimited-noise' }, 10e6);

    expect(r.q).toBe(Infinity);
    expect(r.inBandFraction).toBe(0);
  });

  it('qOverride replaces Q for bandlimited noise out of band as well', () => {
    const r = calculateJammingResistanceFactor(GPS_L1_CA, { centerFrequencyHz: fs + 30e6, bandwidthHz: 2e6, spectralType: 'bandlimited-noise', qOverride: 7 }, 10e6);

    expect(r.q).toBe(7);
  });
});

describe('interferer geometry and errors', () => {
  const rx = new GroundStation({ lat: 0 as Degrees, lon: 0 as Degrees, alt: 0 as Kilometers, name: 'rx' });
  const lla = rx.lla();
  const antenna = GnssAntenna.typicalFrpa();
  const bw = GPS_L1_CA.defaultReceiverBandwidthHz;
  const date = new Date('2026-03-09T12:00:00Z');
  const base = { eirpDbw: 0, centerFrequencyHz: fs, bandwidthHz: 0, spectralType: 'narrowband' as const };

  it('range between two points off the x axis equals the chord of the ECEF vectors', () => {
    // Receiver at (0N, 90E) and jammer at (10N, 90E): ECEF both have y > 0 and z differs, so a sign error in y or z is visible.
    // Chord on a sphere of radius R: 2 R sin(dphi/2); WGS-84 equatorial 6378.137 km and the 10 deg latitude slightly flatten it,
    // so compare with a spherical bound of 1 percent.
    const rx2 = { lat: 0 as Degrees, lon: 90 as Degrees, alt: 0 as Kilometers };
    const jam = { lat: 10 as Degrees, lon: 90 as Degrees, alt: 0 as Kilometers };
    const r = calculateInterfererAtReceiver({ ...base, position: jam }, rx2, antenna, GPS_L1_CA, bw, date);
    const chord = 2 * 6378.137 * Math.sin((10 * Math.PI) / 180 / 2);

    expect(r.rangeKm / chord).toBeGreaterThan(0.99);
    expect(r.rangeKm / chord).toBeLessThan(1.01);
    // Symmetric: swapping the points gives the same range (a y/z sign error would break symmetry).
    const back = calculateInterfererAtReceiver({ ...base, position: rx2 }, jam, antenna, GPS_L1_CA, bw, date);

    expect(back.rangeKm).toBeCloseTo(r.rangeKm, 9);
    // Jammer is to the north: azimuth 0, elevation slightly negative.
    expect(r.az === 0 || Math.abs(r.az - 360) < 1e-6 || Math.abs(r.az) < 1e-6).toBe(true);
    expect(r.el).toBeLessThan(0);
  });

  it('a jammer at the southern hemisphere and negative longitude has the right range (z and y of opposite sign)', () => {
    const rx2 = { lat: 30 as Degrees, lon: -60 as Degrees, alt: 0 as Kilometers };
    const jam = { lat: -30 as Degrees, lon: 120 as Degrees, alt: 0 as Kilometers };
    const r = calculateInterfererAtReceiver({ ...base, position: jam }, rx2, antenna, GPS_L1_CA, bw, date);

    // Antipodal points: range ~ 2 * 6371 km within the WGS-84 radius spread (6357 to 6378 km at the surface).
    expect(r.rangeKm).toBeGreaterThan(12714);
    expect(r.rangeKm).toBeLessThan(12756.3);
  });

  it('rejects bad frequency, EIRP and missing position with named fields', () => {
    const pos = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 10 as Kilometers };
    const f = thrown(() => calculateInterfererAtReceiver({ ...base, position: pos, centerFrequencyHz: 0 }, lla, antenna, GPS_L1_CA, bw, date));

    expect(f.field).toBe('centerFrequencyHz');
    expect(f.message).toBe('Interferer center frequency must be positive');
    const e = thrown(() => calculateInterfererAtReceiver({ ...base, position: pos, eirpDbw: Infinity }, lla, antenna, GPS_L1_CA, bw, date));

    expect(e.field).toBe('eirpDbw');
    expect(e.message).toBe('Interferer EIRP must be finite');
    const gone = { llaAt: () => null } as unknown as GroundStation;
    const p = thrown(() => calculateInterfererAtReceiver({ ...base, position: gone }, lla, antenna, GPS_L1_CA, bw, date));

    expect(p.field).toBe('position');
    expect(p.message).toBe('Interferer has no position at this time');
    expect(p.value).toBe(gone);
  });

  it('out-of-band jammer has zero fraction and -Infinity power but finite range', () => {
    const pos = { lat: 0 as Degrees, lon: 0 as Degrees, alt: 10 as Kilometers };
    const r = calculateInterfererAtReceiver({ ...base, position: pos, centerFrequencyHz: fs + 100e6 }, lla, antenna, GPS_L1_CA, bw, date);

    expect(r.inBandFraction).toBe(0);
    expect(r.jammerPowerDbw).toBe(-Infinity);
    expect(r.rangeKm).toBeCloseTo(10, 6);
  });
});
