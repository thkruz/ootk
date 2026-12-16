import type { Kilometers, KilometersPerSecond } from '../../types/types';
import { Matrix } from '../../operations/Matrix';
import { Vector3D } from '../../operations/Vector3D';
import { ConjunctionEvent } from '../ConjunctionEvent';

type Params = ConstructorParameters<typeof ConjunctionEvent>[0];

const base = (over: Partial<Params> = {}): ConjunctionEvent =>
  new ConjunctionEvent({
    tca: { toString: () => 'TCA-STRING' } as never,
    primaryState: {} as never,
    secondaryState: {} as never,
    relativeState: { position: new Vector3D(1 as Kilometers, 2 as Kilometers, 3 as Kilometers) } as never,
    missDistance: 0.5 as Kilometers,
    radialDistance: 0.1 as Kilometers,
    intrackDistance: 0.2 as Kilometers,
    crosstrackDistance: 0.3 as Kilometers,
    relativeVelocity: 7.5 as KilometersPerSecond,
    ...over,
  });

const cov6 = (rows: number[][]): { matrix: Matrix } => {
  const e = Array.from({ length: 6 }, (_, i) => Array.from({ length: 6 }, (_, j) => (i < 3 && j < 3 ? rows[i][j] : [77, 1000][Number(i === j)])));

  return { matrix: new Matrix(e) };
};

describe('ConjunctionEvent constructor', () => {
  it('copies every optional field through unchanged', () => {
    const cc = cov6([[1, 0, 0], [0, 1, 0], [0, 0, 1]]) as never;
    const sv = { volume: 1 } as never;
    const ev = base({
      radialVelocity: 1 as KilometersPerSecond,
      intrackVelocity: 2 as KilometersPerSecond,
      crosstrackVelocity: 3 as KilometersPerSecond,
      combinedCovariance: cc,
      probabilityOfCollision: 1e-5,
      primaryRadius: 0.004 as Kilometers,
      secondaryRadius: 0.001 as Kilometers,
      primaryName: 'P',
      secondaryName: 'S',
      primaryDesignator: 'pd',
      secondaryDesignator: 'sd',
      primaryInternationalDesignator: 'pid',
      secondaryInternationalDesignator: 'sid',
      primaryManeuverable: 'YES',
      secondaryManeuverable: 'N/A',
      primaryEphemerisName: 'pe',
      secondaryEphemerisName: 'se',
      screenVolume: sv,
      primaryCovariance: 'pc' as never,
      secondaryCovariance: 'sc' as never,
    });

    expect([ev.radialVelocity, ev.intrackVelocity, ev.crosstrackVelocity]).toEqual([1, 2, 3]);
    expect(ev.combinedCovariance).toBe(cc);
    expect(ev.probabilityOfCollision).toBe(1e-5);
    expect([ev.primaryRadius, ev.secondaryRadius]).toEqual([0.004, 0.001]);
    expect([ev.primaryName, ev.secondaryName, ev.primaryDesignator, ev.secondaryDesignator]).toEqual(['P', 'S', 'pd', 'sd']);
    expect([ev.primaryInternationalDesignator, ev.secondaryInternationalDesignator]).toEqual(['pid', 'sid']);
    expect([ev.primaryManeuverable, ev.secondaryManeuverable]).toEqual(['YES', 'N/A']);
    expect([ev.primaryEphemerisName, ev.secondaryEphemerisName]).toEqual(['pe', 'se']);
    expect(ev.screenVolume).toBe(sv);
    expect([ev.primaryCovariance, ev.secondaryCovariance]).toEqual(['pc', 'sc']);
    expect([ev.missDistance, ev.radialDistance, ev.intrackDistance, ev.crosstrackDistance, ev.relativeVelocity]).toEqual([0.5, 0.1, 0.2, 0.3, 7.5]);
  });

  it('leaves optional fields undefined when not given', () => {
    const ev = base();

    expect(ev.probabilityOfCollision).toBeUndefined();
    expect(ev.combinedCovariance).toBeUndefined();
    expect(ev.primaryRadius).toBeUndefined();
  });
});

