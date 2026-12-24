// What a first-time visitor must be able to do. Each test repeats a step where a visitor got stuck in the review.
import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";
import type { Entry } from "../src/lib/atlas";
import { dayNumber, sceneOfDay } from "../src/lib/game";
import type { Place, Scene, Story } from "../src/types";

const read = <T>(file: string) => JSON.parse(readFileSync(`public/${file}`, "utf8")) as T;
const PLACES = read<Place[]>("scenes/index.json");
const STORIES = read<Story[]>("scenes/stories.json");
const MAP = read<Entry[]>("atlas/index.json");
const SCENES = read<Scene[]>("game/scenes.json");
const secret = () =>
  MAP.find((e) => e.game === sceneOfDay(SCENES.map((s) => s.id), dayNumber(new Date())))!;
const open = () => MAP.find((e) => !e.game)!;
/** The address that the test build gets as its public home. See playwright.config.ts. */
const HOME = "https://dati.example";

const line = (page: Page) => page.getByRole("slider");
const shots = (page: Page) => page.locator(".viewer .shot");
const ready = async (page: Page) => {
  await expect(shots(page)).toHaveCount(2);
  await expect(page.locator(".developing")).toHaveCount(0);
};

test.describe("search", () => {
  test("the search box is on the first screen of the map page", async ({ page }) => {
    await page.goto("/map");
    await expect(page.getByRole("searchbox")).toBeInViewport({ ratio: 1 });
  });

  test("a phone shows the first result above the keyboard", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop shows the list beside the pictures");
    await page.goto("/map");
    await page.getByRole("searchbox").tap();
    await page.getByRole("searchbox").fill("Angono");
    const first = page.locator(".list a").first();
    await expect(first).toContainText("Angono");
    await expect(page.getByRole("searchbox")).toBeInViewport({ ratio: 1 });
    await expect(first).toBeInViewport({ ratio: 1 });
    const box = (await first.boundingBox())!;
    expect(box.y + box.height).toBeLessThan(500);
  });

  for (const [typed, found] of [
    ["Davao City", /^Davao/],
    ["baguio city", /^Baguio/],
    ["City of Tuguegarao", /^Tuguegarao/],
  ] as const)
    test(`"${typed}" finds the place`, async ({ page }) => {
      await page.goto("/map");
      await page.getByRole("searchbox").fill(typed);
      await expect(page.locator(".list a").first()).toHaveText(found);
    });

  test("the name of a story finds the story", async ({ page }) => {
    await page.goto("/map");
    await page.getByRole("searchbox").fill("Manila Bay");
    await page.locator('.list a[href="/manila"]').click();
    await expect(page).toHaveURL(/\/manila$/);
  });

  for (const town of ["Cebu City", "Iloilo", "Tacloban", "Dumaguete", "Bohol"])
    test(`"${town}" gets the real reason: the Visayas photos are blank`, async ({ page }) => {
      await page.goto("/map");
      await page.getByRole("searchbox").fill(town);
      await expect(page.locator(".list")).toContainText("Visayas");
      await expect(page.locator(".list")).not.toContainText("Clouds hide");
    });
});

test.describe("first look", () => {
  for (const [w, h] of [
    [390, 844],
    [820, 1180],
    [1366, 768],
  ])
    test(`the first ${w} by ${h} screen says what the site is and what to do`, async ({ page }) => {
      await page.setViewportSize({ width: w!, height: h! });
      await page.goto("/");
      const said = page.getByText(/spy[- ]satellite.*\bdrag\b|\bdrag\b.*spy[- ]satellite/i).first();
      await expect(said).toBeInViewport({ ratio: 1 });
      await expect(page.locator(".viewer")).toBeInViewport({ ratio: 0.5 });
    });

  test("the end of a story leads to the next one", async ({ page }) => {
    await page.goto("/pinatubo");
    await page.locator(".story").getByRole("link", { name: /^Next: Manila Bay/ }).click();
    await expect(page).toHaveURL(/\/manila$/);
  });

  test("a swipe up on the picture scrolls the page of a phone", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop does not swipe");
    await page.goto("/manila");
    await ready(page);
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number }[]) =>
      client.send("Input.dispatchTouchEvent", { type, touchPoints });
    // A busy machine can lose the first swipe, so a visitor's second try counts too.
    await expect(async () => {
      const box = (await page.locator(".viewer").boundingBox())!;
      const [x, y] = [box.x + 60, box.y + box.height * 0.6];
      await touch("touchStart", { x, y });
      for (let up = 20; up <= 260; up += 20) {
        await touch("touchMove", { x, y: y - up });
        await page.waitForTimeout(16);
      }
      await touch("touchEnd");
      await expect.poll(() => page.evaluate(() => scrollY), { timeout: 1500 }).toBeGreaterThan(120);
    }).toPass({ timeout: 15_000 });
  });
});

