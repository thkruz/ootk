import { describe, expect, it } from 'vitest';
import { ValidationError } from '../../../errors';
import { Degrees, Kilometers } from '../../../types/types';
import { Hertz } from '../../CommTypes';
import { atmosphericLossModel } from '../AtmosphericLossModel';
import { rainAttenuation, totalAttenuation } from '../P618RainAttenuation';
import { rainSpecificAttenuation } from '../P838RainCoefficients';

const hz = (g: number) => (g * 1e9) as Hertz;
const err = (fn: () => unknown): ValidationError => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(ValidationError);

    return e as ValidationError;
  }
  throw new Error('did not throw');
};
const base = { frequency: hz(20), elevation: 30 as Degrees, polarizationTilt: 45 as Degrees, rainRate: 20, latitude: 40 as Degrees };

describe('P.618 rainAttenuation validation contract', () => {
  it.each([
    [{ frequency: hz(0.99) }, 'ITU-R P.618-14 rain attenuation is valid from 1 to 55 GHz', 'frequency'],
    [{ frequency: hz(55.01) }, 'ITU-R P.618-14 rain attenuation is valid from 1 to 55 GHz', 'frequency'],
    [{ elevation: -0.1 as Degrees }, 'Elevation must be between 0 and 90 degrees', 'elevation'],
    [{ elevation: 90.1 as Degrees }, 'Elevation must be between 0 and 90 degrees', 'elevation'],
    [{ polarizationTilt: NaN as Degrees }, 'Polarisation tilt must be a finite number of degrees', 'polarizationTilt'],
    [{ rainRate: -1 }, 'Rain rate must be zero or more (mm/h)', 'rainRate'],
    [{ rainRate: NaN }, 'Rain rate must be zero or more (mm/h)', 'rainRate'],
    [{ latitude: 90.1 as Degrees }, 'Latitude must be between -90 and 90 degrees', 'latitude'],
    [{ latitude: -90.1 as Degrees }, 'Latitude must be between -90 and 90 degrees', 'latitude'],
    [{ stationAltitude: NaN as Kilometers }, 'Station altitude must be a finite number of km', 'stationAltitude'],
    [{ exceedancePercent: 0.0009 }, 'Exceedance percentage must be between 0.001 and 5', 'exceedancePercent'],
    [{ exceedancePercent: 5.1 }, 'Exceedance percentage must be between 0.001 and 5', 'exceedancePercent'],
    [{ rainHeight: -0.1 as Kilometers }, 'Rain height must be a non-negative number of km', 'rainHeight'],
    [{ rainHeight: NaN as Kilometers }, 'Rain height must be a non-negative number of km', 'rainHeight'],
  ])('rejects %j', (patch, message, field) => {
    const e = err(() => rainAttenuation({ ...base, ...patch } as never));

    expect(e.message).toBe(message);
    expect(e.field).toBe(field);
  });

  it('accepts the inclusive limits', () => {
    for (const patch of [
      { frequency: hz(1) }, { frequency: hz(55) }, { elevation: 0 as Degrees }, { elevation: 90 as Degrees }, { latitude: 90 as Degrees },
      { latitude: -90 as Degrees }, { exceedancePercent: 0.001 }, { exceedancePercent: 5 }, { rainHeight: 0 as Kilometers },
    ]) {
      expect(() => rainAttenuation({ ...base, ...patch })).not.toThrow();
    }
  });

  it('reports the offending value', () => {
    expect(err(() => rainAttenuation({ ...base, rainRate: -3 })).value).toBe(-3);
    expect(err(() => rainAttenuation({ ...base, frequency: hz(60) })).value).toBe(hz(60));
  });
});

