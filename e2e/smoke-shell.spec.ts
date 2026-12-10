import { expect, test } from "@playwright/test";

import { enterPhone, expectLandsOn, fixtures, openNavigation, signIn } from "./fixtures";

/**
 * Shell navigation across mobile (`390×844`), icon rail (`1100×900`), and desktop (`1440×900`).
 */

test("navigation matches device tier and fits destinations without overflow", async ({
  page,
}, testInfo) => {
  const { director } = fixtures();
  await signIn(page, director.phone, director.password);
  await expectLandsOn(page, "/dashboard");

  const menuButton = page.getByRole("button", { name: /^menu$/i });
  const sidebar = page.locator("aside");

  if (testInfo.project.name !== "desktop") {
    await expect(menuButton).toBeVisible();
    await expect(sidebar).toBeHidden();

    await menuButton.click();
    const drawer = page.getByRole("dialog", { name: /^menu$/i });
    await expect(drawer).toBeVisible();
    await expect(page.locator("#fv-drawer")).toBeVisible();
    expect(await drawer.evaluate((node) => node.contains(document.activeElement))).toBe(true);

    for (const name of [/dashboard/i, /^orders$/i, /payments/i, /user accounts/i]) {
      await expect(drawer.getByRole("link", { name })).toBeVisible();
    }

    await page.keyboard.press("Escape");
    await expect(drawer).toBeHidden();
    await expect(menuButton).toBeFocused();
    return;
  }

  await expect(menuButton).toHaveCount(0);
  await expect(sidebar).toBeVisible();

  const nav = await openNavigation(page, testInfo);
  for (const name of [/dashboard/i, /^orders$/i, /payments/i, /user accounts/i]) {
    await expect(nav.getByRole("link", { name })).toBeVisible();
  }

  // `lg` rail checks: width, side-by-side layout, zero item overflow, and keyboard focus tooltip.
  await page.setViewportSize({ width: 1100, height: 900 });
  const aside = page.locator("aside");
  expect((await aside.boundingBox())!.width).toBe(72);

  for (const path of ["/orders", "/imprest"]) {
    await page.goto(path);
    const rail = await aside.boundingBox();
    const main = await page.locator("main").boundingBox();
    expect(rail).not.toBeNull();
    expect(main).not.toBeNull();
    expect(main!.x).toBeGreaterThanOrEqual(rail!.x + rail!.width - 1);
    expect(rail!.y).toBeLessThanOrEqual(1);
    expect(main!.y).toBeLessThan(rail!.height);
  }

  const overflowing = await aside
    .getByRole("link")
    .evaluateAll((links) => links.filter((link) => link.scrollWidth > link.clientWidth + 1).length);
  expect(overflowing).toBe(0);

  const storekeepers = aside.getByRole("link", { name: /storekeepers/i });
  await storekeepers.focus();
  await expect(page.getByRole("tooltip")).toHaveText(/storekeepers/i);
});

test("phone top bar fits 320px and touch targets meet the 44px floor", async ({
  page,
}, testInfo) => {
  test.skip(testInfo.project.name !== "mobile", "phone-only touch target and overflow check");

  await page.goto("/sign-in");
  for (const locator of [
    page.getByLabel(/phone number/i),
    page.getByRole("button", { name: /^continue$/i }),
  ]) {
    const box = await locator.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
  }

  await enterPhone(page, "0712345678");
  for (const locator of [
    page.getByLabel(/enter your password/i),
    page.getByRole("button", { name: /show password/i }),
    page.getByRole("button", { name: /^sign in$/i }),
  ]) {
    const box = await locator.boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  }

  const { director } = fixtures();
  await page.setViewportSize({ width: 320, height: 640 });
  await signIn(page, director.phone, director.password);
  await expectLandsOn(page, "/dashboard");

  const header = page.getByRole("banner");
  expect(await header.evaluate((node) => node.scrollWidth <= node.clientWidth + 1)).toBe(true);

  for (const name of [/^en english$/i, /^sw kiswahili$/i]) {
    const box = await header.getByRole("button", { name }).boundingBox();
    expect(box?.height ?? 0).toBeGreaterThanOrEqual(44);
    expect(box?.width ?? 0).toBeGreaterThanOrEqual(44);
  }
});

test("skip link moves keyboard focus directly to main content", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name === "mobile", "keyboard Tab skip-link check runs on desktop");

  const { director } = fixtures();
  await signIn(page, director.phone, director.password);
  await expectLandsOn(page, "/dashboard");

  await page.reload();
  await page.keyboard.press("Tab");
  const skip = page.getByRole("link", { name: /skip to main content/i });
  await expect(skip).toBeFocused();
  await expect(skip).toBeVisible();

  await page.keyboard.press("Enter");
  await expect(page.locator("main#main")).toBeFocused();
});
