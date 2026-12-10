import { expect, test } from "@playwright/test";

import { expectLandsOn, fixtures, freshPhone, openNavigation, signIn } from "./fixtures";

/**
 * Role-based landing, access denial, sign-out revocation, and Director staff provisioning smoke tests.
 */

test("roles land on their home routes and unauthorized routes are hidden and refused", async ({
  page,
}, testInfo) => {
  const { director, cashier, salesRep } = fixtures();

  await signIn(page, director.phone, director.password);
  await expectLandsOn(page, "/dashboard");
  await page.goto("/admin/accounts");
  await expect(page.getByRole("heading", { name: /user accounts/i })).toBeVisible();

  await page.context().clearCookies();
  await signIn(page, cashier.phone, cashier.password);
  await expectLandsOn(page, "/payments");
  const navigation = await openNavigation(page, testInfo);
  await expect(navigation.getByRole("link", { name: /user accounts/i })).toHaveCount(0);
  await page.goto("/admin/accounts");
  await expect(page.getByRole("heading", { name: /don't have access/i })).toBeVisible();
  await expect(page.getByText(/director/i)).toHaveCount(0);

  await page.context().clearCookies();
  await signIn(page, salesRep.phone, salesRep.password);
  await expectLandsOn(page, "/orders");
  await expect(page.getByRole("heading", { name: "Orders" })).toBeVisible();
  await page.goto("/dashboard");
  await expect(page.getByRole("heading", { name: /don't have access/i })).toBeVisible();
  await expect(page.getByRole("link", { name: /go to my home page/i })).toBeVisible();
});

test("signing out returns to sign-in and revokes the session", async ({ page }) => {
  const { signOutUser } = fixtures();
  await signIn(page, signOutUser.phone, signOutUser.password);
  await expectLandsOn(page, "/orders");

  await page.getByRole("button", { name: /^sign out$/i }).first().click();
  await expectLandsOn(page, "/sign-in");

  await page.goto("/orders");
  await expectLandsOn(page, "/sign-in");
});

test("a Director can create a new staff account and recover from duplicate phone", async ({
  page,
}) => {
  const { director } = fixtures();
  const phone = freshPhone();

  await signIn(page, director.phone, director.password);
  await expectLandsOn(page, "/dashboard");
  await page.goto("/admin/accounts");

  await page.getByLabel(/full name/i).fill("Recovered Account");
  await page.getByLabel(/phone number/i).fill(phone);
  await page.getByRole("button", { name: /^create account$/i }).click();
  await expect(page.getByText(/temporary password/i)).toBeVisible();

  await page.goto("/admin/accounts");
  await page.getByLabel(/full name/i).fill("Recovered Account");
  await page.getByLabel(/phone number/i).fill(phone);
  await page.getByRole("button", { name: /^create account$/i }).click();
  await expect(page.getByText(/already belongs to an account/i)).toBeVisible();

  const recover = page.getByRole("button", { name: /set a new password for this account/i });
  await recover.click();
  await expect(page.getByText(/temporary password/i)).toBeVisible();
});
