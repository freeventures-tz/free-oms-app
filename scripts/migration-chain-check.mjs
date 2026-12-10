#!/usr/bin/env node
/**
 * Live upgrade-preservation check from the released v0.14.0 boundary (`20261008000100`).
 *
 * 1. Verifies pinned released migrations in `supabase/release-checks/v0140_migration_manifest.txt`
 *    are untouched and sorted cleanly ahead of any forward migrations.
 * 2. Resets the local database to `20261008000100` (`v0.14.0`).
 * 3. Populates business fixtures across money, stock, production, imprest, till counts,
 *    accountability decisions, and scheduled reports.
 * 4. Runs `supabase/release-checks/v0140_preservation.sql` before and after applying any forward
 *    migrations (`supabase migration up --local`) and requires character-for-character equality.
 * 5. Always runs `supabase db reset` afterwards so later suites inherit a clean database.
 */
import { spawnSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { assertReleasedMigrationsUnchanged } from "./check-released-migrations.mjs";

export const V0140_VERSION = "20261008000100";
export const V0140_PRESERVATION = join("supabase", "release-checks", "v0140_preservation.sql");

const SQL_DIR = join("supabase", "migration-chain");
export const V0140_FIXTURE_FILES = [
  join(SQL_DIR, "85a_mark_v0140_boundary.sql"),
  join(SQL_DIR, "11_build_v005_fixture.sql"),
  join(SQL_DIR, "15_build_v010_funding.sql"),
  join(SQL_DIR, "23_build_v020_report.sql"),
  join(SQL_DIR, "29_build_v030_disbursements.sql"),
  join(SQL_DIR, "33_build_v040_settlements.sql"),
  join(SQL_DIR, "37_build_v050_verifications.sql"),
  join(SQL_DIR, "41_build_v060_send_back.sql"),
  join(SQL_DIR, "45_build_v070_counts.sql"),
  join(SQL_DIR, "49_build_v080_late_count.sql"),
  join(SQL_DIR, "53_build_v090_raises.sql"),
  join(SQL_DIR, "57_build_v0100_reversals.sql"),
  join(SQL_DIR, "61_build_v0110_receipts.sql"),
  join(SQL_DIR, "83b_build_till_ground.sql"),
  join(SQL_DIR, "84c_build_v0130_till_counts.sql"),
  join(SQL_DIR, "85b_build_v0140_accountability.sql"),
];

const SUPABASE_CLI = join("node_modules", "supabase", "dist", "supabase.js");

function projectId() {
  const config = readFileSync(join("supabase", "config.toml"), "utf8");
  const match = config.match(/^\s*project_id\s*=\s*"([^"]+)"/m);
  if (!match) {
    throw new Error("supabase/config.toml has no project_id, so the database container cannot be named");
  }
  return match[1];
}

function run(command, args) {
  const result = spawnSync(command, args, { stdio: "inherit", shell: false });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    throw new Error(`${command} ${args.join(" ")} exited ${result.status}`);
  }
}

function psqlIn(container, path, extraArgs, inheritStdout) {
  const sql = readFileSync(path, "utf8");
  const result = spawnSync(
    "docker",
    [
      "exec",
      "-i",
      container,
      "psql",
      "-U",
      "postgres",
      "-d",
      "postgres",
      "-X",
      "-v",
      "ON_ERROR_STOP=1",
      ...extraArgs,
      "-f",
      "-",
    ],
    {
      input: sql,
      stdio: ["pipe", inheritStdout ? "inherit" : "pipe", "inherit"],
      shell: false,
      encoding: "utf8",
    },
  );
  if (result.error) throw result.error;
  if (result.status !== 0) throw new Error(`${path} failed`);
  return result.stdout ?? "";
}

function readPreservation(container, path) {
  const out = psqlIn(container, path, ["-t", "-A"], false).trim();
  if (!out) {
    throw new Error(`${path} returned nothing, so there is no preservation baseline to compare`);
  }
  return out;
}

/** Validates that the preservation snapshot is non-null, carries digests, and reflects populated fixtures. */
function assertPopulatedSnapshot(line) {
  const fields = line.split("|");
  const emptyAt = fields.findIndex((field) => field.trim() === "");
  if (emptyAt >= 0) {
    throw new Error(
      `field ${emptyAt + 1} of v0140_preservation is empty, which indicates a null digest`,
    );
  }
  if (!fields.some((field) => /^[0-9a-f]{32}$/.test(field))) {
    throw new Error("v0140_preservation returned no md5 digest");
  }
  if (!(Number(fields[0]) > 0 && Number(fields[6]) > 0 && Number(fields[7]) > 0)) {
    throw new Error(
      `v0140_preservation fixture is unexpectedly empty (batches=${fields[0]}, products=${fields[6]}, prices=${fields[7]})`,
    );
  }
  return fields;
}

export function runMigrationChainCheck({
  supabase,
  psqlFile,
  preservation,
  log = console.log,
  error = console.error,
  root = ".",
}) {
  let proofFailure = null;

  try {
    assertReleasedMigrationsUnchanged({ root, log });

    log(`\n=== v0.14.0 live upgrade proof (boundary ${V0140_VERSION}) ===`);
    log("--- resetting to released v0.14.0 boundary ---");
    supabase(["db", "reset", "--version", V0140_VERSION]);

    log("--- building populated fixture across money, stock, imprest, till, and accountability ---");
    for (const file of V0140_FIXTURE_FILES) {
      psqlFile(file);
    }

    log("--- capturing preservation baseline before forward migrations ---");
    const before = preservation(V0140_PRESERVATION);
    const beforeFields = assertPopulatedSnapshot(before);
    log(
      `    batches=${beforeFields[0]}, products=${beforeFields[6]}, prices=${beforeFields[7]}, ledger=${beforeFields[18]}`,
    );

    log("--- applying forward migrations via `supabase migration up --local` ---");
    supabase(["migration", "up", "--local"]);

    log("--- verifying preservation snapshot after upgrade ---");
    const after = preservation(V0140_PRESERVATION);
    if (after !== before) {
      throw new Error(
        `forward migration did not preserve existing v0.14.0 data.\n  before: ${before}\n  after:  ${after}`,
      );
    }
    log("    identical, character for character");
  } catch (failure) {
    proofFailure = failure;
  }

  let restoreFailure = null;
  log("\n--- restoring the fully migrated local database ---");
  try {
    supabase(["db", "reset"]);
  } catch (failure) {
    restoreFailure = failure;
  }

  if (proofFailure) {
    error(`\n!! migration-chain: FAIL — ${proofFailure.message}`);
  }
  if (restoreFailure) {
    error(
      `\n!! migration-chain: could not restore the local database — ${restoreFailure.message}` +
        "\n   Run `npm run db:reset` before any other suite.",
    );
  }
  if (proofFailure || restoreFailure) return 1;

  log("\nmigration-chain: PASS");
  return 0;
}

const invokedDirectly =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  const container = `supabase_db_${projectId()}`;
  process.exit(
    runMigrationChainCheck({
      supabase: (args) => run(process.execPath, [SUPABASE_CLI, ...args]),
      psqlFile: (path) => psqlIn(container, path, [], true),
      preservation: (path) => readPreservation(container, path),
      log: (line) => console.log(line),
      error: (line) => console.error(line),
    }),
  );
}
