import { expect, test } from "@playwright/test";

import { fixtures, signIn } from "./fixtures";

/**
 * PWA installability and zero-cache guarantees (docs/pwa.md).
 */

test("serves the web manifest, icons, and service worker to unauthenticated visitors", async ({
  page,
}) => {
  const manifestRes = await page.request.get("/manifest.webmanifest");
  expect(manifestRes.status()).toBe(200);
  expect(manifestRes.headers()["content-type"]).toContain("manifest");

  const manifest = await manifestRes.json();
  expect(manifest.name).toBeTruthy();
  expect(manifest.short_name).toBeTruthy();
  expect(manifest.start_url).toBe("/");
  expect(manifest.display).toBe("standalone");

  const sizes = (purpose: string) =>
    manifest.icons
      .filter((icon: { purpose?: string }) => (icon.purpose ?? "any") === purpose)
      .map((icon: { sizes: string }) => icon.sizes);
  expect(sizes("any")).toEqual(expect.arrayContaining(["192x192", "512x512"]));
  expect(sizes("maskable")).toEqual(expect.arrayContaining(["192x192", "512x512"]));

  for (const icon of manifest.icons as { src: string }[]) {
    const res = await page.request.get(icon.src);
    expect(res.status(), icon.src).toBe(200);
    expect(res.headers()["content-type"], icon.src).toContain("image/png");
  }

  for (const path of ["/favicon.ico", "/icons/apple-touch-icon-180.png"]) {
    expect((await page.request.get(path)).status(), path).toBe(200);
  }

  const swRes = await page.request.get("/sw.js");
  expect(swRes.status()).toBe(200);
  expect(swRes.headers()["content-type"]).toContain("javascript");
});

test("service worker registers at root scope and caches nothing before or after sign-in", async ({
  page,
}) => {
  await page.goto("/sign-in");
  const scope = await page.evaluate(async () => {
    const registration = await navigator.serviceWorker.ready;
    return registration.scope;
  });
  expect(new URL(scope).pathname).toBe("/");
  expect(await page.evaluate(() => caches.keys())).toEqual([]);

  const { director } = fixtures();
  await signIn(page, director.phone, director.password);
  await expect(page).toHaveURL(/dashboard/);

  expect(await page.evaluate(() => caches.keys())).toEqual([]);
});
