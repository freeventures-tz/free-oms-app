#!/usr/bin/env node
/**
 * `npm run check [-- --all]`
 *
 * Runs local verification before opening a pull request or after rebasing. Without `--all`, runs
 * only the fast no-database checks (lockfile, released migrations, lint, types, unit tests, build).
 * With `--all`, also verifies targets point at this checkout's local stack and runs pgTAP, database
 * lint/advisors, RPC contract checks, HTTP integration tests, and Playwright E2E tests.
 */
import { spawnSync } from "node:child_process";
import process from "node:process";

import { assertSafeTargets, testEnvironment } from "./target-guard.mjs";

const args = process.argv.slice(2).filter((arg) => arg !== "--");
let all = false;
for (const arg of args) {
  if (arg === "--all") {
    all = true;
  } else {
    console.error("Usage: npm run check [-- --all]");
    process.exit(2);
  }
}

/** Runs one npm script or node command with timing output, failing fast on non-zero exit. */
function runStep(label, command, commandArgs) {
  console.log(`\n==> ${label}`);
  const started = Date.now();
  let result;
  if (command === "node") {
    result = spawnSync(process.execPath, commandArgs, { stdio: "inherit" });
  } else if (command === "npm" && process.env.npm_execpath) {
    result = spawnSync(process.execPath, [process.env.npm_execpath, ...commandArgs], { stdio: "inherit" });
  } else if (process.platform === "win32") {
    result = spawnSync([command, ...commandArgs].join(" "), { stdio: "inherit", shell: true });
  } else {
    result = spawnSync(command, commandArgs, { stdio: "inherit" });
  }

  const seconds = ((Date.now() - started) / 1000).toFixed(1);
  if (result.error) {
    console.error(`FAIL (${seconds}s): ${label} — ${result.error.message}`);
    process.exit(1);
  }
  if ((result.status ?? 1) !== 0) {
    console.error(`FAIL (${seconds}s): ${label}`);
    process.exit(result.status ?? 1);
  }
  console.log(`PASS (${seconds}s): ${label}`);
}

const totalStarted = Date.now();

runStep("Lockfile matches package.json", "node", ["scripts/testing/lock-check.mjs"]);
runStep("Released migrations unchanged", "npm", ["run", "test:released-migrations"]);
runStep("Lint", "npm", ["run", "lint"]);
runStep("Typecheck", "npm", ["run", "typecheck"]);
runStep("Unit suite", "npm", ["run", "test:unit"]);
runStep("Production build", "npm", ["run", "build"]);

if (all) {
  assertSafeTargets("npm run check -- --all", { env: testEnvironment(process.cwd()), root: process.cwd() });
  runStep("pgTAP database suite", "npm", ["run", "test:db"]);
  runStep("Database lint & advisors", "npm", ["run", "db:advisors"]);
  runStep("RPC signature contracts", "npm", ["run", "test:rpc-contracts"]);
  runStep("HTTP integration suite", "npm", ["run", "test:integration"]);
  runStep("Playwright E2E suite", "npm", ["run", "test:e2e"]);
}

const totalSeconds = ((Date.now() - totalStarted) / 1000).toFixed(1);
console.log(`\nAll checks passed (${totalSeconds}s).`);
