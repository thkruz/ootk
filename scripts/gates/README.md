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

Mutation testing is not part of these gates; OOTK uses Stryker (`stryker.config.json`, `pnpm exec stryker run`).

## Property tests

`src/**/__tests__/*.property.test.ts` use fast-check. A property known to fail is kept as `it.fails` with the counterexample in a comment.
