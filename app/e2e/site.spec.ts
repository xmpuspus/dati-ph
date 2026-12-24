import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { drawMap, spotToBox, type Shapes } from "../src/lib/map";
import type { Entry } from "../src/lib/atlas";
import { dayNumber, sceneOfDay } from "../src/lib/game";
import type { Place, Scene, Story } from "../src/types";

const PLACES = (JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[]).map((p) => p.id);
/** The stories whose line rests on a point of its own. viewer.spec.ts checks their first view. */
const RESTS = new Set(
  (JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[]).filter((s) => s.rest).map((s) => s.id),
);

function watch(page: Page): string[] {
  const bad: string[] = [];
  page.on("console", (m) => m.type() === "error" && bad.push(m.text()));
  page.on("pageerror", (e) => bad.push(e.message));
  page.on("response", (r) => r.status() >= 400 && bad.push(`${r.status()} ${r.url()}`));
  return bad;
}

const line = (page: Page) => page.getByRole("slider");
const value = async (page: Page) => Number(await line(page).getAttribute("aria-valuenow"));

/** Waits until the opening move has ended, and returns where the line stopped. */
async function rest(page: Page): Promise<number> {
  let last = -1;
  await expect
    .poll(
      async () => {
        const now = await value(page);
        const same = now === last && now < 90;
        last = now;
        return same;
      },
      { timeout: 9000, intervals: [250] },
    )
    .toBe(true);
  return last;
}

for (const id of PLACES) {
  test(`${id} opens with both pictures and no error`, async ({ page, isMobile }) => {
    const bad = watch(page);
    await page.goto(`/${id}`);
    await expect(page.locator(".viewer .shot")).toHaveCount(2);
    await expect(page.locator(".developing")).toHaveCount(0);
    // A phone opens with the small copies. visit.spec.ts checks that a zoom brings the full ones.
    for (const img of await page.locator(".viewer .shot").all())
      expect(await img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThanOrEqual(isMobile ? 1000 : 1840);
    await rest(page);
    // A story with its own resting point shows the old place, so its label of today can be out of sight.
    const side = RESTS.has(id) ? "then" : "now";
    const label = page.locator(`.mark.${side}.on em`).first();
    await expect(label).toBeVisible();
    const edge = (await line(page).boundingBox())!;
    const spot = (await label.boundingBox())!;
    if (side === "now") expect(spot.x).toBeGreaterThan(edge.x + edge.width / 2);
    else expect(spot.x + spot.width).toBeLessThan(edge.x + edge.width / 2);
    expect(spot.x + spot.width).toBeLessThanOrEqual(page.viewportSize()!.width);
    await expect(page.locator("h1")).not.toBeEmpty();
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
    expect(bad).toEqual([]);
  });
}

type Box = { x: number; y: number; width: number; height: number };
const apart = (a: Box, b: Box) =>
  a.x + a.width <= b.x + 1 || b.x + b.width <= a.x + 1 || a.y + a.height <= b.y + 1 || b.y + b.height <= a.y + 1;

for (const id of PLACES) {
  test(`${id} keeps every label readable wherever the line stands`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(`/${id}`);
    await expect(page.locator(".developing")).toHaveCount(0);
    // The first label of the newest picture tells the story, so it must show at once.
    if (!RESTS.has(id)) await expect(page.locator(".mark.now").first()).toHaveClass(/\bon\b/);
    await expect(line(page)).toBeVisible();
    await line(page).focus();
    const start = await value(page);
    const view = (await page.locator(".viewer").boundingBox())!;
    for (const stop of [start, 0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]) {
      if (stop !== start) await page.keyboard.press(stop === 0 ? "Home" : "Shift+ArrowRight");
      const seen = await page.evaluate(() => {
        const box = (e: Element) => {
          const { x, y, width, height } = e.getBoundingClientRect();
          return { x, y, width, height };
        };
        const all = (s: string) => [...document.querySelectorAll(s)];
        return {
          line: box(document.querySelector(".line")!),
          labels: all(".mark.on").map((m) => ({
            now: m.classList.contains("now"),
            text: m.textContent,
            ring: box(m.querySelector("svg")!),
            ...box(m.querySelector("em")!),
          })),
          controls: all(".viewer .zoom, .line i, .tag").filter((e) => getComputedStyle(e).opacity !== "0").map(box),
          fixed: all(".viewer .zoom, .tag, .edge").filter((e) => getComputedStyle(e).opacity !== "0").map(box),
        };
      });
      const hidden = (a: Box, b: Box) =>
        Math.max(0, Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)) *
        Math.max(0, Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y));
      const cut = seen.line.x + seen.line.width / 2;
      for (const [i, l] of seen.labels.entries()) {
        const name = `${l.text} with the line at ${stop}%`;
        expect(l.x, name).toBeGreaterThanOrEqual((l.now ? cut : view.x) - 1);
        expect(l.x + l.width, name).toBeLessThanOrEqual((l.now ? view.x + view.width : cut) + 1);
        for (const c of seen.controls) expect(apart(l, c), `${name} is clear of the controls`).toBe(true);
        for (const c of seen.fixed)
          expect(hidden(l.ring, c) / (l.ring.width * l.ring.height), `the ring of ${name} is not covered`).toBeLessThan(0.25);
        for (const other of seen.labels.slice(i + 1)) expect(apart(l, other), `${name} and ${other.text}`).toBe(true);
      }
    }
  });
}

test("Taal opens with 1990 beside today, and the spy photo is one tap away", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/taal");
  await expect(page.locator(".tag.left b")).toHaveText("1990");
  await expect(page.locator(".tag.right b")).toHaveText("2026");
  await expect(page.locator(".mark.now.on em").first()).toHaveText("Mostly brown in 2026");
  await page.getByRole("radio", { name: "1979" }).click();
  await expect(page.locator(".tag.left b")).toHaveText("1979");
  await expect(page.locator(".shot").first()).toHaveAttribute("src", /taal\/then(-m)?\.webp/);
  await page.getByRole("radio", { name: "1990" }).last().click();
  await expect(page.locator(".tag.right b")).toHaveText("1990");
  await page.getByRole("link", { name: "Subic Bay" }).click();
  await expect(page.locator(".tag.left b")).toHaveText("1984");
});

test("the map picture keeps its height in every window size", async ({ page, isMobile }) => {
  test.skip(isMobile, "sets its own window size");
  // The map hides the place of today's puzzle, so a place of the game would fail this test on its day.
  const near = (await atlas(page)).find((e) => !e.game)!;
  for (const [width, height] of [
    [880, 700],
    [1024, 768],
    [1180, 768],
    [1440, 900],
  ] as const) {
    await page.setViewportSize({ width, height });
    await page.goto(`/map/${near.id}`);
    const b = (await page.locator(".look .viewer").boundingBox())!;
    expect(b.height, `${width} by ${height}`).toBeGreaterThan(height * 0.45);
  }
});

test("a phone shows the title above the picture", async ({ page, isMobile }) => {
  test.skip(!isMobile, "needs a phone screen");
  await page.goto("/davao");
  const title = (await page.locator("h1").boundingBox())!;
  const picture = (await page.locator(".viewer").boundingBox())!;
  expect(title.y + title.height).toBeLessThanOrEqual(picture.y);
  await expect(page.locator(".viewer")).toBeInViewport({ ratio: 0.95 });
});

test("a phone that turns sideways and back keeps the opening view", async ({ page, isMobile }) => {
  test.skip(!isMobile, "needs a phone screen");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/davao");
  await expect(page.locator(".developing")).toHaveCount(0);
  const before = { at: await at(page), line: await value(page) };
  await page.setViewportSize({ width: 844, height: 390 });
  await page.waitForTimeout(200);
  await page.setViewportSize({ width: 390, height: 844 });
  await expect.poll(async () => Math.round((await at(page)).x)).toBe(Math.round(before.at.x));
  expect(await value(page)).toBe(before.line);
});

test("a short laptop window shows the place names and the guess button without a scroll", async ({ page, isMobile }) => {
  test.skip(isMobile, "sets its own window size");
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.goto("/manila");
  await expect(page.locator(".strip span").first()).toBeInViewport({ ratio: 1 });
  await page.goto("/saan-ito");
  await expect(page.locator("button.go")).toBeInViewport({ ratio: 1 });
  expect(await page.evaluate(() => document.documentElement.scrollHeight)).toBeLessThanOrEqual(650);
});

test("the line follows the mouse and the arrow keys", async ({ page }) => {
  await page.goto("/subic");
  const from = await rest(page);
  const box = (await page.locator(".viewer").boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + (box.width * from) / 100, y);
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
  await expect(page.locator(".reveal .shot")).toHaveAttribute("src", /1994(-m)?\.webp/);
  await expect(page.locator(".tag.right b")).toHaveText("1992");
});

test("a new year keeps the line where the visitor left it", async ({ page }) => {
  await page.goto("/pinatubo");
  await rest(page);
  await line(page).focus();
  await page.keyboard.press("Home");
  for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowRight");
  expect(await value(page)).toBe(20);
  await page.getByRole("radio").nth(1).click();
  await expect(page.locator(".developing")).toHaveCount(0);
  await expect(page.locator(".mark.now")).toHaveText("Fresh ash in the valley");
  await page.waitForTimeout(1500);
  expect(await value(page)).toBe(20);
});

const at = (page: Page) => page.locator(".viewer .shot").first().evaluate((e) => e.getBoundingClientRect().toJSON());

