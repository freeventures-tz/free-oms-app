import { expect, test } from "@playwright/test";

import {
  changePasswordOutOfBand,
  enterPhone,
  expectLandsOn,
  fixtures,
  gatedCrashFor,
  gatedFor,
  signIn,
  submitPassword,
} from "./fixtures";
import { generateTemporaryPassword } from "@/lib/auth/temporary-password";

/**
 * Core authentication, neutral errors, first-login gate, and redirect safety smoke tests.
 */

test.describe("authentication smoke", () => {
  test("two-step sign-in, neutral failure, unauthenticated redirect, and ?next= target validation", async ({
    page,
  }) => {
    await page.goto("/orders");
    await expectLandsOn(page, "/sign-in");

    await expect(page.getByLabel(/phone number/i)).toBeVisible();
    await expect(page.getByRole("button", { name: /^continue$/i })).toBeVisible();
    await expect(page.getByRole("link", { name: /sign up|create account|register/i })).toHaveCount(0);
    await expect(page.getByText(/one[- ]time|otp|verification code/i)).toHaveCount(0);
    await expect(page.getByRole("link", { name: /forgot|reset|recover/i })).toHaveCount(0);

    await page.getByLabel(/phone number/i).fill("0712345678");
    await expect(page.getByText("+255 712 345 678")).toBeVisible();
    await enterPhone(page, "0712000001");
    await expect(page.getByText(/no account|not found|unknown number|exists/i)).toHaveCount(0);

    const password = page.getByLabel(/enter your password/i);
    await password.fill("Whatever12345");
    await page.getByRole("button", { name: /show password/i }).click();
    await expect(password).toHaveAttribute("type", "text");
    await page.getByRole("button", { name: /hide password/i }).click();
    await expect(password).toHaveAttribute("type", "password");

    const failureMessage = page.locator("form").getByRole("alert");
    await signIn(page, "0712000001", "WrongPassword123");
    const unknown = await failureMessage.innerText();

    const { director, cashier } = fixtures();
    await signIn(page, director.phone, "WrongPassword123");
    const wrongPassword = await failureMessage.innerText();
    expect(unknown).toBe(wrongPassword);
    expect(unknown).not.toMatch(/not found|no account|incorrect password/i);

    await page.goto("/sign-in?next=%2Forders");
    await enterPhone(page, cashier.phone);
    await submitPassword(page, cashier.password);
    await expectLandsOn(page, "/orders");

    for (const value of ["%2F%2Fevil.example", "https%3A%2F%2Fevil.example", "%2F%5Cevil.example"]) {
      await page.context().clearCookies();
      await page.goto(`/sign-in?next=${value}`);
      await enterPhone(page, cashier.phone);
      await submitPassword(page, cashier.password);
      await expectLandsOn(page, "/payments");
      expect(new URL(page.url()).host).toBe("127.0.0.1:3000");
    }
  });

  test("switches language before anyone has signed in", async ({ page }) => {
    await page.goto("/sign-in");
    await page.getByRole("button", { name: "Kiswahili" }).click();
    await expect(page.getByRole("heading", { name: "Ingia" })).toBeVisible();
    await page.getByRole("button", { name: "Kiingereza" }).click();
    await expect(page.getByRole("heading", { name: "Sign in" })).toBeVisible();
  });

  test("forced first login blocks routes until password replacement and accepts the new password", async ({
    page,
  }, testInfo) => {
    const gated = gatedFor(testInfo);
    const newPassword = generateTemporaryPassword();

    await signIn(page, gated.phone, gated.password);
    await expectLandsOn(page, "/first-login");
    await expect(page.getByRole("link", { name: /orders|payments|dashboard/i })).toHaveCount(0);

    await page.goto("/payments");
    await expectLandsOn(page, "/first-login");
    await expect(page.getByText(/at least 12 characters/i)).toBeVisible();

    await page.getByLabel(/new password/i).fill(newPassword);
    await page.getByLabel(/type it again/i).fill(newPassword);
    await page.getByRole("button", { name: /save and continue/i }).click();
    await expectLandsOn(page, "/payments");

    await page.context().clearCookies();
    await signIn(page, gated.phone, newPassword);
    await expectLandsOn(page, "/payments");
  });

  test("first login after a crash between Auth and the database finishes without asking for another password", async ({
    page,
  }, testInfo) => {
    const gated = gatedCrashFor(testInfo);
    const chosen = generateTemporaryPassword();

    await changePasswordOutOfBand(gated.userId, chosen);

    await signIn(page, gated.phone, chosen);
    await expectLandsOn(page, "/first-login");
    await expect(page.getByText(/one step left/i)).toBeVisible();
    await expect(page.getByLabel(/new password/i)).toHaveCount(0);

    await page.getByRole("button", { name: /finish and continue/i }).click();
    await expectLandsOn(page, "/payments");
  });
});