describe('ConjunctionEvent.toString', () => {
  it('prints fixed-precision distances and velocity, one per line', () => {
    expect(base().toString()).toBe([
      '[Conjunction Event]',
      '  TCA: TCA-STRING',
      '  Miss Distance: 0.500000 km',
      '    Radial:     0.100000 km',
      '    Intrack:    0.200000 km',
      '    Crosstrack: 0.300000 km',
      '  Relative Velocity: 7.500000 km/s',
    ].join('\n'));
  });

  it('adds Pc in exponential form, including an exact zero', () => {
    expect(base({ probabilityOfCollision: 1.5e-5 }).toString()).toContain('\n  Probability of Collision: 1.500000e-5');
    expect(base({ probabilityOfCollision: 0 }).toString()).toContain('Probability of Collision: 0.000000e+0');
  });

  it('prints the combined hard-body radius only when both radii are known', () => {
    const both = base({ primaryRadius: 0.0041 as Kilometers, secondaryRadius: 0.0019 as Kilometers }).toString();

    expect(both).toContain('  Combined Hard Body Radius: 0.006 km');
    expect(base({ primaryRadius: 0.004 as Kilometers }).toString()).not.toContain('Hard Body');
    expect(base({ secondaryRadius: 0.004 as Kilometers }).toString()).not.toContain('Hard Body');
    expect(base({ primaryRadius: 0 as Kilometers, secondaryRadius: 0 as Kilometers }).toString()).toContain('Combined Hard Body Radius: 0.000 km');
  });
});

describe('ConjunctionEvent.isHighRisk', () => {
  it('distance test is strict less-than the threshold (default 1 km)', () => {
    expect(base({ missDistance: 0.999 as Kilometers }).isHighRisk()).toBe(true);
    expect(base({ missDistance: 1 as Kilometers }).isHighRisk()).toBe(false);
    expect(base({ missDistance: 5 as Kilometers }).isHighRisk(5 as Kilometers)).toBe(false);
    expect(base({ missDistance: 5 as Kilometers }).isHighRisk(5.1 as Kilometers)).toBe(true);
  });

  it('Pc test is strict greater-than the threshold (default 1e-4) and needs a Pc', () => {
    const far = 100 as Kilometers;

    expect(base({ missDistance: far, probabilityOfCollision: 1.0001e-4 }).isHighRisk()).toBe(true);
    expect(base({ missDistance: far, probabilityOfCollision: 1e-4 }).isHighRisk()).toBe(false);
    expect(base({ missDistance: far, probabilityOfCollision: 1e-9 }).isHighRisk()).toBe(false);
    expect(base({ missDistance: far }).isHighRisk()).toBe(false);
    expect(base({ missDistance: far, probabilityOfCollision: 1e-6 }).isHighRisk(1 as Kilometers, 1e-7)).toBe(true);
    // Pc = 0 with a zero threshold is not high risk
    expect(base({ missDistance: far, probabilityOfCollision: 0 }).isHighRisk(1 as Kilometers, 0)).toBe(false);
  });

  it('either criterion alone is enough', () => {
    expect(base({ missDistance: 0.1 as Kilometers, probabilityOfCollision: 0 }).isHighRisk()).toBe(true);
  });
});

describe('ConjunctionEvent.getMahalanobisDistance', () => {
  it('is undefined without a combined covariance', () => {
    expect(base().getMahalanobisDistance()).toBeUndefined();
  });

  it('diagonal covariance: sqrt(sum x_i^2 / var_i)', () => {
    const ev = base({ combinedCovariance: cov6([[1, 0, 0], [0, 4, 0], [0, 0, 9]]) as never });

    expect(ev.getMahalanobisDistance()).toBeCloseTo(Math.sqrt(3), 12);
  });

  it('uses the position block only and honours cross-correlation: [[2,1],[1,2]] with r = (1,2) gives sqrt(2)', () => {
    const ev = base({
      relativeState: { position: new Vector3D(1 as Kilometers, 2 as Kilometers, 0 as Kilometers) } as never,
      combinedCovariance: cov6([[2, 1, 0], [1, 2, 0], [0, 0, 1]]) as never,
    });

    expect(ev.getMahalanobisDistance()).toBeCloseTo(Math.SQRT2, 12);
  });

  it('is zero for a zero relative position and scales linearly with it', () => {
    const cov = cov6([[1, 0, 0], [0, 1, 0], [0, 0, 1]]) as never;
    const at = (x: number) => base({ relativeState: { position: new Vector3D(x as Kilometers, 0 as Kilometers, 0 as Kilometers) } as never, combinedCovariance: cov }).getMahalanobisDistance();

    expect(at(0)).toBe(0);
    expect(at(3)).toBeCloseTo(3, 12);
    expect(at(6)).toBeCloseTo(6, 12);
  });

  it('is undefined for a singular covariance', () => {
    const ev = base({ combinedCovariance: cov6([[0, 0, 0], [0, 0, 0], [0, 0, 0]]) as never });

    expect(ev.getMahalanobisDistance()).toBeUndefined();
  });
});