test("the arrow keys move the photo to a part that the screen cuts off", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/bulacan");
  await expect(page.locator(".developing")).toHaveCount(0);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await page.locator(".viewer").focus();
  for (let i = 0; i < 40; i++) await page.keyboard.press("ArrowRight");
  const box = (await page.locator(".viewer").boundingBox())!;
  const shot = await at(page);
  expect(Math.abs(shot.right - (box.x + box.width))).toBeLessThan(1.5);
  await page.keyboard.press("-");
  expect((await at(page)).width).toBeLessThan(shot.width);
});

test("two fingers zoom the photo when one of them starts on the line", async ({ page, isMobile }) => {
  test.skip(!isMobile, "needs a touch screen");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await expect(page.locator(".developing")).toHaveCount(0);
  const before = await at(page);
  const edge = (await line(page).boundingBox())!;
  const x = edge.x + edge.width / 2;
  const y = edge.y + edge.height * 0.7;
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
  await send("touchStart", [[x, y]]);
  await send("touchStart", [[x, y], [x + 60, y]]);
  const held = await value(page);
  for (let i = 1; i <= 6; i++) await send("touchMove", [[x - i * 6, y], [x + 60 + i * 6, y]]);
  await send("touchEnd", []);
  expect((await at(page)).width).toBeGreaterThan(before.width * 1.5);
  expect(await value(page)).toBe(held);
});

test("two fingers that move up and down zoom the photo and do not scroll the page", async ({ page, isMobile }) => {
  test.skip(!isMobile, "needs a touch screen");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await expect(page.locator(".developing")).toHaveCount(0);
  const before = await at(page);
  const box = (await page.locator(".viewer").boundingBox())!;
  const x = box.x + 80;
  const y = box.y + box.height / 2;
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
  await send("touchStart", [[x, y - 30]]);
  await send("touchStart", [[x, y - 30], [x, y + 30]]);
  for (let i = 1; i <= 8; i++) await send("touchMove", [[x, y - 30 - i * 8], [x, y + 30 + i * 8]]);
  await send("touchEnd", []);
  expect((await at(page)).width).toBeGreaterThan(before.width * 1.5);
  expect(await page.evaluate(() => scrollY)).toBe(0);
});

test("the full photo takes over from the small one without a gap or a jump", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop starts with the full photo");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await expect(page.locator(".developing")).toHaveCount(0);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const seen = await page.evaluate(async () => {
    const shot = document.querySelector<HTMLImageElement>(".viewer .shot")!;
    const { x, width } = shot.getBoundingClientRect();
    let [empty, moved, element] = [0, 0, true];
    for (let i = 0; i < 300 && shot.naturalWidth < 1840; i++) {
      await new Promise(requestAnimationFrame);
      const now = shot.getBoundingClientRect();
      if (!shot.complete || !shot.naturalWidth) empty++;
      if (now.x !== x || now.width !== width) moved++;
      element &&= shot.isConnected;
    }
    return { empty, moved, element, size: shot.naturalWidth };
  });
  expect(seen).toEqual({ empty: 0, moved: 0, element: true, size: 1840 });
});

test("a sideways drag moves the photo of a phone", async ({ page, isMobile }) => {
  test.skip(!isMobile, "needs a touch screen");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await expect(page.locator(".developing")).toHaveCount(0);
  const before = await at(page);
  const box = (await page.locator(".viewer").boundingBox())!;
  // Not lower: a touch within a finger's width of "Full screen" belongs to that button.
  const y = box.y + box.height * 0.65;
  const touch = await page.context().newCDPSession(page);
  const way = before.x < -100 ? 1 : -1;
  const from = box.x + box.width / 2 - way * 100;
  await touch.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [{ x: from, y }] });
  for (let i = 1; i <= 8; i++)
    await touch.send("Input.dispatchTouchEvent", { type: "touchMove", touchPoints: [{ x: from + way * i * 10, y }] });
  await touch.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
  expect(Math.abs((await at(page)).x - before.x)).toBeGreaterThan(40);
});

test("a slow photo does not undo the visitor's zoom", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/scenes/subic/now*.webp", async (r) => {
    await held;
    await r.continue();
  });
  await page.goto("/subic", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".shot").first()).toBeVisible();
  const before = (await at(page)).width;
  await page.getByRole("button", { name: "Zoom in" }).click();
  const zoomed = (await at(page)).width;
  expect(zoomed).toBeGreaterThan(before * 1.3);
  release();
  await expect(page.locator(".developing")).toHaveCount(0);
  expect(await rest(page)).toBeLessThan(90);
  expect((await at(page)).width).toBeCloseTo(zoomed, 0);
});

test("the game map moves only while the mouse button is down", async ({ page, isMobile }) => {
  test.skip(isMobile, "needs a mouse");
  await page.goto("/saan-ito");
  const map = page.locator(".guessmap svg");
  await page.getByRole("button", { name: "Zoom the map in" }).click();
  const place = () => map.locator("> g").getAttribute("transform");
  const start = await place();
  const b = (await map.boundingBox())!;
  const y = b.y + b.height * 0.7;
  await page.mouse.move(b.x + b.width - 4, y);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width + 60, y);
  await page.mouse.up();
  await page.mouse.move(b.x + b.width * 0.5, y, { steps: 5 });
  await page.mouse.move(b.x + b.width * 0.2, y, { steps: 5 });
  expect(await place()).toBe(start);
  await page.mouse.down();
  await page.mouse.move(b.x + b.width * 0.5, y, { steps: 5 });
  await page.mouse.up();
  expect(await place()).not.toBe(start);
});

const atlas = async (page: Page) => (await (await page.request.get("/atlas/index.json")).json()) as Entry[];

test("the map finds a town, opens it, and keeps its address", async ({ page }) => {
  const bad = watch(page);
  await page.goto("/map");
  const list = await atlas(page);
  const scenes = (await (await page.request.get("/game/scenes.json")).json()) as Scene[];
  const secret = sceneOfDay(scenes.map((s) => s.id), dayNumber(new Date()));
  const pick = list.find((e) => e.game !== secret && e.name.length > 5)!;
  await page.getByRole("searchbox").fill(pick.name.toUpperCase());
  await page.locator(".list a", { hasText: `${pick.name}, ${pick.province}` }).first().click();
  await expect(page).toHaveURL(/\/map\/.+/);
  await expect(page.locator(".caption h2")).toHaveText(`${pick.name}, ${pick.province}`);
  await expect(page.locator(".developing")).toHaveCount(0);
  for (const img of await page.locator(".look .shot").all())
    expect(await img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1200);
  await page.reload();
  await expect(page.locator(".caption h2")).toHaveText(`${pick.name}, ${pick.province}`);
  expect(bad).toEqual([]);
});

test("a tap on a dot opens that place", async ({ page }) => {
  await page.goto("/map");
  const before = await page.locator(".caption h2").innerText();
  const dots = page.locator(".dot:not(.here)");
  await page.locator(".atlasmap").scrollIntoViewIfNeeded();
  const target = dots.last();
  const b = (await target.boundingBox())!;
  await page.mouse.click(b.x + b.width / 2, b.y + b.height / 2);
  await expect(page).toHaveURL(/\/map\/.+/);
  await expect(page.locator(".caption h2")).not.toHaveText(before);
  await expect(page.locator(".list a[aria-current]").first()).toBeVisible();
});

test("the map hides the answer of today's puzzle", async ({ page }) => {
  const list = await atlas(page);
  const scenes = (await (await page.request.get("/game/scenes.json")).json()) as Scene[];
  const secret = sceneOfDay(scenes.map((s) => s.id), dayNumber(new Date()));
  const entry = list.find((e) => e.game === secret)!;
  await page.goto(`/map/${entry.id}`);
  await expect(page.locator("h1")).toHaveText(`${list.length - 1} places, then and now`);
  // The page shows a note in place of the pictures, so it has no name of a place at all.
  await expect(page.locator(".away")).toBeVisible();
  await expect(page.locator(".caption h2")).toHaveCount(0);
  await expect(page).not.toHaveTitle(new RegExp(entry.name));
  await page.getByRole("button", { name: "Show me another place" }).click();
  await expect(page.locator(".caption h2")).toBeVisible();
});

test("a map that stays open past midnight hides the new puzzle, also in the tab title", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-24T15:59:00Z") });
  const list = await atlas(page);
  const scenes = (await (await page.request.get("/game/scenes.json")).json()) as Scene[];
  const next = sceneOfDay(scenes.map((s) => s.id), dayNumber(new Date("2026-12-24T16:01:00Z")));
  const entry = list.find((e) => e.game === next)!;
  await page.goto(`/map/${entry.id}`);
  await expect(page.locator(".caption h2")).toHaveText(`${entry.name}, ${entry.province}`);
  await expect(page).toHaveTitle(new RegExp(entry.name));
  await page.clock.runFor(90_000);
  // The note that the place is back tomorrow takes the room of its pictures and its name.
  await expect(page.locator(".away")).toContainText("back tomorrow");
  await expect(page.locator(".caption h2")).toHaveCount(0);
  await expect(page).not.toHaveTitle(new RegExp(entry.name));
});

test("the search still works when the outline of the map does not load", async ({ page }) => {
  await page.route("**/game/provinces.json", (r) => r.fulfill({ status: 503 }));
  await page.goto("/map");
  await expect(page.locator(".atlasmap")).toContainText("The map did not load");
  await page.getByRole("searchbox").fill("Angono");
  await page.keyboard.press("Enter");
  await expect(page.locator(".caption h2")).toContainText("Angono");
});

test("a tap during a load does not download a file twice, and the game leaves the story files alone", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  const asked: string[] = [];
  page.on("request", (r) => r.url().endsWith(".json") && asked.push(new URL(r.url()).pathname));
  await page.route("**/game/*.json", async (r) => {
    await held;
    await r.continue();
  });
  await page.goto("/saan-ito");
  const nav = page.getByRole("navigation", { name: "Main" });
  await expect.poll(() => asked.length).toBe(2);
  expect(asked.sort()).toEqual(["/game/provinces.json", "/game/scenes.json"]);
  await nav.getByRole("link", { name: "Map" }).click();
  await nav.getByRole("link", { name: "Saan ito?" }).click();
  release();
  await expect(page.locator(".guessmap")).toBeVisible();
  expect(asked.filter((path) => path.startsWith("/game/"))).toHaveLength(2);
});

