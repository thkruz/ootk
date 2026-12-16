/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 */

import {
  BEIDOU_B1I, GALILEO_E1_OS, GLONASS_L1OF, GNSS_SIGNALS, GPS_L1_CA, GPS_L1C, GPS_L2C, GPS_L5, type GnssSignal,
} from '../GnssSignal';

// Public interface-document values: carrier, chip rate, minimum power. Receiver bandwidths are the
// values the preset documents state (allocation or 2 x Rc assumption).
const EXPECTED: Array<[GnssSignal, string, string, number, number, number, number, 'primary' | 'secondary', RegExp]> = [
  [GPS_L1_CA, 'gps-l1ca', 'GPS L1 C/A', 1575.42e6, 1.023e6, -158.5, 20.46e6, 'primary', /IS-GPS-200N/u],
  [GPS_L2C, 'gps-l2c', 'GPS L2C', 1227.6e6, 1.023e6, -160, 2.046e6, 'primary', /IS-GPS-200N/u],
  [GPS_L1C, 'gps-l1c', 'GPS L1C', 1575.42e6, 1.023e6, -157, 30.69e6, 'primary', /IS-GPS-800H/u],
  [GPS_L5, 'gps-l5', 'GPS L5', 1176.45e6, 10.23e6, -157.9, 24e6, 'primary', /IS-GPS-705J/u],
  [GALILEO_E1_OS, 'galileo-e1-os', 'Galileo E1 OS', 1575.42e6, 1.023e6, -157.25, 24.552e6, 'secondary', /Galileo OS SIS ICD/u],
  [GLONASS_L1OF, 'glonass-l1of', 'GLONASS L1OF', 1602e6, 0.511e6, -161, 1.022e6, 'secondary', /ITU-R M\.1317/u],
  [BEIDOU_B1I, 'beidou-b1i', 'BeiDou B1I', 1561.098e6, 2.046e6, -163, 4.092e6, 'secondary', /BDS-SIS-ICD-B1I/u],
];

describe('GNSS signal presets (mutation campaign)', () => {
  it.each(EXPECTED)('%# pins every field of the preset', (...row) => {
    const [sig, id, name, fc, rc, pmin, bw, quality, srcRe] = row;

    expect(sig.id).toBe(id);
    expect(sig.name).toBe(name);
    expect(sig.carrierFrequencyHz).toBeCloseTo(fc, 0);
    expect(sig.chipRateHz).toBeCloseTo(rc, 0);
    expect(sig.minimumReceivedPowerDbw).toBe(pmin);
    expect(sig.referenceAntennaGainDbic).toBe(0);
    expect(sig.minimumElevationDeg).toBe(5);
    expect(sig.defaultReceiverBandwidthHz).toBeCloseTo(bw, 0);
    expect(sig.sourceQuality).toBe(quality);
    expect(sig.source).toMatch(srcRe);
    expect(Object.isFrozen(sig)).toBe(true);
    expect(GNSS_SIGNALS[id]).toBe(sig);
  });

  it('uses rectangular BPSK for the BPSK presets and the BOC lower-bound Q values for BOC presets', () => {
    for (const s of [GPS_L1_CA, GPS_L2C, GPS_L5, GLONASS_L1OF, BEIDOU_B1I]) {
      expect(s.modulation).toEqual({ kind: 'bpsk-r' });
    }
    for (const s of [GPS_L1C, GALILEO_E1_OS]) {
      // Kaplan and Hegarty 2006 pp. 259-261 ranges: 1.9-2.5, 3-4.5, 4.6-5.5 (lower ends).
      expect(s.modulation).toEqual({ kind: 'boc', q: { narrowband: 1.9, matched: 3, bandlimitedNoise: 4.6 } });
    }
  });

  it('keys the table by id with exactly the seven presets', () => {
    expect(Object.keys(GNSS_SIGNALS).sort()).toEqual(EXPECTED.map((e) => e[1]).sort());
    expect(Object.isFrozen(GNSS_SIGNALS)).toBe(true);
  });
});
