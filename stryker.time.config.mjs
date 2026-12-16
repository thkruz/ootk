import config from './stryker.config.json' with { type: 'json' };

// Limit discovery in Vitest. Stryker 10.1.1's --testFiles activates static
// mutations after module initialization, which produces false survivors.
export default {
  ...config,
  mutate: ['src/time/*.ts'],
  vitest: { ...config.vitest, dir: 'src/time', related: false },
};