test("Alt and Ctrl with an arrow key leave the photo, the years and the pin alone", async ({ page, isMobile }) => {
  test.skip(isMobile, "needs a keyboard");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/manila");
  await expect(page.locator(".developing")).toHaveCount(0);
  await page.getByRole("button", { name: "Zoom in" }).click();
  const press = (selector: string, key: string, held: object) =>
    page.locator(selector).dispatchEvent("keydown", { key, bubbles: true, ...held });
  const before = await at(page);
  await press(".viewer", "ArrowRight", { altKey: true });
  await press(".viewer", "+", { ctrlKey: true });
  expect(await at(page)).toEqual(before);
  await press(".years", "ArrowLeft", { altKey: true });
  await expect(page.locator(".tag.right b")).toHaveText("2026");
  await page.goto("/saan-ito");
  await press(".guessmap svg", "ArrowRight", { metaKey: true });
  await expect(page.locator(".pin")).toHaveCount(0);
  await press(".guessmap svg", "ArrowRight", {});
  await expect(page.locator(".pin")).toHaveCount(1);
});

test("on a phone the search comes first on the map, and the pictures come first on the page of a place", async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, "phone layout");
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Baguio");
  expect(await top(".finder label")).toBeLessThan(await top(".list"));
  expect(await top(".list")).toBeLessThan(await top(".look"));
  expect(await top(".look")).toBeLessThan(await top(".atlasmap"));
  await page.locator(".list a").first().click();
  await expect(page.locator(".caption h2")).toContainText("Baguio");
  expect(await top(".look")).toBeLessThan(await top(".finder label"));
  await expect(page.locator(".look .viewer")).toBeInViewport({ ratio: 0.95 });
});

test("the map opens on the dam, and on Pinatubo while the dam is the puzzle", async ({ page, isMobile }) => {
  test.skip(isMobile, "one screen size is enough");
  const list = await atlas(page);
  const ids = ((await (await page.request.get("/game/scenes.json")).json()) as Scene[]).map((s) => s.id);
  const name = (game: string) => list.find((e) => e.game === game)!.name;
  const noon = Date.parse("2026-12-23T04:00:00Z");
  const day = Array.from({ length: 60 }, (_, i) => noon + i * 86_400_000);
  const secret = (t: number) => sceneOfDay(ids, dayNumber(new Date(t)));
  await page.clock.install({ time: new Date(day.find((t) => secret(t) !== "g017")!) });
  await page.goto("/map");
  await expect(page.locator(".caption h2")).toContainText(name("g017"));
  await page.clock.setSystemTime(new Date(day.find((t) => secret(t) === "g017")!));
  await page.goto("/map");
  await expect(page.locator(".caption h2")).toContainText(name("g004"));
});

test("the Map link shows the whole map again", async ({ page, isMobile }) => {
  test.skip(isMobile, "one screen size is enough");
  const [first] = (await atlas(page)).filter((e) => !e.game);
  await page.goto(`/map/${first!.id}`);
  const place = () => page.locator(".atlasmap svg > g").getAttribute("transform");
  await expect.poll(place).toContain("scale(3)");
  await page.getByRole("link", { name: "Map", exact: true }).click();
  await expect.poll(place).toBe("translate(0 0) scale(1)");
});

test("a nearby link clears a search that does not fit it", async ({ page }) => {
  const [first] = (await atlas(page)).filter((e) => !e.game);
  await page.goto(`/map/${first!.id}`);
  await page.getByRole("searchbox").fill(first!.name);
  await page.locator(".near a").first().click();
  await expect(page.locator(".caption h2")).not.toHaveText(`${first!.name}, ${first!.province}`);
  await expect(page.getByRole("searchbox")).toHaveValue("");
  await expect(page.locator(".dot.faded")).toHaveCount(0);
});

test("a second finger does not make the map jump", async ({ page, isMobile }) => {
  test.skip(!isMobile, "needs a touch screen");
  await page.goto("/saan-ito");
  const map = page.locator(".guessmap svg");
  await page.getByRole("button", { name: "Zoom the map in" }).click();
  await map.scrollIntoViewIfNeeded();
  const b = (await map.boundingBox())!;
  const [x, y] = [b.x + b.width * 0.3, b.y + b.height * 0.5];
  const touch = await page.context().newCDPSession(page);
  const send = (type: "touchStart" | "touchMove" | "touchEnd", points: [number, number][]) =>
    touch.send("Input.dispatchTouchEvent", { type, touchPoints: points.map(([px, py], id) => ({ x: px, y: py, id })) });
  const left = async () => Number(/translate\((\S+)/.exec((await map.locator("> g").getAttribute("transform"))!)![1]);
  const start = await left();
  const far = x + b.width * 0.5;
  await send("touchStart", [[x, y]]);
  await send("touchStart", [[x, y], [far, y]]);
  await send("touchMove", [[x + 2, y], [far, y]]);
  await send("touchEnd", []);
  expect(Math.abs((await left()) - start)).toBeLessThan(12);
});

test("the arrow keys change the year", async ({ page, isMobile }) => {
  test.skip(isMobile, "needs a keyboard");
  await page.goto("/pinatubo");
  const years = page.getByRole("radiogroup", { name: "Choose the later picture" }).getByRole("radio");
  await years.last().focus();
  await page.keyboard.press("ArrowLeft");
  await expect(years.nth(-2)).toBeChecked();
  await expect(years.nth(-2)).toBeFocused();
  await page.keyboard.press("ArrowRight");
  await expect(years.last()).toBeChecked();
  await page.keyboard.press("Shift+Tab");
  await expect(years.first()).not.toBeFocused();
});

test("a new year does not show the old picture under its date", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/scenes/pinatubo/1994*.webp", async (r) => {
    await held;
    await r.continue();
  });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/pinatubo");
  await expect(page.locator(".developing")).toHaveCount(0);
  const b = (await page.locator(".viewer").boundingBox())!;
  const clip = { x: b.x + b.width * 0.72, y: b.y + b.height * 0.65, width: 80, height: 80 };
  // An empty square makes a tiny PNG, and a piece of a photo makes a large one.
  const detail = async () => (await page.screenshot({ clip })).length;
  expect(await detail()).toBeGreaterThan(4000);
  await page.getByRole("radio", { name: "1992" }).click();
  await expect(page.locator(".tag.right b")).toHaveText("1992");
  expect(await detail()).toBeLessThan(1500);
  release();
  await expect.poll(detail).toBeGreaterThan(4000);
});

test("a search without a result explains why", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Atlantis");
  await expect(page.locator(".list")).toContainText('The map does not have "Atlantis"');
});

test("a photo that fails to load says so", async ({ page }) => {
  await page.route("**/scenes/pinatubo/now*.webp", (r) => r.fulfill({ status: 404 }));
  await page.goto("/pinatubo");
  await expect(page.getByRole("alert")).toContainText("did not load");
});

test("a puzzle photo that fails to load says so and does not cost a try", async ({ page }) => {
  await page.route("**/game/scenes/*.webp", (r) => r.fulfill({ status: 503 }));
  await page.goto("/saan-ito");
  await expect(page.getByRole("alert")).toContainText("did not load");
  const map = page.locator(".guessmap svg");
  await map.scrollIntoViewIfNeeded();
  await map.click({ position: { x: 150, y: 200 } });
  await expect(page.locator("button.go")).toBeDisabled();
});

test("another place is never the place on the screen", async ({ page }) => {
  await page.goto("/map");
  const title = page.locator(".caption h2");
  const scenes = (await (await page.request.get("/game/scenes.json")).json()) as Scene[];
  const secret = sceneOfDay(scenes.map((s) => s.id), dayNumber(new Date()));
  const list = (await atlas(page)).filter((e) => e.game !== secret);
  // This Math.random lands on the current place first. The page must still move on.
  const first = await title.innerText();
  const index = list.findIndex((e) => `${e.name}, ${e.province}` === first);
  await page.evaluate(([i, n]) => (Math.random = () => (i! + 0.5) / n!), [index, list.length]);
  for (let i = 0; i < 3; i++) {
    const before = await title.innerText();
    await page.getByRole("button", { name: "Show me another place" }).click();
    await expect(title).not.toHaveText(before);
  }
});

