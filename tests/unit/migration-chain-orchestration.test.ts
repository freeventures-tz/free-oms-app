import { cpSync, existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  V0140_FIXTURE_FILES,
  V0140_PRESERVATION,
  V0140_VERSION,
  runMigrationChainCheck,
} from "@/scripts/migration-chain-check.mjs";

const MIGRATIONS = join("supabase", "migrations");
const MANIFEST = join("supabase", "release-checks", "v0140_migration_manifest.txt");

function disposableRoot() {
  const root = mkdtempSync(join(tmpdir(), "oms-migration-chain-"));
  cpSync(MIGRATIONS, join(root, MIGRATIONS), { recursive: true });
  cpSync(MANIFEST, join(root, MANIFEST));
  return root;
}

function validBaseline(overrides: Record<number, string> = {}) {
  const fields = Array.from({ length: 80 }, () => "1");
  fields[33] = "0123456789abcdef0123456789abcdef";
  for (const [index, value] of Object.entries(overrides)) {
    fields[Number(index)] = value;
  }
  return fields.join("|");
}

function runHarness({
  before = validBaseline(),
  after = before,
  restoreError = false,
  editMigration = false,
}: {
  before?: string;
  after?: string;
  restoreError?: boolean;
  editMigration?: boolean;
} = {}) {
  const root = disposableRoot();
  const calls: string[] = [];
  const psqlFiles: string[] = [];
  const logs: string[] = [];
  const errors: string[] = [];
  let reads = 0;

  try {
    if (editMigration) {
      writeFileSync(join(root, MIGRATIONS, "20261008000100_accountability_decisions.sql"), "-- edited\n");
    }

    const code = runMigrationChainCheck({
      root,
      log: (line: string) => logs.push(line),
      error: (line: string) => errors.push(line),
      psqlFile: (file: string) => {
        psqlFiles.push(file);
      },
      preservation: () => {
        reads += 1;
        return reads === 1 ? before : after;
      },
      supabase: (args: string[]) => {
        calls.push(args.join(" "));
        if (restoreError && args.join(" ") === "db reset") {
          throw new Error("restore reset failed");
        }
      },
    });

    return { code, calls, psqlFiles, logs: logs.join("\n"), errors: errors.join("\n") };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

describe("runMigrationChainCheck (v0.14.0 live upgrade proof)", () => {
  it("runs released-history check, builds the v0.14.0 fixture, verifies preservation before/after upgrade, and restores", () => {
    expect(existsSync(V0140_PRESERVATION)).toBe(true);
    const result = runHarness();
    expect(result.code).toBe(0);
    expect(result.errors).toBe("");
    expect(result.logs).toContain("migration-chain: PASS");
    expect(result.calls).toEqual([
      `db reset --version ${V0140_VERSION}`,
      "migration up --local",
      "db reset",
    ]);
    expect(result.psqlFiles).toEqual(V0140_FIXTURE_FILES);
  });

  it("fails without printing PASS when data changes across the upgrade, and still restores the database", () => {
    const result = runHarness({ after: validBaseline({ 0: "2" }) });
    expect(result.code).toBe(1);
    expect(result.errors).toContain("did not preserve");
    expect(result.logs).not.toContain("migration-chain: PASS");
    expect(result.calls.at(-1)).toBe("db reset");
  });

  it("fails when the preservation query returns an empty/null field", () => {
    const result = runHarness({ before: validBaseline({ 34: "" }) });
    expect(result.code).toBe(1);
    expect(result.errors).toContain("is empty");
    expect(result.logs).not.toContain("migration-chain: PASS");
    expect(result.calls.at(-1)).toBe("db reset");
  });

  it("fails when restoring the local database fails after a passing upgrade proof", () => {
    const result = runHarness({ restoreError: true });
    expect(result.code).toBe(1);
    expect(result.errors).toContain("could not restore the local database");
    expect(result.logs).not.toContain("migration-chain: PASS");
  });

  it("refuses before running any database commands when a released migration was edited", () => {
    const result = runHarness({ editMigration: true });
    expect(result.code).toBe(1);
    expect(result.errors).toContain("released migrations must never be edited");
    expect(result.psqlFiles).toEqual([]);
    expect(result.calls).toEqual(["db reset"]);
  });
});
