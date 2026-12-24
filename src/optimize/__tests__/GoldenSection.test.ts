import { GoldenSection } from '../GoldenSection';

describe('GoldenSection', () => {
  it.each([false, true])('chooses the best remaining float when probes coincide (maximize %s)', (solveMax) => {
    const start = 1_700_000_000;
    const tick = 2 ** -22;

    for (const index of [0, 1, 2, 3, 4]) {
      const optimum = start + index * tick;
      let calls = 0;
      const result = GoldenSection.search((x) => {
        if (++calls > 20) {
          throw new Error('Golden section failed to shrink the interval');
        }

        return (solveMax ? -1 : 1) * (x - optimum) ** 2;
      }, start, start + 4 * tick, { tolerance: 1e-9, solveMax });

      expect(result).toBe(optimum);
    }
  });

  test('finds minimum of a unimodal function', () => {
    const objectiveFunction = (x: number) => (x - 2) ** 2; // A simple parabola with minimum at x=2
    const result = GoldenSection.search(objectiveFunction, 0, 4, { tolerance: 0.001 });

    expect(result).toBeCloseTo(2, 3); // Expect the result to be close to 2
  });

  test('finds maximum of a unimodal function', () => {
    const objectiveFunction = (x: number) => -((x - 3) ** 2) + 9; // A simple parabola with maximum at x=3
    const result = GoldenSection.search(objectiveFunction, 0, 6, { tolerance: 0.001, solveMax: true });

    expect(result).toBeCloseTo(3, 3); // Expect the result to be close to 3
  });

  test('handles edge cases with tolerance', () => {
    const objectiveFunction = (x: number) => (x - 1) ** 2; // Minimum at x=1
    const result = GoldenSection.search(objectiveFunction, 0, 2, { tolerance: 1e-10 });

    expect(result).toBeCloseTo(1, 9); // Expect the result to be very close to 1
  });
});