test("a failed game request leaves the photos and About working", async ({ page }) => {
  let down = true;
  await page.route("**/game/provinces.json", (r) => (down ? r.fulfill({ status: 503 }) : r.continue()));
  await page.goto("/");
  await expect(page.locator(".viewer")).toBeVisible();
  const nav = page.getByRole("navigation", { name: "Main" });
  await nav.getByRole("link", { name: "Saan ito?" }).click();
  await expect(page.locator("h1")).toHaveText("The photos did not load");
  await nav.getByRole("link", { name: "About" }).click();
  await expect(page.locator("h1")).toContainText("spy satellite");
  down = false;
  await nav.getByRole("link", { name: "Saan ito?" }).click();
  await expect(page.locator(".guessmap")).toBeVisible();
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

/** Puts the pin at the same spot of the whole map each time, whatever the map shows now. */
async function miss(page: Page, times: number) {
  const map = page.locator(".guessmap svg");
  for (let i = 0; i < times; i++) {
    await map.focus();
    await page.keyboard.press("Shift+ArrowRight");
    for (let k = 0; k < 4; k++) await page.keyboard.press("Shift+ArrowDown");
    await page.getByRole("button", { name: /Guess here/ }).click();
  }
}

for (const [w, h] of [
  [1024, 768],
  [1366, 650],
  [1440, 900],
  [1920, 1080],
] as const) {
  test(`the game fits a ${w} by ${h} window after five misses`, async ({ page, isMobile }) => {
    test.skip(isMobile, "sets its own window size");
    await page.setViewportSize({ width: w, height: h });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/saan-ito");
    const photo = (await page.locator(".film img").boundingBox())!;
    const frame = (await page.locator(".film").boundingBox())!;
    expect(photo.height).toBeLessThanOrEqual(frame.height + 1);
    await miss(page, 4);
    await expect(page.locator("button.go")).toBeInViewport({ ratio: 1 });
    await miss(page, 1);
    await expect(page.locator(".result")).toContainText("No tries left.");
    await expect(page.locator(".tries li").last()).not.toContainText("Go ");
    const map = (await page.locator(".guessmap").boundingBox())!;
    const talk = (await page.locator(".talk").boundingBox())!;
    expect(talk.y).toBeGreaterThanOrEqual(map.y + map.height);
  });
}

test("on a phone the guess button stays in sight, and the comparison comes into view", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/saan-ito");
  const go = page.locator("button.go");
  await page.locator(".guessmap").scrollIntoViewIfNeeded();
  await expect(go).toBeInViewport({ ratio: 1 });
  await page.locator(".guessmap svg").tap({ position: { x: 150, y: 200 } });
  await expect(page.locator(".guessmap svg")).toHaveClass("close");
  await expect(go).toBeInViewport({ ratio: 1 });
  await go.tap();
  await expect(page.locator(".acts .last")).toContainText("off.");
  await expect(page.locator(".acts .last")).toBeInViewport({ ratio: 1 });
  await miss(page, 4);
  await expect(page.locator(".puzzle .viewer")).toBeInViewport({ ratio: 0.9 });
});

test("a new puzzle arrives at midnight in Manila while the page is open", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-24T15:59:00Z") });
  await page.goto("/saan-ito");
  await expect(page.locator("h1")).toContainText("#2, 24 December");
  await page.clock.runFor(90_000);
  await expect(page.locator("h1")).toContainText("#3, 25 December");
});

test("midnight does not interrupt a puzzle that someone is playing", async ({ page }) => {
  await page.clock.install({ time: new Date("2026-12-24T15:59:00Z") });
  await page.goto("/saan-ito");
  await miss(page, 1);
  await page.clock.runFor(90_000);
  await expect(page.locator("h1")).toContainText("#2, ");
  await page.getByRole("button", { name: "Go to today's puzzle" }).click();
  await expect(page.locator("h1")).toContainText("#3, ");
  await expect(page.locator(".tries li")).toHaveCount(0);
});

test("two open tabs share the same guesses", async ({ page, context }) => {
  await page.goto("/saan-ito");
  const second = await context.newPage();
  await second.goto("/saan-ito");
  await miss(page, 1);
  await expect(second.locator(".tries li")).toHaveCount(1);
  await miss(second, 1);
  await expect(page.locator(".tries li")).toHaveCount(2);
});

test("a damaged save does not stop the game", async ({ page }) => {
  await page.addInitScript(() => localStorage.setItem("dati-saan-ito", "null"));
  await page.goto("/saan-ito");
  await expect(page.locator(".guessmap")).toBeVisible();
});

test("no page is wider than a 320 px screen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  await page.setViewportSize({ width: 320, height: 640 });
  for (const path of ["/", "/taal", "/stories", "/map", "/map/abucay-bataan", "/saan-ito", "/about"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    expect(await page.evaluate(() => document.documentElement.scrollWidth), path).toBeLessThanOrEqual(320);
  }
});

test("both rows of years fit every window width", async ({ page, isMobile }) => {
  await page.goto("/taal");
  await page.getByRole("radio", { name: "1979" }).click();
  for (const width of isMobile ? [320, 340, 364, 390, 600] : [862, 900, 973, 1024, 1072, 1182, 1224, 1300]) {
    await page.setViewportSize({ width, height: 768 });
    expect(await page.evaluate(() => document.documentElement.scrollWidth), `${width} px`).toBeLessThanOrEqual(width);
    for (const b of await page.getByRole("radio").all()) await expect(b).toBeInViewport({ ratio: 1 });
  }
});

test("the next button walks through every place and comes back to the first", async ({ page, isMobile }) => {
  test.skip(isMobile, "a finger scrolls the row on a phone");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/");
  const first = await page.locator("h1").innerText();
  const count = await page.locator(".strip a").count();
  const seen = new Set<string>();
  for (let i = 0; i < count; i++) {
    seen.add(await page.locator(".strip [aria-current]").innerText());
    await expect(page.locator(".strip [aria-current] img")).toBeInViewport({ ratio: 0.9 });
    await page.getByRole("button", { name: /^Next place/ }).click();
  }
  expect(seen.size).toBe(count);
  await expect(page.locator("h1")).toHaveText(first);
});

test("each date box stays on its own side of the line at rest", async ({ page }) => {
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const id of PLACES) {
    await page.goto(`/${id}`);
    await expect(line(page)).toBeVisible();
    const edge = (await line(page).boundingBox())!;
    const cut = edge.x + edge.width / 2;
    // A box without room for the year goes away.
    const shown = async (tag: string) => {
      const box = page.locator(`.tag.${tag}`);
      return (await box.evaluate((e) => getComputedStyle(e).opacity)) === "1" ? (await box.boundingBox())! : null;
    };
    const [old, recent] = [await shown("left"), await shown("right")];
    if (old) expect(old.x + old.width, id).toBeLessThanOrEqual(cut);
    expect(recent!.x, id).toBeGreaterThanOrEqual(cut);
  }
});

test("the row of places shows the current one", async ({ page }) => {
  await page.goto("/bulacan");
  await expect(page.locator(".strip [aria-current] img")).toBeInViewport({ ratio: 0.95 });
});

