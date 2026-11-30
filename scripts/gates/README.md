# Code-quality gates (ootk)

Lineage: copied from keeptrack-space `scripts/gates` at keeptrack-space `scripts/gates` at develop d5a95bb7a, 2026-11-29 (earlier code gates came from 855850e2f). Adapted: scope is `src/`
minus `src/external` and test files; base is the merge-base with `develop` (`origin/develop`); coverage is `coverage/lcov.info` only; the TypeScript
compiler API is the repo's own `typescript` (5.9); no plugins-pro submodule handling; `test-lint` does not scan generators. The approach comes from
unclebob/crapper and unclebob/dryer, reimplemented in TS (no code copied from those projects).

Usage, gate definitions and thresholds are the same as in keeptrack-space (CRAP >= 10, DRY Jaccard >= 0.8, deps rules, test-lint). Changed code must
pass; unchanged code only warns. Nothing is wired into husky or CI.

```
pnpm exec vitest run --coverage --coverage.reporter=lcov --coverage.reportOnFailure   # produces coverage/lcov.info
pnpm exec tsx scripts/gates/run.ts                  # four gates, changed code only
pnpm exec tsx scripts/gates/run.ts crap dry --all   # baseline, exit 0
pnpm exec vitest run scripts/gates                  # gate unit tests
```

Output: tables on stdout, `.metrics/<gate>.json` (gitignored).

`deps-rules.json`: three starting rules, all `confirmed: false` (violations warn only). `astronomy-engine` is a devDependency but is bundled by tsup
(`noExternal`), so it is not in the dev-package rule.

## Mutation (gates 2 and 3): `mutate.ts`

Copied from keeptrack-space `scripts/gates` at develop d5a95bb7a (`mutate.ts`, `mutate.vitest.config.ts`, `lib/mutants.ts`, `lib/testmap.ts`, `lib/covmap.ts` and their tests). Adapted: plain
`typescript` import in `lib/mutants.ts`; `mutate.vitest.config.ts` extends ootk's `vitest.config.mts`; `lib/testmap.ts` scans `src` and `test` minus
`test/integration`, `test/sgp4/sgp4prop`, `test/sgp4/full-catalog`; no plugins-pro handling. Needs `coverage/lcov.info` (see above). Nothing is wired into husky or CI.

```
pnpm exec tsx scripts/gates/run.ts mutate --scan                                   # mutant counts per kind, no test runs
pnpm exec tsx scripts/gates/run.ts mutate --kind=empty --max-minutes=60            # gate 3: each function body emptied
pnpm exec tsx scripts/gates/run.ts mutate --kind=operator --max-minutes=60         # gate 2: operator/literal flips
pnpm exec tsx scripts/gates/run.ts mutate --report [--kind=empty|operator]         # killed/survived, worst functions
pnpm exec tsx scripts/gates/run.ts mutate --build-covmap [--workers=N] [--max-minutes=N] [--restart]
```

Other flags: `--workers`, `--limit=N`, `--files=substr`, `--mutate-all`, `--no-covmap`. Journal: `.metrics/mutate/journal.jsonl` (append-only; rerun the same
command to resume; create `.metrics/mutate/STOP` or press Ctrl+C to stop, in-flight mutants finish). Report: `.metrics/mutate/report.md` and `.metrics/mutate.json`.
Without a coverage map the runner selects tests from the import graph (slower, about 12 mutants/min on the dev box); run `--build-covmap` first for long runs.
Mutated text is served from a per-worker overlay; source files are never edited. The keeptrack-space README has the full design notes (module cache, kill-first order, timeouts).

## Property tests

`src/**/__tests__/*.property.test.ts` use fast-check. A property known to fail is kept as `it.fails` with the counterexample in a comment.
