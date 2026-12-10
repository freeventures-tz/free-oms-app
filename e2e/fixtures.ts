import { readFileSync } from "node:fs";

import { expect, type Page, type TestInfo } from "@playwright/test";

import { randomUUID } from "node:crypto";

import { adminApi, createAdminClient } from "@/lib/supabase/admin";
import {
  FIXTURES_PATH,
  type E2EFixtures,
  type GatedCredentials,
} from "./global-setup";

export function fixtures(): E2EFixtures {
  return JSON.parse(readFileSync(FIXTURES_PATH, "utf8")) as E2EFixtures;
}

/** Gated first-login fixture for desktop (`authentication.spec.ts`). */
export function gatedFor(testInfo: TestInfo): GatedCredentials {
  if (testInfo.project.name !== "desktop") {
    throw new Error(`gated fixture only provisioned for desktop, got ${testInfo.project.name}`);
  }
  return fixtures().gated.desktop;
}

/** Dedicated gated fixture for Auth-crash first-login recovery (`authentication.spec.ts`). */
export function gatedCrashFor(testInfo: TestInfo): GatedCredentials {
  if (testInfo.project.name !== "desktop") {
    throw new Error(`gatedCrash fixture only provisioned for desktop, got ${testInfo.project.name}`);
  }
  return fixtures().gatedCrash.desktop;
}

/** Signs in via phone number, then password. */
export async function signIn(page: Page, phone: string, password: string): Promise<void> {
  await page.goto("/sign-in");
  await enterPhone(page, phone);
  await submitPassword(page, password);
}

/** Step one only: type the number and advance without consulting the server. */
export async function enterPhone(page: Page, phone: string): Promise<void> {
  await page.getByLabel(/phone number/i).fill(phone);
  await page.getByRole("button", { name: /^continue$/i }).click();
}

/** Step two: submit the password. */
export async function submitPassword(page: Page, password: string): Promise<void> {
  await page.getByLabel(/enter your password/i).fill(password);
  await page.getByRole("button", { name: /^sign in$/i }).click();
}

export async function expectLandsOn(page: Page, path: string): Promise<void> {
  await expect(page).toHaveURL(new RegExp(`${path}(\\?|$)`));
}

/** Navigation container for the current viewport tier (drawer on mobile/tablet, aside on desktop). */
export async function openNavigation(page: Page, testInfo: TestInfo) {
  if (testInfo.project.name !== "desktop") {
    await page.getByRole("button", { name: /^menu$/i }).click();
    return page.locator("#fv-drawer");
  }
  return page.locator("aside");
}

/** Simulates a crash after Auth updated password/marker before completing the DB gate. */
export async function changePasswordOutOfBand(
  userId: string,
  password: string,
): Promise<void> {
  const admin = createAdminClient();
  const service = adminApi(admin);

  const { data: begun } = await service.rpc("service_begin_first_login", { p_user_id: userId });
  const operationId = begun?.operation?.id as string;

  await admin.auth.admin.updateUserById(userId, {
    password,
    app_metadata: {
      fv_first_login: {
        operation_id: operationId,
        token: randomUUID(),
        changed_at: new Date().toISOString(),
      },
    },
  });
}

/** Generates a random local phone number for an owned fixture account. */
export function freshPhone(): string {
  let digits = "7";
  for (let i = 0; i < 8; i++) digits += String(Math.floor(Math.random() * 10));
  return `0${digits}`;
}