test("a phone on its side leaves room to scroll past the photo to the answer", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  await page.setViewportSize({ width: 844, height: 390 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/saan-ito");
  await miss(page, 5);
  const photo = (await page.locator(".puzzle").boundingBox())!;
  expect(photo.height).toBeLessThanOrEqual(390 * 0.72);
  await expect(page.locator(".result h2")).not.toBeEmpty();
});

test("a short window never hides the last hint behind the button", async ({ page, isMobile }) => {
  test.skip(isMobile, "sets its own window size");
  await page.setViewportSize({ width: 1366, height: 650 });
  await page.goto("/saan-ito");
  await miss(page, 4);
  const hint = (await page.locator(".hint").boundingBox())!;
  const go = (await page.locator("button.go").boundingBox())!;
  expect(hint.y + hint.height).toBeLessThanOrEqual(go.y);
  await miss(page, 1);
  await expect(page.getByRole("button", { name: "Copy your result" })).toBeInViewport({ ratio: 1 });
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

for (const path of ["/", "/map", "/saan-ito", "/about"]) {
  test(`${path} has no accessibility fault that axe can find`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
}

const STORIES = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];
const ready = async (page: Page) => {
  await expect(page.locator(".viewer .shot")).toHaveCount(2);
  await expect(page.locator(".developing")).toHaveCount(0);
};
/** Prints the page to a PDF, keeps it in test-results for a person to look at, and returns the size of each page in mm. */
async function paper(page: Page, name: string): Promise<string[]> {
  const client = await page.context().newCDPSession(page);
  const { data } = await client.send("Page.printToPDF", { preferCSSPageSize: true });
  const pdf = Buffer.from(data, "base64");
  writeFileSync(test.info().outputPath(`${name}.pdf`), pdf);
  const mm = (points: string) => Math.round((Number(points) / 72) * 25.4);
  return [...pdf.toString("latin1").matchAll(/\/MediaBox \[0 0 (\S+) (\S+)\]/g)].map((m) => `${mm(m[1]!)} by ${mm(m[2]!)}`);
}
const ordinary = async (page: Page) => (await atlas(page)).find((e) => !e.game)!;

test("a story that opens with a Landsat picture does not call it a spy photo", async ({ page }) => {
  await page.goto("/taal");
  const what = page.locator(".what");
  await expect(what).toHaveText(
    "Satellite pictures from 1990 and 2026. Drag the line to compare. Pick 1979 for the spy satellite photo.",
  );
  await page.getByRole("radio", { name: "1979" }).click();
  await expect(what).toHaveText("US spy satellite photo from 1979. Drag the line to see today.");
});

test("the note about the Visayas shows only when no place fits the search", async ({ page }) => {
  await page.goto("/map");
  const type = (text: string) => page.getByRole("searchbox").fill(text);
  const list = page.locator(".list");
  for (const [typed, found] of [
    ["Talisay City, Batangas", "Taal Volcano"],
    ["Roxas City, Isabela", "Roxas, Isabela"],
  ] as const) {
    await type(typed);
    await expect(list.locator("a").first()).toHaveText(found);
    await expect(list).not.toContainText("Visayas");
  }
  await type("Talisay City");
  await expect(list.locator("a")).toHaveText(["Cebu and Mactan"]);
  for (const typed of ["Toledo", "Roxas City", "Danao", "Bago City"]) {
    await type(typed);
    await expect(list).toContainText("The old spy photos of the Visayas are blank");
    await expect(list.locator("a")).toHaveText(["Cebu", "Tacloban"]);
  }
  for (const town of ["Santo Tomas", "San Jose"]) {
    await type(`${town} City`);
    await expect(list).toContainText("is not on the map. The nearest pictures:");
    await expect(list).not.toContainText("Visayas");
  }
});

test("a visitor from the Visayas finds Cebu, and sees that its old picture is from Landsat", async ({ page }) => {
  const bad = watch(page);
  await page.goto("/map");
  await expect(page.locator(".why").getByRole("link")).toHaveText(["Cebu", "Tacloban"]);
  const first = page.locator(".list a").first();
  for (const [typed, id] of [
    ["Tacloban", "tacloban"],
    ["Mactan", "cebu"],
    ["Lapu-Lapu City", "cebu"],
    ["Lapulapu", "cebu"],
    ["Mandaue", "cebu"],
    ["Cebu", "cebu"],
  ] as const) {
    await page.getByRole("searchbox").fill(typed);
    await expect(first, typed).toHaveAttribute("href", `/${id}`);
  }
  const picture = page.locator(".viewer");
  await page.getByRole("searchbox").fill("Tacloban");
  await first.click();
  await expect(page).toHaveURL(/\/tacloban$/);
  await ready(page);
  await expect(picture.locator(".tag.left")).toContainText("Landsat, 25 January 1973");
  await expect(picture.locator(".tag.right")).toContainText("Sentinel-2, 26 July 2025");
  await expect(page.locator("main")).not.toContainText(/spy/i);
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Cebu");
  await first.click();
  await expect(page).toHaveURL(/\/cebu$/);
  await ready(page);
  await expect(picture.locator(".tag.left")).toContainText("1973");
  await expect(picture.locator(".tag.left")).toContainText("Landsat, 26 January 1973");
  await expect(picture.locator(".edge")).toHaveText(/^LANDSAT\s+26 JAN 73$/);
  await expect(picture).not.toContainText(/spy/i);
  await expect(page.locator(".what")).toHaveText(
    "Satellite pictures from 1973 (Landsat) and 2025. Drag the line to see what changed.",
  );
  await expect(page.locator(".credit")).toContainText(
    "Pictures: USGS Landsat. Contains modified Copernicus Sentinel data 2025.",
  );
  await expect(page.locator(".limits")).toContainText("36.8 by 27.6 kilometres");
  await expect(page.locator("main")).not.toContainText(/spy/i);
  await page.goto("/embed/cebu");
  await ready(page);
  await expect(page.locator(".tag.left")).toContainText("Landsat, 26 January 1973");
  await expect(page.locator("body")).not.toContainText(/spy/i);
  expect(bad).toEqual([]);
});

test("a shared link to Cebu or Tacloban says that the old picture is from Landsat", async ({ request }) => {
  for (const path of ["/cebu", "/tacloban", "/embed/cebu", "/embed/tacloban"]) {
    const html = await (await request.get(path)).text();
    for (const name of ["description", "twitter:description"])
      expect(new RegExp(`name="${name}"\\s+content="([^"]*)"`).exec(html)?.[1], `${path} ${name}`).toContain("1973 (Landsat)");
    expect(html, path).not.toMatch(/spy/i);
    // visit.spec.ts keeps og:description equal to the lead, so the text of the preview picture names Landsat.
    if (!path.startsWith("/embed")) expect(html).toMatch(/property="og:image:alt" content="[^"]*1973 \(Landsat\)/);
  }
});

test("the note about the Visayas is above the search box, or under the pictures of a phone", async ({ page, isMobile }) => {
  await page.goto("/map");
  await ready(page);
  const note = (await page.locator(".why").boundingBox())!;
  const box = (await page.getByRole("searchbox").boundingBox())!;
  if (isMobile) expect((await page.locator(".look").boundingBox())!.y).toBeLessThan(note.y);
  else {
    expect(note.y + note.height).toBeLessThanOrEqual(box.y);
    await expect(page.locator(".why")).toBeInViewport({ ratio: 1 });
  }
  await expect(page.getByRole("searchbox")).toBeInViewport({ ratio: 1 });
  await expect(page.locator(".look .viewer")).toBeInViewport({ ratio: 0.5 });
});

test("a search with only half of the story files does not say that it shows no stories", async ({ page }) => {
  await page.route("**/scenes/stories.json", (r) => r.abort());
  await page.goto("/map");
  const list = page.locator(".list");
  await page.getByRole("searchbox").fill("Cebu");
  await expect(list.locator("a").first()).toHaveAttribute("href", "/cebu");
  await expect(list).toContainText("The stories did not load, so the search can miss one.");
  await expect(list).not.toContainText("only the places");
});

test("the first page and About say which places use spy photos and which use Landsat", async ({ page }) => {
  await page.goto("/");
  const others = page.locator(".others");
  await expect(others).toContainText("Of the 28 stories, 26 use spy photos. Cebu and Tacloban use Landsat pictures from 1973.");
  await others.getByRole("link", { name: "Tacloban" }).click();
  await expect(page).toHaveURL(/\/tacloban$/);
  await expect(others).toHaveCount(0);
  await page.goto("/about");
  await expect(page.locator("main")).toContainText("26 places with a story use spy photos");
  await expect(page.getByRole("row", { name: /^Cebu and Mactan/ })).toContainText("Landsat, 26 January 1973");
  await expect(page.getByRole("row", { name: /^Manila Bay/ })).not.toContainText("Landsat");
});

test("the title of a story finds the story", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Manila Bay had less land in 1984");
  await expect(page.locator('.list a[href="/manila"]')).toBeVisible();
  await page.getByRole("searchbox").press("Enter");
  await expect(page).toHaveURL(/\/manila$/);
});

test("a long pasted text does not block the search", async ({ page }) => {
  await page.goto("/map");
  const box = page.getByRole("searchbox");
  await box.fill(Array.from({ length: 5000 }, (_, i) => `word${i}`).join(" "));
  await expect(page.locator(".list")).toContainText("does not have");
  expect((await box.inputValue()).length).toBeLessThanOrEqual(100);
});

test("a full picture that fails after a zoom loads after Try again", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop starts with the full photo");
  let broken = true;
  await page.route(/\/scenes\/subic\/(then|now)\.webp/, (r) => (broken ? r.abort() : r.continue()));
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await ready(page);
  await expect(page.getByRole("button", { name: "Try again" })).toHaveCount(0);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.locator(".viewer [role=alert]")).toContainText("did not load");
  // The small pictures and the line stay.
  await expect(page.locator(".viewer .shot")).toHaveCount(2);
  await expect(line(page)).toBeVisible();
  broken = false;
  await page.getByRole("button", { name: "Try again" }).click();
  for (const img of await page.locator(".viewer .shot").all())
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
  await expect(page.locator(".viewer [role=alert]")).toHaveCount(0);
});

for (const how of ["Try again after the visitor zooms out", "a second zoom"])
  test(`${how} brings the full picture and clears the note`, async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop starts with the full photo");
    let broken = true;
    const asked: string[] = [];
    page.on("request", (r) => /\/scenes\/manila\/(then|now)\.webp/.test(r.url()) && asked.push(r.url()));
    await page.route(/\/scenes\/subic\/(then|now)\.webp/, (r) => (broken ? r.abort() : r.continue()));
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/subic");
    await ready(page);
    const note = page.locator(".viewer [role=alert]");
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(note).toBeVisible();
    await page.getByRole("button", { name: "Zoom out" }).click();
    await expect(page.getByRole("button", { name: "Zoom out" })).toBeDisabled();
    broken = false;
    await page.getByRole("button", { name: how === "a second zoom" ? "Zoom in" : "Try again" }).click();
    for (const img of await page.locator(".viewer .shot").all())
      await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
    await expect(note).toHaveCount(0);
    // The next place opens with its small pictures again.
    if (how === "a second zoom") await page.getByRole("button", { name: "Zoom out" }).click();
    await page.locator('.strip a[href="/manila"]').click();
    await ready(page);
    expect(asked).toEqual([]);
  });

test("the note about a full picture does not come back on a later visit to the story", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop starts with the full photo");
  await page.route(/\/scenes\/subic\/(then|now)\.webp/, (r) => r.abort());
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await ready(page);
  await page.getByRole("button", { name: "Zoom in" }).click();
  await expect(page.locator(".viewer [role=alert]")).toBeVisible();
  await page.getByRole("button", { name: "Zoom out" }).click();
  for (const id of ["manila", "subic"]) {
    await page.locator(`.strip a[href="/${id}"]`).click();
    await expect(page).toHaveURL(new RegExp(`/${id}$`));
    await ready(page);
    await expect(page.locator(".viewer [role=alert]")).toHaveCount(0);
  }
});

test("a map place shows its pictures before the story files arrive", async ({ page }) => {
  await page.route("**/scenes/*.json", () => {});
  const first = await ordinary(page);
  await page.goto(`/map/${first.id}`);
  await ready(page);
  await expect(page.locator(".caption h2")).toContainText(first.name);
});

test("a mouse click beside the line moves the line to the pointer", async ({ page, isMobile }) => {
  test.skip(isMobile, "a finger there can start to scroll the page");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/subic");
  await ready(page);
  const box = (await page.locator(".viewer").boundingBox())!;
  const edge = (await line(page).boundingBox())!;
  const x = edge.x + edge.width / 2 + 20;
  await page.mouse.click(x, box.y + box.height * 0.75);
  const now = (await line(page).boundingBox())!;
  expect(Math.abs(now.x + now.width / 2 - x)).toBeLessThan(1.5);
});

