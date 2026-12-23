import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import { drawMap, spotToBox, type Shapes } from "../src/lib/map";
import type { Entry } from "../src/lib/atlas";
import { dayNumber, sceneOfDay } from "../src/lib/game";
import type { Place, Scene } from "../src/types";

const PLACES = (JSON.parse(readFileSync("public/scenes/index.json", "utf8")) as Place[]).map((p) => p.id);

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
  test(`${id} opens with both pictures and no error`, async ({ page }) => {
    const bad = watch(page);
    await page.goto(`/${id}`);
    await expect(page.locator(".viewer .shot")).toHaveCount(2);
    await expect(page.locator(".developing")).toHaveCount(0);
    for (const img of await page.locator(".viewer .shot").all())
      expect(await img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
    await rest(page);
    const label = page.locator(".mark.now.on em").first();
    await expect(label).toBeVisible();
    const edge = (await line(page).boundingBox())!;
    const spot = (await label.boundingBox())!;
    expect(spot.x).toBeGreaterThan(edge.x + edge.width / 2);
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
    await expect(page.locator(".mark.now").first()).toHaveClass(/\bon\b/);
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
  await expect(page.locator(".shot").first()).toHaveAttribute("src", /taal\/then\.webp/);
  await page.getByRole("radio", { name: "1990" }).last().click();
  await expect(page.locator(".tag.right b")).toHaveText("1990");
  await page.getByRole("link", { name: "Subic Bay" }).click();
  await expect(page.locator(".tag.left b")).toHaveText("1984");
});

test("the map picture keeps its height in every window size", async ({ page, isMobile }) => {
  test.skip(isMobile, "sets its own window size");
  const near = (await atlas(page)).find((e) => e.game === "g017")!;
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
  await expect(page.locator(".reveal .shot")).toHaveAttribute("src", /1994\.webp/);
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

test("a slow photo does not undo the visitor's zoom", async ({ page }) => {
  let release = () => {};
  const held = new Promise<void>((done) => (release = done));
  await page.route("**/scenes/subic/now.webp", async (r) => {
    await held;
    await r.continue();
  });
  await page.goto("/subic");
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
  await expect(page.locator(".caption h2")).not.toHaveText(`${entry.name}, ${entry.province}`);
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
  await expect(page.locator(".caption h2")).not.toHaveText(`${entry.name}, ${entry.province}`);
  await expect(page).not.toHaveTitle(new RegExp(entry.name));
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
  await page.route("**/scenes/pinatubo/1994.webp", async (r) => {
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
  await expect(page.locator(".list")).toContainText('The atlas does not have "Atlantis"');
});

test("a photo that fails to load says so", async ({ page }) => {
  await page.route("**/scenes/pinatubo/now.webp", (r) => r.fulfill({ status: 404 }));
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
  for (const path of ["/", "/map", "/saan-ito", "/about"]) {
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
    await expect(page.locator(".mark.now").first()).toHaveClass(/\bon\b/);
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
