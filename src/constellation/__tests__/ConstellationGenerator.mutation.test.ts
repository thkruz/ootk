import { Degrees, Kilometers, ValidationError } from '../../main';
import { ConstellationGenerator } from '../ConstellationGenerator';

const epoch = new Date('2024-01-01T00:00:00Z');
const alt = 550 as Kilometers;
const inc = 53 as Degrees;

function catchWalker(a: number, i: number, t: number, p: number, f: number): ValidationError {
  try {
    ConstellationGenerator.walker(a as Kilometers, i as Degrees, t, p, f, epoch);
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('expected walker to throw');
}

function catchPattern(pattern: string, a?: number, i?: number): ValidationError {
  try {
    ConstellationGenerator.fromPattern(pattern, epoch, a as Kilometers | undefined, i as Degrees | undefined);
  } catch (e) {
    return e as ValidationError;
  }
  throw new Error('expected fromPattern to throw');
}

describe('ConstellationGenerator validation details', () => {
  it('rejects altitude 0 as non-positive with field and value', () => {
    const e = catchWalker(0, 53, 6, 2, 0);

    expect(e).toBeInstanceOf(ValidationError);
    expect(e.message).toBe('Altitude must be positive');
    expect(e.field).toBe('altitude');
    expect(e.value).toBe(0);
  });

  it('rejects negative altitude as non-positive', () => {
    expect(catchWalker(-5, 53, 6, 2, 0).message).toBe('Altitude must be positive');
  });

  it('rejects altitude just below 160 km with the atmosphere message', () => {
    const e = catchWalker(159.9, 53, 6, 2, 0);

    expect(e.message).toBe('Altitude must be at least 160 km (above dense atmosphere)');
    expect(e.field).toBe('altitude');
    expect(e.value).toBe(159.9);
  });

  it('accepts exactly 400000 km and rejects just above', () => {
    expect(ConstellationGenerator.walker(400000 as Kilometers, inc, 1, 1, 0, epoch)).toHaveLength(1);

    const e = catchWalker(400000.1, 53, 1, 1, 0);

    expect(e.message).toBe('Altitude must be less than 400,000 km (lunar distance)');
    expect(e.field).toBe('altitude');
    expect(e.value).toBe(400000.1);
  });

  it('reports inclination errors with field and value', () => {
    const e = catchWalker(550, 180.5, 6, 2, 0);

    expect(e.message).toBe('Inclination must be between 0 and 180 degrees');
    expect(e.field).toBe('inclination');
    expect(e.value).toBe(180.5);
    expect(catchWalker(550, -0.5, 6, 2, 0).value).toBe(-0.5);
  });

  it('reports non-positive and fractional totals', () => {
    for (const bad of [0, -3, 2.5]) {
      const e = catchWalker(550, 53, bad, 1, 0);

      expect(e.message).toBe('Total satellites must be a positive integer');
      expect(e.field).toBe('totalSats');
      expect(e.value).toBe(bad);
    }
  });

  it('reports invalid plane counts: zero, negative and fractional', () => {
    for (const bad of [0, -2, 2.5]) {
      const e = catchWalker(550, 53, 5, bad, 0);

      expect(e.message).toBe('Number of planes must be a positive integer');
      expect(e.field).toBe('planes');
      expect(e.value).toBe(bad);
    }
  });

  it('reports non-divisible totals with the interpolated counts', () => {
    const e = catchWalker(550, 53, 7, 3, 0);

    expect(e.message).toBe('Total satellites (7) must be divisible by number of planes (3)');
    expect(e.field).toBe('totalSats');
    expect(e.value).toBe(7);
  });

  it('reports invalid phasing including the upper bound in the message', () => {
    for (const bad of [-1, 3, 1.5]) {
      const e = catchWalker(550, 53, 9, 3, bad);

      expect(e.message).toBe('Phasing factor must be an integer from 0 to 2');
      expect(e.field).toBe('phasing');
      expect(e.value).toBe(bad);
    }
  });

  it('accepts the largest valid phasing (planes - 1)', () => {
    expect(ConstellationGenerator.walker(alt, inc, 9, 3, 2, epoch)).toHaveLength(9);
  });
});

describe('ConstellationGenerator pattern error details', () => {
  it('reports missing altitude with field and undefined value', () => {
    const e = catchPattern('24/3/1');

    expect(e.message).toBe('Altitude must be provided either in pattern (e.g., "550:53:24/3/1") or as parameter');
    expect(e.field).toBe('altitude');
    expect(e.value).toBeUndefined();
  });

  it('reports missing inclination when only altitude is supplied', () => {
    const e = catchPattern('24/3/1', 550);

    expect(e.message).toBe('Inclination must be provided either in pattern (e.g., "550:53:24/3/1") or as parameter');
    expect(e.field).toBe('inclination');
    expect(e.value).toBeUndefined();
  });

  it('reports a non-numeric altitude in an extended pattern', () => {
    const e = catchPattern('abc:53:24/3/1');

    expect(e.message).toBe('Invalid altitude in pattern');
    expect(e.field).toBe('pattern');
    expect(e.value).toBe('abc:53:24/3/1');
  });

  it('reports a non-numeric inclination in an extended pattern', () => {
    const e = catchPattern('550:xyz:24/3/1');

    expect(e.message).toBe('Invalid inclination in pattern');
    expect(e.field).toBe('pattern');
    expect(e.value).toBe('550:xyz:24/3/1');
  });

  it('reports an invalid colon count', () => {
    const e = catchPattern('550:53:24:3/1');

    expect(e.message).toBe('Invalid pattern format. Use "T/P/F" or "altitude:inclination:T/P/F"');
    expect(e.field).toBe('pattern');
    expect(e.value).toBe('550:53:24:3/1');
  });

  it('reports a two-part colon pattern as invalid format', () => {
    expect(catchPattern('550:24/3/1', 550, 53).message).toContain('Invalid pattern format');
  });

  it('reports a wrong number of slash parts, keeping the original pattern as value', () => {
    const e = catchPattern(' 24/3 ', 550, 53);

    expect(e.message).toBe('Walker pattern must be in format "T/P/F" (e.g., "24/3/1")');
    expect(e.field).toBe('pattern');
    expect(e.value).toBe(' 24/3 ');
    expect(catchPattern('24/3/1/0', 550, 53).message).toContain('format "T/P/F"');
  });

  it('reports non-integer values when any one of T, P or F is non-numeric', () => {
    for (const p of ['x/3/1', '24/x/1', '24/3/x']) {
      const e = catchPattern(p, 550, 53);

      expect(e.message).toBe('Walker pattern values must be integers');
      expect(e.field).toBe('pattern');
      expect(e.value).toBe(p);
    }
  });

  it('parses an extended pattern surrounded by whitespace into exact altitude and inclination', () => {
    const sats = ConstellationGenerator.fromPattern('  600:98:6/2/1  ', epoch);

    expect(sats).toHaveLength(6);
    expect(sats[0].inclination).toBeCloseTo(98, 2);
  });

  it('names satellites Walker-P<plane>-S<index> starting at 1', () => {
    const sats = ConstellationGenerator.walker(alt, inc, 4, 2, 0, epoch);

    expect(sats.map((s) => s.name)).toEqual(['Walker-P1-S1', 'Walker-P1-S2', 'Walker-P2-S1', 'Walker-P2-S2']);
  });
});
