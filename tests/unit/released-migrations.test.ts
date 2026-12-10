// @vitest-environment node
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  assertReleasedMigrationsUnchanged,
  DEFAULT_MANIFEST,
} from "@/scripts/check-released-migrations.mjs";

function disposableMigrationsRoot() {
  const root = mkdtempSync(join(tmpdir(), "oms-released-migrations-"));
  cpSync("supabase/migrations", join(root, "supabase", "migrations"), { recursive: true });
  cpSync(DEFAULT_MANIFEST, join(root, DEFAULT_MANIFEST));
  return root;
}

function currentForwardMigrationCount(): number {
  const total = readdirSync("supabase/migrations").filter((name) => name.endsWith(".sql")).length;
  return total - 57;
}

describe("released migration immutability", () => {
  it("accepts the current repository with all 57 v0.14.0 migrations intact", () => {
    const forward = currentForwardMigrationCount();
    expect(forward).toBeGreaterThanOrEqual(0);
    const messages: string[] = [];
    assertReleasedMigrationsUnchanged({
      root: process.cwd(),
      log: (line: string) => messages.push(line),
    });
    expect(messages[0]).toContain(`57 released migrations unchanged; ${forward} new after them`);
  });

  it("normalizes CRLF line endings so Windows checkouts match LF repository digests", () => {
    const root = disposableMigrationsRoot();
    try {
      const target = join(root, "supabase", "migrations", "20261008000100_accountability_decisions.sql");
      const crlf = readFileSync(target, "utf8").replace(/\r?\n/g, "\r\n");
      writeFileSync(target, crlf, "utf8");
      const messages: string[] = [];
      assertReleasedMigrationsUnchanged({ root, log: (line: string) => messages.push(line) });
      expect(messages[0]).toContain("57 released migrations unchanged");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses edits to migration 57 (v0.14.0)", () => {
    const root = disposableMigrationsRoot();
    try {
      const target = join(root, "supabase", "migrations", "20261008000100_accountability_decisions.sql");
      writeFileSync(target, `${readFileSync(target, "utf8")} `, "utf8");
      expect(() => assertReleasedMigrationsUnchanged({ root, log: () => {} })).toThrow(
        /released migrations must never be edited: 20261008000100_accountability_decisions\.sql changed/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses deleting a released migration", () => {
    const root = disposableMigrationsRoot();
    try {
      unlinkSync(join(root, "supabase", "migrations", "20261008000100_accountability_decisions.sql"));
      expect(() => assertReleasedMigrationsUnchanged({ root, log: () => {} })).toThrow(
        /20261008000100_accountability_decisions\.sql is missing/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("refuses inserting a migration that sorts before or between released migrations", () => {
    const root = disposableMigrationsRoot();
    try {
      writeFileSync(
        join(root, "supabase", "migrations", "20261007500000_out_of_order.sql"),
        "-- out of order\n",
        "utf8",
      );
      expect(() => assertReleasedMigrationsUnchanged({ root, log: () => {} })).toThrow(
        /no longer the first 57 in the chain/,
      );
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it("permits adding new migrations strictly after migration 57", () => {
    const forward = currentForwardMigrationCount();
    const root = disposableMigrationsRoot();
    try {
      writeFileSync(
        join(root, "supabase", "migrations", "20991231235959_next_feature.sql"),
        "-- forward migration\n",
        "utf8",
      );
      const messages: string[] = [];
      assertReleasedMigrationsUnchanged({ root, log: (line: string) => messages.push(line) });
      expect(messages[0]).toContain(`57 released migrations unchanged; ${forward + 1} new after them`);
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });
});
