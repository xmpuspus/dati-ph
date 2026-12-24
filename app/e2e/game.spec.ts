import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { dayNumber, sceneOfDay } from "../src/lib/game";
import { drawMap, spotToBox, type Shapes } from "../src/lib/map";

const SCENES = JSON.parse(readFileSync("public/game/scenes.json", "utf8")) as {
  id: string;
  lon: number;
  lat: number;
  label: string;
  province: string;
}[];
const ids = SCENES.map((s) => s.id);
const sceneFor = (day: number) => SCENES.find((s) => s.id === sceneOfDay(ids, day))!;

const map = (page: Page) => page.locator(".guessmap svg");
const said = (page: Page) => page.locator(".guessmap .unseen");
const guessButton = (page: Page) => page.locator("button.go", { hasText: /Guess here/ });

/** Far from the answer, so five of these end the game. */
const miss = (day: number) => {
  const s = sceneFor(day);
  return { lon: s.lon, lat: s.lat > 12 ? s.lat - 6 : s.lat + 6 };
};
const keep = (page: Page, days: Record<number, unknown>) =>
  page.addInitScript(
    (v) => localStorage.getItem("dati-saan-ito") ?? localStorage.setItem("dati-saan-ito", v),
    JSON.stringify(days),
  );

async function open(page: Page) {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/saan-ito");
  // The page of the game itself, and not the text that stands there while its files load.
  await expect(page.locator(".puzzle img").first()).toBeVisible();
  await expect(page.locator(".puzzle .developing")).toHaveCount(0);
}

/** Moves the pin with the keys and sends the guess with Enter. */
async function keyGuess(page: Page, key = "Shift+ArrowRight") {
  await map(page).focus();
  await page.keyboard.press(key);
  await guessButton(page).focus();
  await page.keyboard.press("Enter");
}

test("the page says where the keys put the pin, and only to a screen reader", async ({ page }) => {
  await open(page);
  await map(page).focus();
  await page.keyboard.press("ArrowUp");
  await expect(said(page)).toHaveText(/^Pin (on|in the sea, nearest) .+\.$/);
  await expect(said(page)).toHaveAttribute("aria-live", "polite");
  const box = (await said(page).boundingBox())!;
  expect(box.width * box.height).toBeLessThanOrEqual(1);
  const first = await said(page).innerText();
  for (let i = 0; i < 8; i++) await page.keyboard.press("Shift+ArrowLeft");
  await expect(said(page)).toHaveText(/in the sea, nearest/);
  expect(await said(page).innerText()).not.toBe(first);
});

test("the page says which province a tap hits", async ({ page, isMobile }) => {
  await open(page);
  await map(page).scrollIntoViewIfNeeded();
  const shapes = JSON.parse(readFileSync("public/game/provinces.json", "utf8")) as Shapes;
  const box = (await map(page).boundingBox())!;
  // Far from each border of Isabela, so that a finger can't miss it.
  const spot = spotToBox({ lon: 121.9, lat: 17 }, drawMap(shapes).project, box);
  if (isMobile) await page.touchscreen.tap(box.x + spot.x, box.y + spot.y);
  else await page.mouse.click(box.x + spot.x, box.y + spot.y);
  await expect(said(page)).toHaveText("Pin on Isabela.");
});

test("the focus stays on the map after a miss, and goes to the answer after the last guess", async ({ page }) => {
  await open(page);
  for (let i = 0; i < 4; i++) {
    await keyGuess(page);
    await expect(page.locator(".tries li")).toHaveCount(i + 1);
    await expect(map(page)).toBeFocused();
  }
  await keyGuess(page);
  await expect(page.locator(".result h2")).toBeFocused();
});

test("after the answer the map is a picture that names the guesses and the answer", async ({ page }) => {
  await open(page);
  const answer = sceneFor(dayNumber(new Date()));
  for (let i = 0; i < 5; i++) await keyGuess(page);
  const picture = page.getByRole("img", { name: /Map of your guesses/ });
  await expect(picture).toBeVisible();
  const name = (await picture.getAttribute("aria-label"))!;
  expect(name).toContain("Guess 1");
  expect(name).toContain("Guess 5");
  expect(name).toContain("km off");
  expect(name).toContain(`The answer is ${answer.label}, ${answer.province}.`);
  await expect(map(page)).not.toHaveAttribute("tabindex", /.*/);
});

