// Dead-code report config (knip). Report only: nothing here deletes or fixes.
// This file is executed code (knip loads it with jiti), so it is owned in
// .github/CODEOWNERS and the guard test keeps it free of imports and env reads.
// Every ignore entry carries a reason; every flag is checked by hand before a delete.
const testsAndConfigs = [
  // Test files are run by vitest or Playwright from several configs knip cannot all follow.
  'tests/**/*.{spec,test}.{js,mjs,ts}',
  'test/**/*.test.js',
  // Test hooks wired by name from the configs (global setup, reporters, fixtures).
  'tests/config/*.js',
  'tests/shared/*.js',
  'tests/e2e/test-cleanup-fixture.js',
  // Config files chosen by `--config` on a command line, which knip does not read.
  'vitest*.config.{js,mjs,mts,ts}',
  'playwright*.config.{js,mjs,mts,ts}',
  'stryker*.conf.{js,mjs}',
];

export default {
  workspaces: {
    '.': {
      // The heartbeat Worker's entry is named in its wrangler.toml, which has no package.json for knip to read.
      entry: [...testsAndConfigs, 'workers/heartbeat/src/index.ts'],
      ignore: [
        // Served to browsers and generated test ids gate CI; AGENTS.md: never delete web/shared.
        'web/shared/**',
        // The report tool itself is started by the workflow, not imported.
        'tools/knip/**',
        // Run by the Claude Code harness and the hardening scripts, never imported.
        '.claude/**',
        // Request scripts inside the Bruno collections load these by path from YAML, which knip cannot read.
        'bruno/**/lib/*.js',
        // Kept on purpose as reference and proof material, not shipped; a person decides if it goes.
        'reference/**',
        // Same: proof-of-concept code kept for reference, not shipped.
        'proofs/**',
      ],
      ignoreBinaries: [
        // Load-test tool installed in its own CI job, not an npm package.
        'k6',
        // Secrets tool on the staging runner, not an npm package.
        'doppler',
      ],
    },
    'packages/flags': {
      entry: [
        'tests/**/*.test.ts',
        'tests/adapter-spec.ts',
        'scripts/*.mjs',
        'vitest*.config.ts',
        'eslint.config.mjs',
      ],
    },
    'workers/oursharedevents': {
      entry: testsAndConfigs,
      // Its vitest configs import the worker's own packages, which this job does not install
      // (installing them needs the pinned hub). The test files are listed as entries above instead.
      vitest: false,
      ignore: [
        // The one sanctioned AI seam: dormant on purpose, CODEOWNERS-locked (ADR-014).
        'src/lib/ai-sanitization.ts',
      ],
      ignoreDependencies: [
        // Types-only package that @stryker-mutator/core installs; the configs import its types.
        '@stryker-mutator/api',
      ],
    },
  },
};
