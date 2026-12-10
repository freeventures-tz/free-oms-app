import { defineConfig } from "vitest/config";

/**
 * Three projects, because they have different jobs and different costs.
 *
 *   unit           — pure logic and PostgREST loader tests in Node, no network. Opt into jsdom
 *                    per file with `@vitest-environment jsdom` when DOM testing is needed.
 *   integration    — real HTTP against the LOCAL Supabase stack (auth, storage, PostgREST embeds,
 *                    dropped responses, and concurrency invariants).
 *   report-workers — multi-session psql concurrency/timeout/lease suites for the scheduled report
 *                    procedure, path-gated in CI on migration or worker-harness changes.
 */
export default defineConfig({
  resolve: { tsconfigPaths: true },
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: "unit",
          environment: "node",
          globals: true,
          include: ["tests/unit/**/*.test.{ts,tsx}"],
          setupFiles: ["tests/setup/unit.ts"],
        },
      },
      {
        extends: true,
        test: {
          name: "integration",
          environment: "node",
          globals: true,
          include: ["tests/integration/**/*.test.ts"],
          exclude: [
            "tests/integration/report-claim-concurrency.test.ts",
            "tests/integration/report-generation-timeout.test.ts",
            "tests/integration/report-lease-expiry.test.ts",
          ],
          setupFiles: ["tests/setup/integration.ts"],
          // Bootstraps the one Director the whole run shares. Exactly one bootstrap is permitted
          // per database, so it cannot be per-file.
          globalSetup: ["tests/setup/integration-global.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          // Provisioning tests share one bootstrap job and one Auth instance, so they run in order.
          fileParallelism: false,
        },
      },
      {
        extends: true,
        test: {
          name: "report-workers",
          environment: "node",
          globals: true,
          include: [
            "tests/integration/report-claim-concurrency.test.ts",
            "tests/integration/report-generation-timeout.test.ts",
            "tests/integration/report-lease-expiry.test.ts",
          ],
          setupFiles: ["tests/setup/integration.ts"],
          testTimeout: 60_000,
          hookTimeout: 60_000,
          fileParallelism: false,
        },
      },
    ],
  },
});
