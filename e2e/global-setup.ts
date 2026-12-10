import { randomUUID } from "node:crypto";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

import { config } from "dotenv";

config({ path: ".env.test.local", quiet: true });
config({ path: ".env.local", quiet: true });

import { provisionAccountWithApi, provisionBootstrapDirector } from "@/lib/admin/provisioning";
import { runScheduledReport } from "@/tests/support/scheduled-report";
import { createClient } from "@supabase/supabase-js";
import { adminApi, createAdminClient } from "@/lib/supabase/admin";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";
import { derivedAuthIdentifier } from "@/lib/auth/phone-identity";
import type { AppRole } from "@/lib/auth/roles";
import { assertSafeTargets } from "@/scripts/testing/target-guard.mjs";

export type Credentials = { phone: string; password: string };
export type GatedCredentials = Credentials & { userId: string };

export type E2EFixtures = {
  director: Credentials;
  manager: Credentials;
  salesRep: Credentials;
  cashier: Credentials;
  /**
   * Dedicated account for sign-out E2E tests. `/auth/sign-out` signs out globally and revokes every
   * refresh token for that user, so sign-out tests must never share an account with other specs.
   */
  signOutUser: Credentials;
  gated: Record<"desktop", GatedCredentials>;
  gatedCrash: Record<"desktop", GatedCredentials>;
};

export const FIXTURES_PATH = join(process.cwd(), "e2e", ".fixtures.json");

function randomPhone(): string {
  let digits = "7";
  for (let i = 0; i < 8; i++) digits += String(Math.floor(Math.random() * 10));
  return `+255${digits}`;
}

type DirectorApi = ReturnType<ReturnType<typeof createClient>["schema"]>;

async function provisionAs(
  directorApi: DirectorApi,
  role: AppRole,
  name: string,
): Promise<{ phone: string; password: string; userId: string }> {
  const phone = randomPhone();
  const created = await provisionAccountWithApi(directorApi, {
    fullName: name,
    phoneE164: phone,
    role,
    idempotencyKey: randomUUID(),
  });
  if (!created.ok) throw new Error(`fixture ${role} failed: ${created.reason}`);
  return { phone, password: created.temporaryPassword, userId: created.userId };
}

/** Completes the first-login gate using the identical service bridge the server uses. */
async function completeGate(userId: string, password: string): Promise<void> {
  const admin = createAdminClient();
  const service = adminApi(admin);

  const { data: begun } = await service.rpc("service_begin_first_login", { p_user_id: userId });
  const operationId = begun?.operation?.id as string;
  const token = randomUUID();

  await admin.auth.admin.updateUserById(userId, {
    password,
    app_metadata: {
      fv_first_login: { operation_id: operationId, token, changed_at: new Date().toISOString() },
    },
  });
  await service.rpc("service_record_first_login_password_changed", {
    p_operation_id: operationId,
    p_user_id: userId,
    p_auth_evidence: token,
  });
  await service.rpc("service_complete_first_login", {
    p_user_id: userId,
    p_operation_id: operationId,
  });
}

async function makeLiveAccount(
  directorApi: DirectorApi,
  role: AppRole,
  name: string,
): Promise<{ phone: string; password: string }> {
  const account = await provisionAs(directorApi, role, name);
  await completeGate(account.userId, account.password);
  return { phone: account.phone, password: account.password };
}

async function directorSession(phone: string, password: string): Promise<DirectorApi> {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL!;
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY!;
  const response = await fetch(`${url}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: key, "Content-Type": "application/json" },
    body: JSON.stringify({ email: derivedAuthIdentifier(phone), password }),
  });
  const body = await response.json();
  if (response.status !== 200) throw new Error(`director sign-in failed: ${JSON.stringify(body)}`);

  return createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: `Bearer ${body.access_token}` } },
  }).schema("api");
}

export default async function globalSetup(): Promise<void> {
  assertSafeTargets("E2E");

  const directorPhone = randomPhone();
  const bootstrapped = await provisionBootstrapDirector({
    fullName: "E2E Director",
    phoneE164: directorPhone,
    idempotencyKey: randomUUID(),
  });

  if (!bootstrapped.ok) {
    throw new Error(
      `bootstrap failed: ${bootstrapped.reason}. E2E needs a clean database — ` +
        "`npm run test:e2e` resets it, so run the suite through that script.",
    );
  }

  const directorPassword = generateTemporaryPassword();
  await completeGate(bootstrapped.userId, directorPassword);

  const directorApi = await directorSession(directorPhone, directorPassword);

  const [salesRep, cashier, manager, signOutUser, crashCreated, gatedCreated] = await Promise.all([
    makeLiveAccount(directorApi, "sales_rep", "E2E Sales Rep"),
    makeLiveAccount(directorApi, "cashier", "E2E Cashier"),
    makeLiveAccount(directorApi, "manager", "E2E Manager"),
    makeLiveAccount(directorApi, "sales_rep", "E2E Sign Out User"),
    provisionAs(directorApi, "cashier", "E2E Crash desktop"),
    provisionAs(directorApi, "cashier", "E2E Newcomer desktop"),
  ]);

  const fixtures: E2EFixtures = {
    director: { phone: directorPhone, password: directorPassword },
    manager,
    salesRep,
    cashier,
    signOutUser,
    gated: { desktop: gatedCreated },
    gatedCrash: { desktop: crashCreated },
  };

  writeFileSync(FIXTURES_PATH, JSON.stringify(fixtures, null, 2));

  // Fired last so yesterday's report delivers to the provisioned Director and Manager.
  const report = runScheduledReport();
  if (!report.ok) throw new Error(`the scheduled report could not be generated: ${report.reason}`);
}