test.describe("weak connections", () => {
  test("a phone gets the small pictures first, and the full ones after a zoom", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop gets the full pictures");
    const sizes = new Map<string, number>();
    page.on("response", (r) => {
      if (/\/scenes\/pinatubo\/(?!thumb).*\.webp/.test(r.url())) sizes.set(r.url(), Number(r.headers()["content-length"]));
    });
    await page.goto("/");
    await ready(page);
    const sent = [...sizes.values()].reduce((a, b) => a + b, 0);
    expect(sent).toBeGreaterThan(50_000);
    expect(sent).toBeLessThan(400_000);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    for (const img of await shots(page).all())
      await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
  });

  test("something of the place shows while the pictures are on their way", async ({ page }) => {
    await page.route(/\/scenes\/pinatubo\/(?!thumb).*\.webp/, () => {});
    await page.goto("/", { waitUntil: "domcontentloaded" });
    await expect
      .poll(() =>
        page
          .locator(".viewer img")
          .evaluateAll((all) => all.some((e) => (e as HTMLImageElement).naturalWidth > 0 && e.clientWidth > 300)),
      )
      .toBe(true);
    await expect(page.locator(".viewer .developing")).toBeVisible();
  });

  test("a picture that failed loads after Try again, and the handle does not cover the message", async ({ page }) => {
    let broken = true;
    await page.route(/\/scenes\/manila\/now.*\.webp/, (r) => (broken ? r.abort() : r.continue()));
    await page.goto("/manila");
    await expect(page.locator(".viewer [role=alert]")).toBeVisible();
    await expect(line(page)).toBeHidden();
    broken = false;
    await page.locator(".viewer").getByRole("button", { name: "Try again" }).click();
    await ready(page);
    await expect(line(page)).toBeVisible();
  });

  test("a map place shows its pictures before the map outline arrives", async ({ page }) => {
    await page.route("**/game/provinces.json", () => {});
    await page.goto(`/map/${open().id}`);
    await ready(page);
    await expect(page.locator(".caption h2")).toContainText(open().name);
  });

  test("nobody can guess before the puzzle photo arrives", async ({ page }) => {
    let send = () => {};
    const wait = new Promise<void>((done) => (send = done));
    await page.route(/\/game\/scenes\/.*\.webp/, async (r) => {
      await wait;
      await r.continue();
    });
    await page.goto("/saan-ito", { waitUntil: "domcontentloaded" });
    await page.locator(".guessmap svg").focus();
    await page.keyboard.press("ArrowRight");
    const go = page.locator(".acts .go");
    await expect(page.locator(".puzzle .developing")).toBeVisible();
    await expect(go).toBeDisabled();
    send();
    await expect(page.locator(".puzzle .developing")).toHaveCount(0);
    await expect(go).toBeEnabled();
  });
});

