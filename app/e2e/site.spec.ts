import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { drawMap, spotToBox, type Shapes } from "../src/lib/map";
import type { Scene } from "../src/types";

const PLACES = ["pinatubo", "manila", "subic", "taal", "bulacan"];

function watch(page: Page): string[] {
  const bad: string[] = [];
  page.on("console", (m) => m.type() === "error" && bad.push(m.text()));
  page.on("pageerror", (e) => bad.push(e.message));
  page.on("response", (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
  return bad;
}

const line = (page: Page) => page.getByRole("slider");
const value = async (page: Page) => Number(await line(page).getAttribute("aria-valuenow"));

for (const id of PLACES) {
  test(`${id} opens with both pictures and no error`, async ({ page }) => {
    const bad = watch(page);
    await page.goto(`/${id}`);
    await expect(page.locator(".viewer .shot")).toHaveCount(2);
    await expect(page.locator(".developing")).toHaveCount(0);
    for (const img of await page.locator(".viewer .shot").all())
      expect(await img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
    await expect.poll(() => value(page), { timeout: 6000 }).toBe(50);
    await expect(page.locator("h1")).not.toBeEmpty();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(bad).toEqual([]);
  });
}

test("the line follows the mouse and the arrow keys", async ({ page }) => {
  await page.goto("/subic");
  await expect.poll(() => value(page), { timeout: 6000 }).toBe(50);
  const box = (await page.locator(".viewer").boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + box.width / 2, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.2, y, { steps: 6 });
  await page.mouse.up();
  expect(await value(page)).toBe(20);
  await line(page).focus();
  await page.keyboard.press("ArrowRight");
  expect(await value(page)).toBe(22);
  await page.keyboard.press("Home");
  expect(await value(page)).toBe(0);
});

test("the later picture changes with the year", async ({ page }) => {
  await page.goto("/pinatubo");
  const years = page.getByRole("radio");
  await expect(years).toHaveCount(4);
  await years.nth(1).click();
  await expect(years.nth(1)).toHaveAttribute("aria-checked", "true");
  await expect(page.locator(".reveal .shot")).toHaveAttribute("src", /1994\.webp/);
  await expect(page.locator(".tag.right b")).toHaveText("1992");
});

test("a new year keeps the line where the visitor left it", async ({ page }) => {
  await page.goto("/pinatubo");
  await expect.poll(() => value(page), { timeout: 6000 }).toBe(50);
  await line(page).focus();
  for (let i = 0; i < 3; i++) await page.keyboard.press("Shift+ArrowLeft");
  expect(await value(page)).toBe(20);
  await page.getByRole("radio").nth(1).click();
  await expect(page.locator(".developing")).toHaveCount(0);
  await page.waitForTimeout(1500);
  expect(await value(page)).toBe(20);
});

test("place links change the address, and Back returns", async ({ page }) => {
  await page.goto("/");
  await page.getByRole("link", { name: "Bulacan coast" }).click();
  await expect(page).toHaveURL(/bulacan$/);
  await expect(page.locator("h1")).toContainText("Bulacan");
  await page.goBack();
  await expect(page.locator("h1")).toContainText("Pinatubo");
});

test("a visitor plays the daily game to the end, and the result stays after a reload", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]).catch(() => {});
  const bad = watch(page);
  await page.goto("/saan-ito");
  const go = page.getByRole("button", { name: /Tap the map|Guess here/ });
  await expect(go).toBeDisabled();
  const map = page.locator(".guessmap svg");
  await map.scrollIntoViewIfNeeded();
  for (let i = 0; i < 5; i++) {
    if (await page.locator(".result").count()) break;
    const b = (await map.boundingBox())!;
    await map.click({ position: { x: b.width * (0.42 + i * 0.03), y: b.height * (0.3 + i * 0.03) } });
    await page.getByRole("button", { name: /Guess here/ }).click();
    await expect(page.locator(".tries li")).toHaveCount(i + 1);
  }
  await expect(page.locator(".result h2")).not.toBeEmpty();
  await page.getByRole("button", { name: "Copy your result" }).click();
  await expect(page.getByRole("status")).not.toBeEmpty();
  const shown = await page.locator(".tries").innerText();
  await page.reload();
  await expect(page.locator(".tries")).toHaveText(shown.replace(/\n/g, ""), { useInnerText: false });
  expect(bad).toEqual([]);
});

test("a pin on the right spot wins and opens today's picture", async ({ page }) => {
  await page.goto("/saan-ito");
  const src = (await page.locator(".film img").getAttribute("src"))!;
  const scenes = (await (await page.request.get("/game/scenes.json")).json()) as Scene[];
  const shapes = (await (await page.request.get("/game/provinces.json")).json()) as Shapes;
  const scene = scenes.find((s) => src.includes(s.id))!;
  const map = page.locator(".guessmap svg");
  await map.scrollIntoViewIfNeeded();
  const box = (await map.boundingBox())!;
  await map.click({ position: spotToBox(scene, drawMap(shapes).project, box) });
  await page.getByRole("button", { name: "Guess here (1 of 5)" }).click();
  await expect(page.locator(".tries .hit")).toContainText("You found it");
  await expect(page.locator(".result h2")).toHaveText(scene.label);
  if (scene.today) {
    await expect(page.locator(".puzzle .shot")).toHaveCount(2);
    await expect(page.locator(".puzzle .developing")).toHaveCount(0);
    await expect(page.locator(".puzzle .tag.right b")).toHaveText(scene.today.date.slice(0, 4));
  }
});

test("the page does not give the answer away before the game ends", async ({ page }) => {
  await page.goto("/saan-ito");
  const src = (await page.locator(".film img").getAttribute("src"))!;
  const scenes = (await (await page.request.get("/game/scenes.json")).json()) as Scene[];
  const scene = scenes.find((s) => src.includes(s.id))!;
  const text = await page.locator("body").innerText();
  for (const secret of [scene.label, scene.town, scene.hint]) expect(text).not.toContain(secret);
  await expect(page.locator(".film img")).toHaveAttribute("alt", "The mystery place, seen from space");
});

for (const path of ["/", "/saan-ito", "/about"]) {
  test(`${path} has no accessibility fault that axe can find`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
}
