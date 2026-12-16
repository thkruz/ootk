/**
 * @author Theodore Kruczek
 * @license AGPL-3.0-or-later
 * @copyright (c) 2025-2026 Kruczek Labs LLC
 *
 * Orbital Object ToolKit is free software: you can redistribute it and/or modify it under the
 * terms of the GNU Affero General Public License as published by the Free Software
 * Foundation, either version 3 of the License, or (at your option) any later version.
 *
 * Orbital Object ToolKit is distributed in the hope that it will be useful, but WITHOUT ANY WARRANTY;
 * without even the implied warranty of MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.
 * See the GNU Affero General Public License for more details.
 *
 * You should have received a copy of the GNU Affero General Public License along with
 * Orbital Object ToolKit. If not, see <http://www.gnu.org/licenses/>.
 */

import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../errors';
import { Degrees, Kilometers } from '../../../types/types';
import { Hertz, LinkEndGeometry, LinkGeometry } from '../../CommTypes';
import { atmosphericLossModel } from '../AtmosphericLossModel';
import { gasInstantaneousAttenuation, gasSlantAttenuation } from '../P676GasAttenuation';

const hz = (g: number): Hertz => (g * 1e9) as Hertz;
const end = (el: number, alt = 0, lat = 40): LinkEndGeometry => ({
  lookAz: 180 as Degrees, lookEl: el as Degrees, latitude: lat as Degrees, altitude: alt as Kilometers,
});
const downlink = (el: number, alt = 0): LinkGeometry => ({ distance: 38000 as Kilometers, rx: end(el, alt) });
const met = { pressure: 1013, temperature: 288, waterVapourDensity: 7.5 };

function thrown(fn: () => unknown): ValidationError {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
}

describe('atmosphericLossModel per-call geometry and band checks', () => {
  it('rejects a negative or non-finite look elevation with the horizon message, and accepts zero', () => {
    const m = atmosphericLossModel();
    const e = thrown(() => m(downlink(-0.5), hz(20)));

    expect(e.message).toBe('The link is below the horizon of a ground end (negative elevation)');
    expect(e.field).toBe('lookEl');
    expect(e.value).toBe(-0.5);
    expect(() => m(downlink(Number.NaN), hz(20))).toThrow(ValidationError);
    expect(m(downlink(0), hz(20))[0].db).toBeGreaterThan(0);
  });

  it('names the term and band in each frequency error', () => {
    const rain = thrown(() => atmosphericLossModel({ rainRate: 10, gas: false })(downlink(30), hz(60)));

    expect(rain.message).toBe('The rain model is valid from 1 to 55 GHz');
    expect(rain.field).toBe('frequency');
    expect(rain.value).toBe(60e9);
    expect(thrown(() => atmosphericLossModel()(downlink(30), hz(1001))).message).toBe('The gas model is valid from 1 to 1000 GHz');
    expect(thrown(() => atmosphericLossModel({ cloudLiquidWater: 1, gas: false })(downlink(30), hz(201))).message).toBe(
      'The cloud model is valid from 1 to 200 GHz',
    );
    expect(thrown(() => atmosphericLossModel({ gasMethod: 'annex2', surfaceMeteorology: met })(downlink(30), hz(351))).message).toBe(
      'The gas (Annex 2) model is valid from 1 to 350 GHz',
    );
  });

  it('describes the terrestrial-link rejection', () => {
    const e = thrown(() => atmosphericLossModel()({ distance: 100 as Kilometers, tx: end(20), rx: end(35) }, hz(20)));

    expect(e.message).toBe('The atmospheric loss model covers Earth-space links only; both ends are on the ground (terrestrial path)');
    expect(e.field).toBe('geometry');
    expect(e.value).toBe(100);
  });
});

describe('atmosphericLossModel gas method selection', () => {
  const f = hz(20);

  it('uses Annex 2 at 5 degrees and above when meteorology is given', () => {
    const terms = atmosphericLossModel({ gasMethod: 'annex2', surfaceMeteorology: met })(downlink(5), f);

    expect(terms[0].db).toBe(gasInstantaneousAttenuation({ frequency: f, elevation: 5 as Degrees, ...met }));
  });

  it('falls back to Annex 1 below 5 degrees, even above the Annex 2 band', () => {
    const m = atmosphericLossModel({ gasMethod: 'annex2', surfaceMeteorology: met });

    expect(m(downlink(4.9), f)[0].db).toBe(gasSlantAttenuation(f, 4.9 as Degrees, { stationAltitude: 0 as Kilometers }));
    expect(m(downlink(4), hz(400))[0].db).toBe(gasSlantAttenuation(hz(400), 4 as Degrees, { stationAltitude: 0 as Kilometers }));
    expect(() => m(downlink(5), hz(400))).toThrow(ValidationError);
  });

  it('keeps Annex 1 when meteorology is supplied but the method is annex1', () => {
    const terms = atmosphericLossModel({ gasMethod: 'annex1', surfaceMeteorology: met })(downlink(30), f);

    expect(terms[0].db).toBe(gasSlantAttenuation(f, 30 as Degrees, { stationAltitude: 0 as Kilometers }));
    expect(terms[0].db).not.toBe(gasInstantaneousAttenuation({ frequency: f, elevation: 30 as Degrees, ...met }));
  });

  it('passes the station altitude to the slant calculation and clamps negative altitudes to sea level', () => {
    const m = atmosphericLossModel();
    const high = m(downlink(30, 3), f)[0].db;

    expect(high).toBe(gasSlantAttenuation(f, 30 as Degrees, { stationAltitude: 3 as Kilometers }));
    expect(high).toBeLessThan(m(downlink(30, 0), f)[0].db);
    expect(m(downlink(30, -0.3), f)[0].db).toBe(m(downlink(30, 0), f)[0].db);
  });

  it('caps the elevation at 90 degrees for an end above the zenith', () => {
    const m = atmosphericLossModel();

    expect(m(downlink(120), f)[0].db).toBe(m(downlink(90), f)[0].db);
  });
});