describe('P.618 totalAttenuation validation contract', () => {
  const ok = { rain: 1, cloud: 1, gas: 1, exceedancePercent: 1 };

  it('names the failing term', () => {
    for (const k of ['rain', 'cloud', 'gas', 'scintillation'] as const) {
      const e = err(() => totalAttenuation({ ...ok, [k]: -1 } as never));

      expect(e.message).toBe(`${k} attenuation must be a non-negative number of dB`);
      expect(e.field).toBe(k);
      expect(e.value).toBe(-1);
    }
  });

  it('bounds the exceedance percentage at 0.001 and 50 inclusive', () => {
    for (const p of [0.0009, 50.1]) {
      // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
      expect(err(() => totalAttenuation({ ...ok, exceedancePercent: p })).message).toBe('Exceedance percentage must be between 0.001 and 50');
    }
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(() => totalAttenuation({ ...ok, exceedancePercent: 0.001 })).not.toThrow();
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(() => totalAttenuation({ ...ok, exceedancePercent: 50 })).not.toThrow();
  });

  it('adds rain only at or below 5 percent', () => {
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(totalAttenuation({ rain: 3, cloud: 4, gas: 1, exceedancePercent: 5 })).toBeCloseTo(8, 12);
    // @ts-expect-error -- test passes loosely typed value; runtime behaviour is what is asserted
    expect(totalAttenuation({ rain: 3, cloud: 4, gas: 1, exceedancePercent: 5.01 })).toBeCloseTo(5, 12);
  });
});

describe('P.838 rainSpecificAttenuation validation', () => {
  it('rejects a negative or non-finite rain rate with the exact contract and allows zero', () => {
    const e = err(() => rainSpecificAttenuation(hz(20), 30 as Degrees, 45 as Degrees, -1));

    expect(e.message).toBe('Rain rate must be zero or more (mm/h)');
    expect(e.field).toBe('rainRate');
    expect(e.value).toBe(-1);
    expect(err(() => rainSpecificAttenuation(hz(20), 30 as Degrees, 45 as Degrees, NaN)).field).toBe('rainRate');
    expect(rainSpecificAttenuation(hz(20), 30 as Degrees, 45 as Degrees, 0)).toBe(0);
  });
});

describe('atmosphericLossModel builder validation contract', () => {
  it.each([
    [{ rainRate: -1 }, 'Rain rate must be a finite number of at least 0', 'rainRate'],
    [{ cloudLiquidWater: -1 }, 'Cloud liquid water must be a finite number of at least 0', 'cloudLiquidWater'],
    [{ rainHeight: -1 as Kilometers }, 'Rain height must be a finite number of at least 0', 'rainHeight'],
    [{ exceedancePercent: 0.0009 }, 'Exceedance percentage must be between 0.001 and 5', 'exceedancePercent'],
    [{ exceedancePercent: 5.1 }, 'Exceedance percentage must be between 0.001 and 5', 'exceedancePercent'],
    [{ polarizationTilt: NaN as Degrees }, 'Polarisation tilt must be a finite number of degrees', 'polarizationTilt'],
    [{ gasMethod: 'x' as never }, 'Gas method must be \'annex1\' or \'annex2\'', 'gasMethod'],
    [{ gasMethod: 'annex2' as const }, 'gasMethod \'annex2\' needs surfaceMeteorology', 'surfaceMeteorology'],
    [
      { gasMethod: 'annex2' as const, surfaceMeteorology: { pressure: 0, temperature: 290, waterVapourDensity: 5 } },
      'Surface pressure must be a positive number of hPa', 'surfaceMeteorology.pressure',
    ],
    [
      { gasMethod: 'annex2' as const, surfaceMeteorology: { pressure: 1000, temperature: 0, waterVapourDensity: 5 } },
      'Surface temperature must be a positive number of kelvin', 'surfaceMeteorology.temperature',
    ],
    [
      { gasMethod: 'annex2' as const, surfaceMeteorology: { pressure: 1000, temperature: 290, waterVapourDensity: -1 } },
      'Water vapour density must be a finite number of at least 0', 'surfaceMeteorology.waterVapourDensity',
    ],
  ])('rejects %j', (params, message, field) => {
    const e = err(() => atmosphericLossModel(params as never));

    expect(e.message).toBe(message);
    expect(e.field).toBe(field);
  });

  it('accepts inclusive builder limits', () => {
    for (const params of [
      { rainRate: 0 }, { cloudLiquidWater: 0 }, { rainHeight: 0 as Kilometers }, { exceedancePercent: 0.001 }, { exceedancePercent: 5 },
      { gas: false, gasMethod: 'annex2' as const },
    ]) {
      expect(() => atmosphericLossModel(params as never)).not.toThrow();
    }
  });
});
