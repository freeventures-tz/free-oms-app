#!/usr/bin/env node
/**
 * Checks that every released SQL migration is byte-for-byte unchanged and stays first in order.
 *
 * Uses Node built-ins only so static CI jobs can run it without database dependencies. Line
 * endings are normalized to LF before hashing so Windows checkouts and Linux runners agree on the
 * exact repository bytes that hosted Supabase already applied.
 */

import { createHash } from "node:crypto";
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const DEFAULT_MANIFEST = join("supabase", "release-checks", "v0140_migration_manifest.txt");

/**
 * Verifies every migration listed in `manifestPath` exists, matches its SHA-256 digest (after CRLF
 * normalization), and sorts as the unbroken prefix of `supabase/migrations/*.sql`.
 */
export function assertReleasedMigrationsUnchanged({
  root = ".",
  manifestPath = DEFAULT_MANIFEST,
  log = console.log,
} = {}) {
  const manifest = readFileSync(join(root, manifestPath), "utf8")
    .split(/\r?\n/)
    .filter((line) => line.trim() && !line.startsWith("#"))
    .map((line) => {
      const [digest, name] = line.trim().split(/\s+/);
      return { digest, name };
    });

  if (manifest.length === 0) {
    throw new Error(`released migration manifest is empty: ${manifestPath}`);
  }

  const moved = [];
  for (const { digest, name } of manifest) {
    const path = join(root, "supabase", "migrations", name);
    let actual;
    try {
      actual = createHash("sha256")
        .update(readFileSync(path, "utf8").replace(/\r\n/g, "\n"))
        .digest("hex");
    } catch {
      moved.push(`${name} is missing`);
      continue;
    }
    if (actual !== digest) moved.push(`${name} changed`);
  }

  if (moved.length > 0) {
    throw new Error(
      `released migrations must never be edited: ${moved.join(", ")}. Correct a released ` +
        "migration with a NEW forward migration, never by rewriting history the hosted database " +
        "has already applied.",
    );
  }

  // Nothing may be inserted among released migrations: new files must sort strictly after them.
  const onDisk = readdirSync(join(root, "supabase", "migrations"))
    .filter((name) => name.endsWith(".sql"))
    .sort();
  const released = manifest.map((entry) => entry.name);
  const prefix = onDisk.slice(0, released.length);

  if (prefix.join("|") !== released.join("|")) {
    throw new Error(
      `the released migrations are no longer the first ${released.length} in the chain: ` +
        `found ${prefix.join(", ")}`,
    );
  }

  log(
    `--- ${released.length} released migrations unchanged; ` +
      `${onDisk.length - released.length} new after them ---`,
  );
}

const invokedDirectly =
  Boolean(process.argv[1]) && resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (invokedDirectly) {
  try {
    assertReleasedMigrationsUnchanged();
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    console.error(message);
    process.exit(1);
  }
}