test("on a phone the map page has the same order in the document and on the screen", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  const parts = ["[type=search]", ".list", ".look", ".atlas h1", ".atlasmap"];
  /** The parts from top to bottom on the screen, and in the order of the document. */
  const order = () =>
    page.evaluate((all) => {
      const top = (s: string) => document.querySelector(s)!.getBoundingClientRect().top;
      const read = [...document.querySelectorAll(all.join())].map((e) => all.find((s) => e.matches(s))!);
      return { seen: [...all].sort((a, b) => top(a) - top(b)), read };
    }, parts);
  await page.goto("/map");
  const box = page.getByRole("searchbox");
  await expect(page.locator(".atlasmap svg")).toBeVisible();
  let now = await order();
  expect(now.read).toEqual(now.seen);
  await box.focus();
  await page.keyboard.type("Baguio");
  now = await order();
  expect(now.read).toEqual(now.seen);
  expect(now.read.slice(0, 4)).toEqual([".atlas h1", "[type=search]", ".list", ".look"]);
  // The results move up while the visitor types, and the search box keeps the keyboard.
  await expect(box).toHaveValue("Baguio");
  await expect(box).toBeFocused();
  await page.locator(".list a").first().click();
  await expect(page.locator(".caption h2")).toContainText("Baguio");
  now = await order();
  expect(now.read).toEqual(now.seen);
  expect(now.read[0]).toBe(".look");
});

for (const [w, h] of [
  [320, 240],
  [390, 300],
  [640, 480],
  [1200, 500],
] as const)
  test(`an embedded story fits a frame of ${w} by ${h}`, async ({ page }) => {
    const bad = watch(page);
    await page.setViewportSize({ width: w, height: h });
    // Without the opening move, the line stands at its rest.
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const id of ["manila", "botolan", "santacruz"]) {
      await page.goto(`/embed/${id}`);
      await ready(page);
      expect(Math.abs((await value(page)) - 50), id).toBeLessThan(25);
      // A narrow and low frame keeps room for each year only, so that the change shows. Its footer has the dates.
      const low = w < 600 && h <= 300;
      for (const tag of await page.locator(".tag").all()) {
        await expect(tag).toHaveCSS("opacity", "1");
        await expect(tag.locator("b")).toBeInViewport({ ratio: 1 });
        if (!low) await expect(tag.locator("span")).toBeInViewport({ ratio: 1 });
      }
      const size = await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight]);
      expect(size, id).toEqual([w, h]);
      await expect(page.locator(".credit")).toBeInViewport({ ratio: 1 });
      await expect(page.getByRole("link")).toBeInViewport({ ratio: 1 });
      expect((await page.locator(".viewer").boundingBox())!.height).toBeGreaterThan(h * 0.6);
      await page.screenshot({ path: test.info().outputPath(`embed-${id}.png`) });
    }
    await expect(page.getByRole("button")).toHaveCount(0);
    expect(bad).toEqual([]);
  });

test("an embedded page for an unknown story leads to the site in a new tab", async ({ page }) => {
  await page.goto("/embed/nowhere");
  await expect(page.getByRole("heading", { level: 1 })).toHaveText("This page does not exist");
  await expect(page.getByRole("link")).toHaveAttribute("target", "_blank");
});

test("the wheel over an embedded story scrolls the page around it", async ({ page }) => {
  await page.goto("/embed/manila");
  await ready(page);
  const kept = await page
    .locator(".viewer")
    .evaluate((e) => e.dispatchEvent(new WheelEvent("wheel", { cancelable: true, deltaY: 90 })));
  expect(kept).toBe(true);
});

test("the build writes a page for each embed, and search engines leave it out", async ({ page }) => {
  const get = async (path: string) => (await page.request.get(path)).text();
  for (const s of STORIES) expect(await get(`/embed/${s.id}`)).toContain('<meta name="robots" content="noindex" />');
  expect(await get("/embed/manila")).toContain("Manila Bay");
  expect(await get("/stories")).toContain(`<title>All ${STORIES.length} stories | Dati</title>`);
  const map = await get("/sitemap.xml");
  expect(map).toContain("/stories</loc>");
  expect(map).not.toContain("/embed");
});

test("every story prints on one A4 page with both pictures, their dates and three empty lines", async ({
  page,
  isMobile,
}) => {
  test.skip(isMobile, "the paper has one size");
  test.setTimeout(60_000);
  // A4 on its side is 277 by 190 mm without its margins.
  await page.setViewportSize({ width: 1047, height: 718 });
  await page.emulateMedia({ media: "print", reducedMotion: "reduce" });
  for (const s of STORIES) {
    await page.goto(`/${s.id}`);
    await ready(page);
    expect(await page.evaluate(() => document.documentElement.scrollHeight), s.id).toBeLessThanOrEqual(718);
    for (const tag of await page.locator(".tag").all()) {
      expect(await tag.evaluate((e) => getComputedStyle(e).opacity), s.id).toBe("1");
      await expect(tag.locator("span")).toBeVisible();
    }
    for (const part of [".handout", ".limits", ".credit", ".address", ".ask"]) await expect(page.locator(part)).toBeVisible();
    await expect(page.locator(".ask")).toContainText("What changed? What may have caused it?");
    await expect(page.locator(".ask hr")).toHaveCount(3);
    await expect(page.getByRole("button")).toHaveCount(0);
    expect(await paper(page, `handout-${s.id}`), s.id).toEqual(["297 by 210"]);
  }
});

test("a map place prints on one A4 page", async ({ page }) => {
  await page.goto(`/map/${(await ordinary(page)).id}`);
  await ready(page);
  expect(await paper(page, "map-place")).toEqual(["297 by 210"]);
});

test("a printed map place holds its two pictures, the dates and the credit", async ({ page }) => {
  await page.goto(`/map/${(await ordinary(page)).id}`);
  await ready(page);
  await page.emulateMedia({ media: "print" });
  const boxes = await page
    .locator("main img:visible")
    .evaluateAll((all) => all.map((e) => e.getBoundingClientRect()).map((r) => [r.left, r.right]));
  expect(boxes).toHaveLength(2);
  expect(boxes[0]![1]!).toBeLessThanOrEqual(boxes[1]![0]! + 1);
  for (const part of [".tag.left span", ".tag.right span", ".credit", ".caption h2"])
    await expect(page.locator(part)).toBeVisible();
  for (const part of [".finder", ".list", ".atlasmap", ".near", ".top", ".atlas h1"])
    await expect(page.locator(part)).toBeHidden();
});

test("in full screen the dates and the labels are larger", async ({ page, isMobile }) => {
  test.skip(isMobile, "a classroom uses a laptop");
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/manila");
  await ready(page);
  const sizes = () =>
    page.evaluate(() =>
      [".tag b", ".tag span", ".mark em"].map((s) => parseFloat(getComputedStyle(document.querySelector(s)!).fontSize)),
    );
  const before = await sizes();
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect(page.getByRole("button", { name: "Leave full screen" })).toBeVisible();
  for (const [i, px] of (await sizes()).entries()) expect(px).toBeGreaterThan(before[i]! * 1.3);
  await expect(page.locator(".mark.now.on em").first()).toBeVisible();
  await page.screenshot({ path: test.info().outputPath("full-screen.png") });
  await page.keyboard.press("Escape");
  await expect(page.getByRole("button", { name: "Full screen", exact: true })).toBeVisible();
  expect(await page.evaluate(() => document.fullscreenElement)).toBeNull();
  expect(await sizes()).toEqual(before);
});

for (const [path, name, left, right] of [
  ["/manila?from=1984&to=1995", "Manila Bay", "Spy satellite, 21 February 1984", /^Landsat, .* 1995$/],
  ["/taal", "Taal Volcano", "Landsat, 15 July 1990", "Sentinel-2, 8 April 2026"],
  ["/cebu", "Cebu and Mactan", "Landsat, 26 January 1973", "Sentinel-2, 18 January 2025"],
  ["/map/abucay-bataan", "Abucay, Bataan", "Spy satellite, 21 February 1984", "Sentinel-2, 6 January 2025"],
] as const)
  test(`the file of ${path} shows the place, dates, satellites, credit and address in readable text`, async ({ page }) => {
    await page.addInitScript(() => {
      type Line = { text: string; size: number; x: number; y: number; width: number };
      const w = window as unknown as { lines: Line[]; file?: Blob };
      w.lines = [];
      const { fillText } = CanvasRenderingContext2D.prototype;
      CanvasRenderingContext2D.prototype.fillText = function (text, x, y, room) {
        const width = Math.min(this.measureText(text).width, room ?? Infinity);
        w.lines.push({ text, x, y, width, size: parseFloat(/([\d.]+)px/.exec(this.font)![1]!) });
        fillText.call(this, text, x, y, room);
      };
      const make = URL.createObjectURL;
      URL.createObjectURL = (file: Blob) => {
        w.file = file;
        return make(file);
      };
    });
    await page.goto(path);
    await ready(page);
    await page.getByRole("button", { name: /^Download/ }).click();
    await expect(page.getByRole("status").first()).toHaveText("File saved.");
    const made = await page.evaluate(async () => {
      const w = window as unknown as { lines: { text: string; size: number; x: number; y: number; width: number }[]; file: Blob };
      const picture = await createImageBitmap(w.file);
      const pen = new OffscreenCanvas(picture.width, picture.height).getContext("2d")!;
      pen.drawImage(picture, 0, 0);
      const lines = w.lines.map((l) => {
        const { data } = pen.getImageData(l.x, l.y - l.size * 0.7, l.width, l.size * 0.7);
        const light = Array.from({ length: data.length / 4 }, (_, i) => data[i * 4]! * 0.3 + data[i * 4 + 1]! * 0.6 + data[i * 4 + 2]! * 0.1);
        return { ...l, bright: Math.max(...light.filter((_, i) => i % 7 === 0)), dark: Math.min(...light.filter((_, i) => i % 7 === 0)) };
      });
      const bytes = new Uint8Array(await w.file.arrayBuffer());
      let text = "";
      for (let i = 0; i < bytes.length; i += 30_000) text += String.fromCharCode(...bytes.subarray(i, i + 30_000));
      return { width: picture.width, height: picture.height, lines, file: btoa(text) };
    });
    writeFileSync(test.info().outputPath("download.jpg"), Buffer.from(made.file, "base64"));
    const texts = made.lines.map((l) => l.text);
    // The file outlives the page, so a story writes both years, also for its usual pair. A map place has one pair only.
    const usual: Record<string, string> = { "/taal": "/taal?from=1990&to=2026", "/cebu": "/cebu?from=1973&to=2025" };
    const address = new URL(usual[path] ?? path, page.url()).href;
    const usgs = path === "/cebu" ? "USGS Landsat" : "USGS";
    const recent = typeof right === "string" ? ` Contains modified Copernicus Sentinel data ${right.slice(-4)}.` : "";
    const credit = `Pictures: ${usgs}.${recent} Lined up by Dati, CC BY 4.0.`;
    for (const part of [name, left, right, credit, address])
      expect(texts.some((t) => (typeof part === "string" ? t === part : part.test(t))), `${part}`).toBe(true);
    for (const l of made.lines) {
      expect((l.size * 1200) / made.width, l.text).toBeGreaterThanOrEqual(12.9);
      expect(l.x + l.width, l.text).toBeLessThanOrEqual(made.width);
      expect(l.y, l.text).toBeLessThan(made.height);
      // Light text on the dark band, read back from the JPEG itself.
      expect(l.bright, l.text).toBeGreaterThan(170);
      expect(l.dark, l.text).toBeLessThan(50);
    }
  });