test("a zoom button keeps the focus at its limit", async ({ page }) => {
  await open(page);
  const closer = page.getByRole("button", { name: "Zoom the map in" });
  await closer.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Enter");
  await expect(closer).toHaveAttribute("aria-disabled", "true");
  await expect(closer).toBeFocused();
  const further = page.getByRole("button", { name: "Zoom the map out" });
  await further.focus();
  for (let i = 0; i < 4; i++) await page.keyboard.press("Enter");
  await expect(further).toHaveAttribute("aria-disabled", "true");
  await expect(further).toBeFocused();
});

test("after a game the page leads to the map and to the stories", async ({ page }) => {
  const today = dayNumber(new Date());
  await keep(page, { [today]: Array(5).fill(miss(today)) });
  await open(page);
  const copy = page.getByRole("button", { name: "Copy your result" });
  const town = page.getByRole("link", { name: "Find your own town" });
  const changed = page.getByRole("link", { name: "See places that changed" });
  await expect(town).toHaveAttribute("href", "/map");
  await expect(changed).toHaveAttribute("href", "/stories");
  const top = async (l: typeof town) => (await l.boundingBox())!.y;
  expect(await top(town)).toBeGreaterThan(await top(copy));
  const earlier = page.getByRole("button", { name: "Play the puzzle before this" });
  if (today > 1) expect(await top(earlier)).toBeGreaterThan(await top(changed));
  await town.click();
  await expect(page).toHaveURL(/\/map$/);
  await page.goBack();
  await changed.click();
  await expect(page).toHaveURL(/\/stories$/);
});

test("a player who missed yesterday can play it before the first guess", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-28T04:00:00Z"));
  await keep(page, { 4: [sceneFor(4)] });
  await open(page);
  const link = page.getByRole("button", { name: "Play yesterday's photo" });
  await link.click();
  await expect(page.locator("h1")).toContainText("#5, 27 December");
  await expect(page.locator("h1")).toBeFocused();
  await expect(link).toHaveCount(0);
});

test("the link to yesterday leaves with the first guess, and a new player never sees it", async ({ page }) => {
  await page.clock.setFixedTime(new Date("2026-12-28T04:00:00Z"));
  await open(page);
  await expect(page.getByRole("button", { name: "Play yesterday's photo" })).toHaveCount(0);
  await page.evaluate((v) => localStorage.setItem("dati-saan-ito", v), JSON.stringify({ 4: [sceneFor(4)] }));
  await page.reload();
  await expect(page.getByRole("button", { name: "Play yesterday's photo" })).toBeVisible();
  await keyGuess(page);
  await expect(page.getByRole("button", { name: "Play yesterday's photo" })).toHaveCount(0);
});

for (const [who, days] of [
  ["a new player", {}],
  ["a player with a record who missed yesterday", { 4: [sceneFor(4)] }],
] as const)
  test(`on a phone the first screen shows the whole country to ${who}`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "phone layout");
    await page.clock.setFixedTime(new Date("2026-12-28T04:00:00Z"));
    await keep(page, days);
    await open(page);
    const land = (await map(page).boundingBox())!;
    const button = (await page.locator("button.go").boundingBox())!;
    expect(land.y + land.height).toBeLessThanOrEqual(button.y + 1);
    expect(land.height).toBeGreaterThanOrEqual(300);
    expect((await page.locator(".film img").boundingBox())!.height).toBeGreaterThanOrEqual(230);
  });

test("the two links after a game share a row", async ({ page }) => {
  const today = dayNumber(new Date());
  await keep(page, { [today]: Array(5).fill(miss(today)) });
  await open(page);
  const y = async (name: string) => (await page.getByRole("link", { name }).boundingBox())!.y;
  expect(await y("Find your own town")).toBe(await y("See places that changed"));
});

test("the game page passes axe before and after the answer", async ({ page }) => {
  await open(page);
  const faults = async () => (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id);
  expect(await faults()).toEqual([]);
  for (let i = 0; i < 5; i++) await keyGuess(page);
  await expect(page.locator(".puzzle .developing")).toHaveCount(0);
  expect(await faults()).toEqual([]);
});
