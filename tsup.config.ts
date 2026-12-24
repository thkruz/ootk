import { defineConfig } from 'tsup';

export default defineConfig({
  entry: ['src/main.ts'],
  format: ['esm', 'cjs'],
  dts: { resolve: ['astronomy-engine'] },
  // import.meta.url shim for the CJS build (Sgp4WasmBase default artifact resolution)
  shims: true,
  // Keep public names and the bundled Earth orientation series within the size budget.
  minifyWhitespace: true,
  splitting: false,
  sourcemap: false,
  clean: true,
  target: 'es2022',
  outDir: 'dist',
  treeshake: true,
  noExternal: ['astronomy-engine'],
});