test.describe("addresses", () => {
  for (const path of ["/tall", "/constructor", "/toString", "/__proto__", "/map/nowhere", "/manila/extra"])
    test(`${path} says that the page does not exist`, async ({ page }) => {
      const bad: string[] = [];
      page.on("pageerror", (e) => bad.push(e.message));
      await page.goto(path);
      await expect(page.getByRole("heading", { level: 1 })).toHaveText(/does not exist/i);
      await expect(page.locator("main").getByRole("link", { name: /map/i })).toBeVisible();
      expect(bad).toEqual([]);
    });

  test("a link to a place that the map hides today says to come back, and does not name the reason", async ({ page }) => {
    await page.goto(`/map/${secret().id}`);
    await expect(page.locator("main")).toContainText(/tomorrow/i);
    await expect(page.locator("main")).not.toContainText(/puzzle|saan ito/i);
    await expect(page.locator(".caption h2")).toHaveCount(0);
  });

  test("the address keeps the chosen years", async ({ page }) => {
    await page.goto("/manila");
    const later = page.getByRole("radiogroup", { name: "Choose the later picture" });
    await later.getByRole("radio", { name: "1995" }).click();
    await expect(page).toHaveURL(/\/manila\?.*to=1995/);
    await page.reload();
    await expect(later.getByRole("radio", { name: "1995" })).toBeChecked();
    await expect(page.locator(".tag.right b")).toHaveText("1995");
    await page.getByRole("link", { name: "Subic", exact: false }).first().click();
    await expect(page).toHaveURL(/\/subic$/);
  });

  test("a year that does not exist opens the usual pair", async ({ page }) => {
    await page.goto("/manila?from=abc&to=9999");
    await expect(page.locator(".tag.right b")).toHaveText("2026");
  });

  test("Shift-click opens the link in a new window and leaves this tab where it is", async ({ page, context, isMobile }) => {
    test.skip(isMobile, "a phone does not have a Shift key");
    await page.goto("/manila");
    const [other] = await Promise.all([
      context.waitForEvent("page"),
      page.getByRole("link", { name: "About" }).click({ modifiers: ["Shift"] }),
    ]);
    await expect(other).toHaveURL(/\/about$/);
    await expect(page).toHaveURL(/\/manila$/);
  });

  test("Alt with an arrow key does not move the line", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/manila");
    await ready(page);
    const before = await line(page).getAttribute("aria-valuenow");
    await line(page).focus();
    await line(page).dispatchEvent("keydown", { key: "ArrowRight", altKey: true, bubbles: true });
    await expect(line(page)).toHaveAttribute("aria-valuenow", before!);
  });
});

test.describe("shared links", () => {
  const tag = (html: string, name: string) =>
    new RegExp(`<meta[^>]*(?:property|name)="${name}"[^>]*content="([^"]*)"`).exec(html)?.[1];
  const plain = (s = "") =>
    s.replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&amp;/g, "&");

  test("each story has its own title, text and picture in the page that a chat app reads", async ({ request }) => {
    for (const story of STORIES) {
      const html = await (await request.get(`/${story.id}`)).text();
      const name = PLACES.find((p) => p.id === story.id)!.name;
      expect(plain(/<title>([^<]*)<\/title>/.exec(html)?.[1])).toContain(name);
      expect(plain(tag(html, "og:title"))).toBe(story.title);
      expect(plain(tag(html, "og:description"))).toBe(story.lead);
      expect(tag(html, "og:image")).toBe(`${HOME}/share/${story.id}.jpg`);
      expect(tag(html, "og:url")).toBe(`${HOME}/${story.id}`);
      expect(html).toContain(`<link rel="canonical" href="${HOME}/${story.id}"`);
      expect(html.match(/property="og:title"/g)).toHaveLength(1);
    }
  });

  test("each map place has its own title and picture too", async ({ request }) => {
    for (const e of MAP.filter((_, i) => i % 15 === 0)) {
      const html = await (await request.get(`/map/${e.id}`)).text();
      expect(plain(tag(html, "og:title"))).toContain(e.name);
      expect(plain(tag(html, "og:title"))).toContain(e.date.slice(0, 4));
      expect(tag(html, "og:image")).toBe(`${HOME}/share/${e.id}.jpg`);
      expect(tag(html, "og:url")).toBe(`${HOME}/map/${e.id}`);
    }
  });

  test("the preview pictures exist, and the site map lists every page", async ({ request }) => {
    for (const id of [STORIES[0]!.id, MAP[0]!.id])
      expect((await request.get(`/share/${id}.jpg`)).headers()["content-type"]).toContain("image/jpeg");
    const map = await (await request.get("/sitemap.xml")).text();
    const all = [...STORIES.map((s) => `/${s.id}`), ...MAP.map((e) => `/map/${e.id}`), "/map", "/saan-ito", "/about"];
    for (const path of all) expect(map).toContain(`<loc>${HOME}${path}</loc>`);
  });

  test("the home page gives the true years of the photos", async ({ request }) => {
    const html = await (await request.get("/")).text();
    expect(html).not.toContain("1980s");
    expect(tag(html, "description")).toMatch(/1979 (to|and) 1984/);
  });
});