test("a reader on an 820 px tablet gets the arrow buttons and a menu in 16 px text", async ({ page }) => {
  await page.setViewportSize({ width: 820, height: 1180 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/manila");
  await ready(page);
  await expect(page.getByRole("button", { name: /^Next place/ })).toBeInViewport({ ratio: 1 });
  await expect(page.getByRole("button", { name: /^Previous place/ })).toBeInViewport({ ratio: 1 });
  for (const link of await page.locator(".top nav a").all())
    expect(await link.evaluate((e) => parseFloat(getComputedStyle(e).fontSize))).toBeGreaterThanOrEqual(16);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(820);
  await page.screenshot({ path: test.info().outputPath("tablet.png") });
});

test("a search says that the stories are on their way, and lets the visitor load them after a failure", async ({ page }) => {
  let state: "slow" | "broken" | "fine" = "slow";
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/scenes/*.json", async (r) => {
    if (state === "slow") await held;
    await (state === "broken" ? r.abort() : r.continue());
  });
  await page.goto("/map");
  const list = page.locator(".list");
  const story = page.locator('.list a[href="/manila"]');
  await page.getByRole("searchbox").fill("Manila Bay had less land in 1984");
  await expect(list).toContainText("The stories are still loading");
  await expect(list).not.toContainText("does not have");
  // Cebu has a story, so the page must not send its visitors away before the stories arrive.
  await page.getByRole("searchbox").fill("Cebu");
  await expect(list).toHaveText("The stories are still loading.");
  state = "broken";
  release();
  await expect(list).toContainText("The stories did not load");
  await expect(list).not.toContainText("does not have");
  // The same search finds Cebu after a retry.
  state = "fine";
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(list.locator("a").first()).toHaveAttribute("href", "/cebu");
  await expect(list).not.toContainText("did not load");
  state = "broken";
  await page.reload();
  // The places do not need the stories.
  await page.getByRole("searchbox").fill("Angono");
  await expect(list.locator("a").first()).toContainText("Angono");
  await expect(list).toContainText("The stories did not load");
  await page.getByRole("searchbox").fill("Manila Bay had less land in 1984");
  state = "fine";
  await list.getByRole("button", { name: "Try again" }).click();
  await expect(story).toBeVisible();
  await expect(list).not.toContainText("did not load");
});

test("Share, Download and Embed pin both years, also for the pair that a story opens with", async ({ page, context }) => {
  await context.grantPermissions(["clipboard-read", "clipboard-write"]);
  await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
  await page.goto("/taal");
  const copied = async (button: string) => {
    await page.getByRole("button", { name: button }).click();
    await expect(page.getByRole("status").first()).toContainText("copied");
    return page.evaluate(() => navigator.clipboard.readText());
  };
  expect(await copied("Share")).toMatch(/\/taal\?from=1990&to=2026$/);
  expect(await copied("Embed")).toContain('/embed/taal?from=1990&amp;to=2026"');
  // The address of the page itself stays short.
  await expect(page).toHaveURL(/\/taal$/);
});

test("with the headers of vercel.json, another site can frame the pages under /embed/ only, and an unknown page answers 404", async ({
  page,
}) => {
  // A stand-in for the host: it serves the build with the rules of vercel.json. Only a deployment can check the host itself.
  type Rule = { source: string; headers: { key: string; value: string }[] };
  const { headers: rules } = JSON.parse(readFileSync("vercel.json", "utf8")) as { headers: Rule[] };
  const types: Record<string, string> = { html: "text/html", js: "text/javascript", css: "text/css", json: "application/json" };
  await page.route("https://dati.example/**", async (r) => {
    const path = new URL(r.request().url()).pathname;
    const files = [path === "/" ? "/index.html" : path, `${path}.html`].map((f) => `dist-e2e${f}`);
    const file = files.find((f) => existsSync(f) && statSync(f).isFile());
    const headers: Record<string, string> = {};
    for (const rule of rules)
      if (new RegExp(`^${rule.source}$`).test(path)) for (const h of rule.headers) headers[h.key] = h.value;
    const from = file ?? "dist-e2e/404.html";
    headers["Content-Type"] = types[from.split(".").pop()!] ?? "application/octet-stream";
    await r.fulfill({ status: file ? 200 : 404, headers, body: readFileSync(from) });
  });
  const framed = ["/embed/manila?from=1984&to=1995", "/embed/map/abucay-bataan", "/embed/nowhere"];
  const paths = [...framed, "/manila", "/map/abucay-bataan", "/stories", "/"];
  await page.route("https://news.example/", (r) =>
    r.fulfill({
      contentType: "text/html",
      body: paths.map((p) => `<iframe src="https://dati.example${p}" width="640" height="480"></iframe>`).join(""),
    }),
  );
  await page.goto("https://news.example/");
  const frame = (i: number) => page.frameLocator("iframe").nth(i);
  await expect(frame(0).locator(".viewer .shot")).toHaveCount(2);
  await expect(frame(0).locator(".tag.right b")).toHaveText("1995");
  await expect(frame(0).getByRole("link")).toHaveAttribute("href", "/manila?from=1984&to=1995");
  await expect(frame(1).locator("h1")).toHaveText("Abucay, Bataan");
  await expect(frame(1).locator(".viewer .shot")).toHaveCount(2);
  await expect(frame(2).locator("h1")).toHaveText("This page does not exist");
  // The browser puts its own error page into each frame that the headers block.
  const blocked = () => page.frames().filter((f) => f.url().startsWith("chrome-error:")).length;
  await expect.poll(blocked).toBe(paths.length - framed.length);
  for (let i = framed.length; i < paths.length; i++) await expect(frame(i).locator("#root"), paths[i]).toHaveCount(0);

  for (const [path, status] of [["/embed/nowhere", 404], ["/nowhere", 404], ["/manila/extra", 404], ["/stories", 200]] as const) {
    const answer = (await page.goto(`https://dati.example${path}`))!;
    expect(answer.status(), path).toBe(status);
    expect(answer.headers()["x-frame-options"], path).toBe(path.startsWith("/embed/") ? undefined : "DENY");
    await expect(page.locator("h1")).toHaveText(status === 404 ? "This page does not exist" : `All ${STORIES.length} stories`);
  }
});

for (const won of [true, false])
  test(`after a ${won ? "win" : "loss"} the button stands directly under the answer`, async ({ page }) => {
    const scenes = JSON.parse(readFileSync("public/game/scenes.json", "utf8")) as Scene[];
    const day = dayNumber(new Date());
    const { lon, lat } = scenes.find((s) => s.id === sceneOfDay(scenes.map((x) => x.id), day))!;
    const guesses = won ? [{ lon, lat }] : Array(5).fill({ lon, lat: lat > 12 ? lat - 6 : lat + 6 });
    await page.addInitScript((v) => localStorage.setItem("dati-saan-ito", v), JSON.stringify({ [day]: guesses }));
    await page.goto("/saan-ito");
    await ready(page);
    const answer = (await page.locator(".result > p").last().boundingBox())!;
    const button = (await page.getByRole("button", { name: "Copy your result" }).boundingBox())!;
    const tries = (await page.locator(".tries").boundingBox())!;
    expect(button.y - (answer.y + answer.height)).toBeLessThan(24);
    expect(button.y).toBeGreaterThan(answer.y + answer.height - 1);
    expect(tries.y).toBeGreaterThan(button.y + button.height - 1);
    await page.screenshot({ path: test.info().outputPath("result.png") });
  });

test("the list of stories shows a picture, a title and the years for each story", async ({ page }) => {
  await page.goto("/stories");
  await expect(page.locator(".stories li")).toHaveCount(STORIES.length);
  for (const item of await page.locator(".stories li").all()) {
    await expect(item.locator("b")).not.toBeEmpty();
    await expect(item.locator("span")).toHaveText(/^19\d\d to 20\d\d$/);
    await item.scrollIntoViewIfNeeded();
    await expect.poll(() => item.locator("img").evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0);
  }
  await page.screenshot({ path: test.info().outputPath("stories.png"), fullPage: true });
});

test("a phone sends the result of the game through its share menu", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop copies the text");
  await page.addInitScript(() => {
    const w = window as unknown as { sent: ShareData[] };
    w.sent = [];
    Object.defineProperty(navigator, "share", { value: async (d: ShareData) => void w.sent.push(d) });
  });
  await page.goto("/saan-ito");
  await miss(page, 5);
  await page.getByRole("button", { name: "Copy your result" }).click();
  const [sent] = await page.evaluate(() => (window as unknown as { sent: ShareData[] }).sent);
  expect(sent!.text).toMatch(/closest: .*km[\s\S]*\/saan-ito$/);
});

test("a download without its pictures says so, and the button works again", async ({ page }) => {
  await page.goto("/subic");
  await ready(page);
  await page.evaluate(() => (HTMLImageElement.prototype.decode = () => Promise.reject(new Error("offline"))));
  const button = page.getByRole("button", { name: /^Download/ });
  await button.click();
  await expect(page.getByRole("status").first()).toContainText("did not load");
  await expect(button).toBeEnabled();
});

/** The number of lines that the text of an element takes. */
const lines = (page: Page, selector: string) =>
  page.locator(selector).evaluateAll((all) =>
    all.map((e) => {
      const range = document.createRange();
      range.selectNodeContents(e);
      return new Set([...range.getClientRects()].map((r) => Math.round(r.top))).size;
    }),
  );

test("search results look like links, and a finger can hit them", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone and tablet layout");
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Cavite");
  for (const link of await page.locator(".list li a").all()) {
    await expect(link).toHaveCSS("text-decoration-line", "underline");
    expect((await link.boundingBox())!.height).toBeGreaterThanOrEqual(44);
  }
});

test("on a 320 px screen every story keeps the year of the old picture", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  test.setTimeout(90_000);
  await page.setViewportSize({ width: 320, height: 640 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  for (const id of PLACES) {
    await page.goto(`/${id}`);
    await ready(page);
    await expect(page.locator(".tag.left"), id).toHaveCSS("opacity", "1");
  }
});

test("on a phone the guess button leaves no strip of map under it", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  await page.goto("/saan-ito");
  await page.locator(".guessmap").scrollIntoViewIfNeeded();
  const bar = (await page.locator(".play > .acts").boundingBox())!;
  expect(Math.round(bar.y + bar.height)).toBe(844);
});

test("on a phone a link under the search box leads to the map", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop shows the map on the first screen");
  await page.goto("/map");
  const places = await page.locator("h1").innerText();
  const link = page.getByRole("link", { name: `See all ${parseInt(places)} places on the map` });
  const box = (await page.getByRole("searchbox").boundingBox())!;
  const under = (await link.boundingBox())!;
  expect(under.y).toBeGreaterThanOrEqual(box.y + box.height);
  expect(under.y - (box.y + box.height)).toBeLessThan(16);
  expect(under.height).toBeGreaterThanOrEqual(44);
  await link.click();
  await expect(page.locator(".atlasmap")).toBeInViewport({ ratio: 0.9 });
  await expect(page.locator(".atlasmap svg > g")).toHaveAttribute("transform", "translate(0 0) scale(1)");
  // The page of one place zooms its map in, so a link to all places does not fit there.
  const [first] = (await atlas(page)).filter((e) => !e.game);
  await page.goto(`/map/${first!.id}`);
  await expect(page.getByRole("searchbox")).toBeVisible();
  await expect(page.getByRole("link", { name: /places on the map/ })).toHaveCount(0);
});

test("Enter opens a place of the area that the visitor typed", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Metro Manila");
  await expect(page.locator(".list a").first()).toContainText("Metro Manila");
  await page.getByRole("searchbox").press("Enter");
  await expect(page).toHaveURL(/\/map\/.*metro-manila$/);
});

test("the line stays away until both pictures are ready", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route(/\/scenes\/manila\/now.*\.webp/, async (r) => {
    await held;
    await r.continue();
  });
  await page.goto("/manila", { waitUntil: "domcontentloaded" });
  await expect(page.locator(".viewer .developing")).toBeVisible();
  await expect(page.locator(".line")).toBeHidden();
  release();
  await expect(line(page)).toBeVisible();
});

