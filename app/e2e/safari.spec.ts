import { expect, test, type Page } from "@playwright/test";

// These tests run in WebKit, the engine of Safari. The other files run in Chromium.

const slider = (page: Page) => page.getByRole("slider");
const value = async (page: Page) => Number(await slider(page).getAttribute("aria-valuenow"));

function faults(page: Page): string[] {
  const bad: string[] = [];
  page.on("pageerror", (e) => bad.push(e.message));
  page.on("response", (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
  return bad;
}

test("a story opens, and the line follows a drag", async ({ page }) => {
  const bad = faults(page);
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/cebu");
  await expect(page.locator(".developing")).toHaveCount(0);
  await expect(slider(page)).toBeVisible();
  const handle = (await page.locator(".line i").boundingBox())!;
  const view = (await page.locator(".viewer").boundingBox())!;
  const y = handle.y + handle.height / 2;
  await page.mouse.move(handle.x + handle.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(view.x + view.width * 0.8, y, { steps: 8 });
  await page.mouse.up();
  expect(await value(page)).toBeGreaterThan(75);
  expect(bad).toEqual([]);
});

test("a story shows the old place at rest under the toolbar of an iPhone", async ({ page }) => {
  test.setTimeout(60_000);
  await page.emulateMedia({ reducedMotion: "reduce" });
  // These five hid their old label at 393 by 659.
  for (const id of ["cebu", "tacloban", "gensan", "pulangi", "kawit"]) {
    await page.goto(`/${id}`);
    await expect(slider(page)).toBeVisible();
    await expect(page.locator(".mark.then.on em").first(), id).toBeVisible();
  }
});

test("the opening move ends with both pictures in sight", async ({ page }) => {
  await page.goto("/manila");
  await expect.poll(() => value(page), { timeout: 12_000 }).toBeLessThan(80);
  await expect(page.locator(".tag.right")).toBeVisible();
});

test("the home page loads only the small pictures near the screen", async ({ page }) => {
  const small = new Set<string>();
  page.on("request", (r) => /\/split\.webp$/.test(r.url()) && small.add(r.url()));
  await page.goto("/");
  await expect(page.locator(".developing")).toHaveCount(0);
  await page.waitForTimeout(1500);
  // A phone shows about three of them.
  expect(small.size).toBeGreaterThan(2);
  expect(small.size).toBeLessThan(16);
});

test("a search opens a place on the map", async ({ page }) => {
  const bad = faults(page);
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Angono");
  await page
    .getByRole("link", { name: /^Angono/ })
    .first()
    .click();
  await expect(page).toHaveURL(/\/map\/angono/);
  await expect(page.locator(".look .shot")).toHaveCount(2);
  expect(bad).toEqual([]);
});

test("a guess on the map of the game counts", async ({ page }) => {
  const bad = faults(page);
  await page.goto("/saan-ito");
  const map = page.locator(".guessmap svg");
  await expect(map).toBeVisible();
  await map.click({ position: { x: 90, y: 90 } });
  await page.getByRole("button", { name: /Guess here/ }).click();
  await expect(page.locator(".tries li")).toHaveCount(1);
  expect(bad).toEqual([]);
});
