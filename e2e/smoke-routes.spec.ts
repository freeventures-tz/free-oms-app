import { expect, test } from "@playwright/test";

import { expectLandsOn, fixtures, signIn } from "./fixtures";

/**
 * End-to-end route health sweep and live browser write smoke.
 *
 * Domain invariants live in pgTAP and targeted integration suites; these two tests verify that
 * every App Router page renders live against PostgreSQL/PostgREST without uncaught runtime or 5xx
 * errors, and that a browser form submission persists through a server action end to end.
 */

const PROTECTED_ROUTES = [
  "/dashboard",
  "/orders",
  "/orders/new",
  "/payments",
  "/dispatch",
  "/inventory",
  "/inventory/receiving",
  "/inventory/transfers",
  "/inventory/adjustments",
  "/production",
  "/imprest",
  "/till",
  "/reports",
  "/accountability",
  "/admin/accounts",
  "/settings/products",
  "/settings/storekeepers",
  "/settings/suppliers",
] as const;

test("every protected route renders cleanly without uncaught errors or 5xx responses", async ({
  page,
}) => {
  const pageErrors: string[] = [];
  const serverErrors: string[] = [];

  page.on("pageerror", (error) => {
    pageErrors.push(`${page.url()}: ${error.message}`);
  });
  page.on("response", (response) => {
    if (response.status() >= 500) {
      serverErrors.push(`${response.status()} ${response.url()}`);
    }
  });

  const { director } = fixtures();
  await signIn(page, director.phone, director.password);
  await expectLandsOn(page, "/dashboard");

  for (const route of PROTECTED_ROUTES) {
    await page.goto(route);
    await expectLandsOn(page, route);
    await expect(page.locator("main"), route).toBeVisible();
    await expect(page.getByRole("heading", { name: /don't have access/i }), route).toHaveCount(0);
  }

  expect(pageErrors, `pageerrors: ${pageErrors.join("; ")}`).toEqual([]);
  expect(serverErrors, `5xx responses: ${serverErrors.join("; ")}`).toEqual([]);
});

test("live browser write persists an imprest funding request", async ({ page }) => {
  const { manager } = fixtures();
  const reason = `E2E smoke float ${Math.random().toString(36).slice(2, 8).toUpperCase()}`;

  await signIn(page, manager.phone, manager.password);
  await expectLandsOn(page, "/dashboard");

  await page.goto("/imprest");
  const form = page.getByTestId("request-funding-form");
  await form.getByLabel("Amount requested (TZS)").fill("50000");
  await form.getByLabel("What the money is for").fill(reason);
  await form.locator("button[type=submit]").click();

  await expect(page.getByRole("status")).toHaveText("Funding request submitted.");
  await expect(page.getByRole("link", { name: new RegExp(reason) })).toBeVisible();
});