test("a phone shows one whole film number under the picture", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop has room for each number");
  await page.goto("/manila");
  await expect(page.locator(".edge")).toHaveText(/D3C/);
  expect((await page.locator(".edge").innerText()).trim()).toMatch(/^\S+ +\d{1,2} [A-Z]{3} \d\d$/);
});

test("on a phone the text of an unknown page starts under the logo", async ({ page, isMobile }) => {
  test.skip(!isMobile, "a laptop centres the text");
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto("/nowhere");
    const title = (await page.locator("h1").boundingBox())!;
    const logo = (await page.locator(".brand").boundingBox())!;
    expect(title.x, `${width} px`).toBe(logo.x);
  }
});

test("a printed map place reads like the handout of a story", async ({ page, isMobile }) => {
  test.skip(isMobile, "the paper has one size");
  await page.setViewportSize({ width: 1047, height: 718 });
  await page.goto(`/map/${(await ordinary(page)).id}`);
  await ready(page);
  await page.emulateMedia({ media: "print" });
  const top = async (part: string) => (await page.locator(part).first().boundingBox())!.y;
  const order = [".caption h2", ".viewer .shot", ".look .ask", ".look .credit", ".look .accuracy"];
  const seen = [];
  for (const part of order) seen.push(await top(part));
  expect(seen).toEqual([...seen].sort((a, b) => a - b));
  await expect(page.locator(".look .ask")).toContainText("What changed? What may have caused it?");
  await expect(page.locator(".look .ask hr")).toHaveCount(3);
  await expect(page.locator(".look .accuracy")).toHaveText(
    "The two pictures can lie up to 100 metres apart, and more in steep mountains.",
  );
  expect(await paper(page, "map-handout")).toEqual(["297 by 210"]);
});

for (const [w, h] of [
  [320, 640],
  [390, 844],
  [900, 700],
  [1180, 800],
  [1366, 768],
])
  test(`each date stays on one line in a ${w} by ${h} window`, async ({ page, isMobile }) => {
    test.skip(isMobile !== w! < 700, "one project for each size");
    await page.setViewportSize({ width: w!, height: h! });
    await page.emulateMedia({ reducedMotion: "reduce" });
    for (const id of ["davao", "manila", "gensan"]) {
      await page.goto(`/${id}`);
      await ready(page);
      for (const n of await lines(page, ".tag time")) expect(n, id).toBeLessThanOrEqual(1);
      for (const tag of await page.locator(".tag").all())
        expect(await tag.evaluate((e) => e.scrollWidth - e.clientWidth), id).toBeLessThanOrEqual(0);
    }
    await expect(page.locator(".tag.right time")).toBeVisible();
  });

test("in full screen a short label stays on one line", async ({ page, isMobile }) => {
  test.skip(isMobile, "a classroom uses a laptop");
  await page.setViewportSize({ width: 1200, height: 750 });
  await page.emulateMedia({ reducedMotion: "reduce" });
  await page.goto("/manila");
  await ready(page);
  await page.getByRole("button", { name: "Full screen" }).click();
  await expect(page.getByRole("button", { name: "Leave full screen" })).toBeVisible();
  await expect(page.locator(".mark.now.on em", { hasText: "Mostly filled after 1995" })).toBeVisible();
  for (const n of await lines(page, ".mark.on em")) expect(n).toBe(1);
});

for (const won of [true, false])
  test(`after a ${won ? "win" : "loss"} the old photo has its date, and not before`, async ({ page }) => {
    const scenes = JSON.parse(readFileSync("public/game/scenes.json", "utf8")) as Scene[];
    const day = dayNumber(new Date());
    const scene = scenes.find((s) => s.id === sceneOfDay(scenes.map((x) => x.id), day))!;
    test.skip(!scene.today, "a puzzle without a recent picture shows no date box");
    const taken = new Date(`${scene.date}T00:00:00Z`).toLocaleDateString("en-GB", {
      day: "numeric",
      month: "long",
      year: "numeric",
      timeZone: "UTC",
    });
    await page.goto("/saan-ito");
    await expect(page.locator(".film img")).toBeVisible();
    await expect(page.locator(".puzzle")).not.toContainText(taken);
    const { lon, lat } = scene;
    const guesses = won ? [{ lon, lat }] : Array(5).fill({ lon, lat: lat > 12 ? lat - 6 : lat + 6 });
    await page.evaluate((v) => localStorage.setItem("dati-saan-ito", v), JSON.stringify({ [day]: guesses }));
    await page.reload();
    await ready(page);
    await expect(page.locator(".puzzle .tag.left")).toContainText(`Spy satellite, ${taken}`);
  });

for (const [w, h] of [
  [640, 480],
  [1200, 700],
])
  test(`an embedded story of ${w} by ${h} opens on the view of its page, without labels`, async ({ page }) => {
    await page.setViewportSize({ width: w!, height: h! });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/embed/manila");
    await ready(page);
    const stories = JSON.parse(readFileSync("public/scenes/stories.json", "utf8")) as Story[];
    const places = JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[];
    const islands = stories.find((s) => s.id === "manila")!.marks.find((m) => m.label === "New islands")!;
    const place = places.find((p) => p.id === "manila")!;
    const spot = await page.locator(".viewer .shot").first().evaluate(
      (img, [x, y, width]) => {
        const r = img.getBoundingClientRect();
        return { x: r.x + (x! / width!) * r.width, y: r.y + (y! / width!) * r.width };
      },
      [islands.x, islands.y, place.width],
    );
    const edge = (await line(page).boundingBox())!;
    expect(spot.x).toBeGreaterThan(edge.x + edge.width / 2);
    expect(spot.x).toBeLessThan(w!);
    expect(spot.y).toBeGreaterThan(0);
    expect(spot.y).toBeLessThan(h!);
    await expect(page.locator(".mark")).toHaveCount(0);
  });
