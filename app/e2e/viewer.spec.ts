// The two photos with the line: where the line rests, the layout in each size, and photos that do not arrive.
import { readFileSync } from "node:fs";
import { devices, expect, test, type Page } from "@playwright/test";
import type { Place, Story } from "../src/types";

const read = <T>(file: string) => JSON.parse(readFileSync(`public/${file}`, "utf8")) as T;
const PLACES = read<Place[]>("scenes/index.json");
const STORIES = read<Story[]>("scenes/stories.json");
const RESTING = STORIES.filter((s) => s.rest);

const line = (page: Page) => page.getByRole("slider");
const value = async (page: Page) => Number(await line(page).getAttribute("aria-valuenow"));
const shots = (page: Page) => page.locator(".viewer .shot");
const ready = async (page: Page) => {
  await expect(shots(page)).toHaveCount(2);
  await expect(page.locator(".developing")).toHaveCount(0);
};
const calm = (page: Page) => page.emulateMedia({ reducedMotion: "reduce" });

type Box = { x: number; y: number; width: number; height: number };
/** How far two boxes reach into each other, in both directions. */
const shared = (a: Box, b: Box) => [
  Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x),
  Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y),
];
const meet = (a: Box, b: Box) => shared(a, b).every((px) => px > 1);

/** The boxes of the parts that a visitor sees on the photo. */
const seen = (page: Page) =>
  page.evaluate(() => {
    const all = (s: string) =>
      [...document.querySelectorAll(s)]
        .filter((e) => getComputedStyle(e).opacity !== "0")
        .map((e) => {
          const { x, y, width, height } = e.getBoundingClientRect();
          return { text: e.textContent ?? "", x, y, width, height };
        });
    return { labels: all(".mark.on em"), rings: all(".mark.on svg"), dates: all(".tag"), parts: all(".viewer .zoom, .fill, .line i") };
  });

test.describe("where the line rests", () => {
  test("ten stories open with the old place in sight", async ({ page, isMobile }) => {
    test.setTimeout(60_000);
    await calm(page);
    for (const s of RESTING) {
      await page.goto(`/${s.id}`);
      await ready(page);
      await expect(page.locator(".mark.then.on em").first(), s.id).toBeVisible();
      if (isMobile) expect(Math.abs((await value(page)) - 50), s.id).toBeLessThanOrEqual(1);
    }
  });

  test("on the first page the line moves once and comes back, and asks for a drag until someone drags it", async ({ page }) => {
    await page.goto("/");
    await ready(page);
    const hint = page.locator(".drag");
    await expect(hint).toHaveText("Drag me", { timeout: 6000 });
    const rest = await value(page);
    await expect.poll(() => value(page), { timeout: 4000, intervals: [50] }).toBeGreaterThan(rest + 10);
    await expect.poll(() => value(page), { timeout: 4000 }).toBe(rest);
    await page.waitForTimeout(1500);
    expect(await value(page)).toBe(rest);
    await expect(hint).toBeVisible();
    await line(page).focus();
    await page.keyboard.press("ArrowRight");
    await expect(hint).toHaveCount(0);
    // The visitor knows it now, also after a look at another story.
    await page.locator('.strip a[href="/manila"]').click();
    await expect(page).toHaveURL(/\/manila$/);
    await page.goBack();
    await ready(page);
    await expect(hint).toHaveCount(0);
  });

  test("ten stories open with the old place in sight on an iPhone with its toolbar", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a phone");
    test.setTimeout(60_000);
    await page.setViewportSize({ width: 393, height: 659 });
    await calm(page);
    for (const s of RESTING) {
      await page.goto(`/${s.id}`);
      await ready(page);
      await expect(page.locator(".mark.then.on em").first(), s.id).toBeVisible();
      expect(await value(page), s.id).toBeLessThanOrEqual(70);
    }
  });

  test("the opening move ends where an old label shows on an iPhone with its toolbar", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a phone");
    await page.setViewportSize({ width: 393, height: 659 });
    await page.goto("/cebu");
    await expect(page.locator(".mark.then.on em", { hasText: "City beside the channel" })).toBeVisible({ timeout: 9000 });
    await expect.poll(() => value(page), { timeout: 6000 }).toBeLessThan(60);
    await expect(page.locator(".mark.then.on em", { hasText: "City beside the channel" })).toBeVisible();
  });

  // The first font comes while the line waits, and the second one long after it moved.
  for (const late of [1500, 3500])
    test(`the opening move plays once and without a jump when the font comes ${late} ms late`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "one screen size is enough");
      await page.setViewportSize({ width: 393, height: 659 });
      await page.route(/covered-by-your-grace.*\.woff2/, async (r) => {
        await new Promise((done) => setTimeout(done, late));
        await r.continue();
      });
      await page.addInitScript(() => {
        const w = window as unknown as { steps: number[] };
        w.steps = [];
        const read = () => {
          const line = document.querySelector<HTMLElement>(".line");
          if (line && !line.hidden) w.steps.push(parseFloat(line.style.left));
          requestAnimationFrame(read);
        };
        requestAnimationFrame(read);
      });
      await page.goto("/cebu");
      await expect.poll(() => value(page), { timeout: 12_000 }).toBeLessThan(55);
      await page.waitForTimeout(late);
      const steps = await page.evaluate(() => (window as unknown as { steps: number[] }).steps);
      const moves = steps.slice(1).map((at, i) => steps[i]! - at);
      // A busy machine drops frames, and then one step is larger. A jump to the end has 40 points or more.
      expect(Math.max(...moves)).toBeLessThan(25);
      expect(Math.min(...moves)).toBeGreaterThan(-5);
      await expect(page.locator(".mark.then.on em")).toHaveText("City beside the channel");
    });

  test("a late font does not move the photo after a visitor moved the line", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a phone");
    await page.setViewportSize({ width: 393, height: 659 });
    let send = () => {};
    const asked = new Promise<void>((done) => (send = done));
    await page.route(/covered-by-your-grace.*\.woff2/, async (r) => {
      await asked;
      await r.continue();
    });
    await calm(page);
    await page.goto("/pinatubo", { waitUntil: "domcontentloaded" });
    await expect(line(page)).toBeVisible();
    await page.getByRole("radiogroup", { name: "Choose the later picture" }).getByRole("radio", { name: /1989/ }).click();
    await line(page).focus();
    await page.keyboard.press("ArrowLeft");
    const photo = () => shots(page).first().boundingBox();
    const before = await photo();
    send();
    await page.evaluate(() => document.fonts.ready);
    await page.waitForTimeout(400);
    expect(await photo()).toEqual(before);
  });

  for (const [id, label] of [
    ["cebu", "New bare land"],
    ["cagayandeoro", "Cleared ground in 2002"],
  ])
    test(`a tap on 2001 in ${id} shows its label`, async ({ page }) => {
      await calm(page);
      await page.goto(`/${id}`);
      await ready(page);
      const years = page.getByRole("radiogroup", { name: "Choose the later picture" }).getByRole("radio");
      await years.nth(-2).click();
      await ready(page);
      await expect(page.locator(".mark.now.on em")).toHaveText(label!);
      // The visitor's own place of the line stays when the label is in sight.
      const at = await value(page);
      await years.last().click();
      await years.nth(-2).click();
      expect(await value(page)).toBe(at);
    });

  test("a tap on 2000 in Davao shows its label beside the date box", async ({ page }) => {
    await calm(page);
    await page.goto("/davao");
    await ready(page);
    await page.getByRole("radio", { name: "2000" }).click();
    await ready(page);
    await expect(page.locator(".mark.now.on em")).toHaveText("Runway works in 2000");
  });

  test("a new earlier year that also changes the later one shows both", async ({ page }) => {
    await calm(page);
    await page.goto("/taal?from=1979&to=1990");
    await ready(page);
    await line(page).focus();
    await page.keyboard.press("Home");
    await page.getByRole("radiogroup", { name: "Choose the earlier picture" }).getByRole("radio", { name: "1990" }).click();
    await expect(page.locator(".tag.right b")).toHaveText("2026");
    await ready(page);
    await expect(page.locator(".mark.then.on em").first()).toBeVisible();
    await expect(page.locator(".mark.now.on em").first()).toBeVisible();
  });

  for (const sign of ["a key", "a touch"])
    test(`${sign} stops the move at once`, async ({ page, isMobile }) => {
      test.skip(sign === "a touch" && !isMobile, "needs a touch screen");
      await page.goto("/");
      await expect(page.locator(".drag")).toBeVisible({ timeout: 9000 });
      const rest = await value(page);
      const box = (await page.locator("h1").boundingBox())!;
      await expect.poll(() => value(page), { timeout: 4000, intervals: [30] }).toBeGreaterThan(rest + 4);
      if (sign === "a key") await page.keyboard.press("Shift");
      else await page.touchscreen.tap(box.x + 20, box.y + 10);
      const stopped = await value(page);
      expect(stopped).toBeGreaterThan(rest);
      await page.waitForTimeout(700);
      expect(await value(page)).toBe(stopped);
    });

  test("the line moves by itself only once, also when a new year loads", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".drag")).toBeVisible({ timeout: 9000 });
    const rest = await value(page);
    await expect.poll(() => value(page), { timeout: 4000, intervals: [50] }).toBeGreaterThan(rest + 10);
    await expect.poll(() => value(page), { timeout: 4000 }).toBe(rest);
    // A screen reader can click without a touch or a key.
    await page.getByRole("radio", { name: "1992" }).evaluate((e: HTMLElement) => e.click());
    await expect(page.locator(".tag.right b")).toHaveText("1992");
    await ready(page);
    for (let i = 0; i < 15; i++) {
      await page.waitForTimeout(200);
      expect(await value(page)).toBe(rest);
    }
  });

  test("a window that changes during the second move does not leave the line away from its place", async ({ page }) => {
    await page.goto("/");
    await expect(page.locator(".drag")).toBeVisible({ timeout: 9000 });
    const rest = await value(page);
    await expect.poll(() => value(page), { timeout: 4000, intervals: [30] }).toBeGreaterThan(rest + 5);
    // The toolbar of a phone browser does this when it goes away. The photo keeps its size.
    await page.evaluate(() => dispatchEvent(new Event("resize")));
    await expect.poll(() => value(page), { timeout: 1000 }).toBe(rest);
    await page.waitForTimeout(600);
    expect(await value(page)).toBe(rest);
  });

  for (const sign of ["a key", "a touch"])
    test(`${sign} during the opening move also stops the second move`, async ({ page }) => {
      await page.goto("/");
      await expect(line(page)).toBeVisible();
      await expect.poll(() => value(page), { timeout: 6000, intervals: [30] }).toBeLessThan(95);
      if (sign === "a key") await page.keyboard.press("Shift");
      else await page.locator("h1").dispatchEvent("pointerdown", { pointerType: "touch", bubbles: true });
      await expect(page.locator(".drag")).toBeVisible({ timeout: 6000 });
      const rest = await value(page);
      for (let i = 0; i < 15; i++) {
        await page.waitForTimeout(200);
        expect(await value(page)).toBe(rest);
      }
    });

  test("a visitor who wants less motion gets the hint without the move", async ({ page }) => {
    await calm(page);
    await page.goto("/");
    await ready(page);
    await expect(page.locator(".drag")).toBeVisible();
    const rest = await value(page);
    for (let i = 0; i < 12; i++) {
      await page.waitForTimeout(200);
      expect(await value(page)).toBe(rest);
    }
  });

  test("a story page does not ask for a drag", async ({ page }) => {
    await calm(page);
    await page.goto("/pinatubo");
    await ready(page);
    await expect(line(page)).toBeVisible();
    await expect(page.locator(".drag")).toHaveCount(0);
  });

  test("a new year shows when the line covers its picture", async ({ page }) => {
    await calm(page);
    await page.goto("/taal");
    await ready(page);
    await line(page).focus();
    await page.keyboard.press("End");
    // This year does not have a label, so the line goes to the middle.
    await page.getByRole("radiogroup", { name: "Choose the later picture" }).getByRole("radio").first().click();
    await expect.poll(() => value(page)).toBe(50);
    await line(page).focus();
    await page.keyboard.press("Home");
    // This one has labels, so the line goes to the right of the first one.
    await page.getByRole("radio", { name: "1979" }).click();
    await expect(page.locator(".mark.then.on em", { hasText: "Crater lake" })).toBeVisible();
  });
});

test.describe("one layout in each size", () => {
  for (const [w, h, hand] of [
    [834, 1100, false],
    [940, 800, false],
    [932, 430, true],
    [844, 390, true],
  ] as const)
    test(`the labels stay clear of the dates, the rings and the buttons in a ${w} by ${h} window`, async ({ browser, isMobile }) => {
      test.skip(isMobile, "sets its own window size");
      test.setTimeout(90_000);
      const phone = devices["Pixel 7"];
      const context = await browser.newContext({
        ...(hand ? phone : {}),
        viewport: { width: w, height: h },
        deviceScaleFactor: 1,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      for (const { id } of PLACES) {
        await page.goto(`/${id}`);
        await ready(page);
        await page.evaluate(() => document.fonts.ready);
        await line(page).focus();
        let count = 0;
        for (const stop of ["rest", 0, 20, 40, 60, 80, 100]) {
          if (stop === 0) await page.keyboard.press("Home");
          else if (stop !== "rest") for (let i = 0; i < 2; i++) await page.keyboard.press("Shift+ArrowRight");
          const { labels, rings, dates, parts } = await seen(page);
          count += labels.length;
          labels.forEach((l, i) => {
            const name = `${id}, line at ${stop}: ${l.text}`;
            for (const p of [...dates, ...parts]) expect(meet(l, p), `${name} is clear of "${p.text}"`).toBe(false);
            rings.forEach((r, k) => k !== i && expect(meet(l, r), `${name} is clear of the other ring`).toBe(false));
            // The text stands right beside its own ring.
            const gap = Math.max(...shared(l, rings[i]!).map((px) => -px));
            expect(gap, name).toBeGreaterThanOrEqual(4);
            expect(gap, name).toBeLessThanOrEqual(8);
          });
          for (const d of dates) for (const p of parts) expect(meet(d, p), `${id} at ${stop}: a date and "${p.text}"`).toBe(false);
        }
        // Without this, a page that hides all its labels passes.
        expect(count, `${id} shows labels`).toBeGreaterThan(0);
      }
      await context.close();
    });

  test("a swipe on the photo scrolls the page of a large phone on its side", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a touch screen");
    await page.setViewportSize({ width: 932, height: 430 });
    await calm(page);
    await page.goto("/manila");
    await ready(page);
    const client = await page.context().newCDPSession(page);
    const touch = (type: "touchStart" | "touchMove" | "touchEnd", ...touchPoints: { x: number; y: number }[]) =>
      client.send("Input.dispatchTouchEvent", { type, touchPoints });
    // A busy machine can lose the first swipe, so a visitor's second try counts too.
    await expect(async () => {
      const box = (await page.locator(".viewer").boundingBox())!;
      const [x, y] = [box.x + box.width * 0.6, Math.min(400, box.y + box.height * 0.8)];
      await touch("touchStart", { x, y });
      for (let up = 15; up <= 180; up += 15) {
        await touch("touchMove", { x, y: y - up });
        await page.waitForTimeout(16);
      }
      await touch("touchEnd");
      await expect.poll(() => page.evaluate(() => scrollY), { timeout: 1500 }).toBeGreaterThan(80);
    }).toPass({ timeout: 15_000 });
  });

  test("a browser that does not know full screen, such as Safari on an iPhone, shows the photos", async ({ page }) => {
    await page.addInitScript(() => Object.defineProperty(Document.prototype, "fullscreenEnabled", { value: undefined }));
    await calm(page);
    await page.goto("/pinatubo");
    await ready(page);
    await expect(line(page)).toBeVisible();
    await expect(page.locator(".mark.now.on em").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Full screen" })).toHaveCount(0);
  });

  test("a laptop window of the same size keeps its layout", async ({ page, isMobile }) => {
    test.skip(isMobile, "needs a mouse");
    await page.setViewportSize({ width: 932, height: 430 });
    await page.goto("/manila");
    await expect(page.locator(".place")).toHaveCSS("display", "grid");
  });

  test("at 400% zoom the dates, the handle and the buttons stay apart", async ({ page }) => {
    await page.setViewportSize({ width: 320, height: 256 });
    await calm(page);
    for (const path of ["/pinatubo", "/map/abucay-bataan"]) {
      await page.goto(path);
      await ready(page);
      await line(page).focus();
      for (let stop = 0; stop <= 100; stop += 10) {
        await page.keyboard.press(stop ? "Shift+ArrowRight" : "Home");
        const { dates, parts } = await seen(page);
        const all = [...dates, ...parts];
        expect(dates.length).toBeGreaterThan(0);
        all.forEach((a, i) => {
          for (const b of all.slice(i + 1)) expect(meet(a, b), `${path} at ${stop}: "${a.text}" and "${b.text}"`).toBe(false);
        });
      }
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320);
    }
  });

  test("a tablet gets shorter lines, a larger title and larger labels", async ({ page }) => {
    await page.setViewportSize({ width: 820, height: 1180 });
    await calm(page);
    await page.goto("/pinatubo");
    await ready(page);
    expect((await page.locator(".story .lead").boundingBox())!.width).toBeLessThanOrEqual(620);
    await expect(page.locator(".story h1")).toHaveCSS("font-size", "30px");
    await expect(page.locator(".mark em").first()).toHaveCSS("font-size", "24px");
  });

  test("a small frame on another site shows the new islands of Manila", async ({ page }) => {
    await calm(page);
    const spot = STORIES.find((s) => s.id === "manila")!.marks.find((m) => m.label === "New islands")!;
    const { width } = PLACES.find((p) => p.id === "manila")!;
    await page.setViewportSize({ width: 390, height: 300 });
    await page.goto("/embed/manila");
    await ready(page);
    const photo = (await shots(page).first().boundingBox())!;
    const edge = (await line(page).boundingBox())!;
    expect(photo.x + (spot.x / width) * photo.width).toBeGreaterThan(edge.x + edge.width / 2 + 10);
    await expect(page.locator(".tag.left b")).toHaveText("1984");
    await expect(page.locator(".tag.left")).toHaveCSS("opacity", "1");
  });
});

/** A photo that hangs can hold up the load event of the page, so these tests do not wait for it. */
const BEFORE_PHOTOS = { waitUntil: "domcontentloaded" } as const;

test.describe("photos that do not arrive", () => {
  test("a small copy that is missing gives way to the full photo", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop starts with the full photo");
    await page.route(/\/scenes\/subic\/\w+-m\.webp/, (r) => r.fulfill({ status: 404 }));
    await calm(page);
    await page.goto("/subic");
    await ready(page);
    for (const img of await shots(page).all())
      expect(await img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
    await expect(page.locator(".viewer [role=alert]")).toHaveCount(0);
  });

  test("a photo that hangs offers Try again after 20 seconds, and a new request brings it", async ({ page }) => {
    let hang = true;
    await page.clock.install();
    await page.route(/\/scenes\/manila\/now.*\.webp/, (r) => (hang ? undefined : r.continue()));
    await page.goto("/manila", BEFORE_PHOTOS);
    await expect(shots(page)).toHaveCount(2);
    await page.clock.runFor(19_000);
    await expect(page.locator(".viewer [role=alert]")).toHaveCount(0);
    await page.clock.runFor(2000);
    await expect(page.locator(".viewer [role=alert]")).toContainText("slow to arrive");
    hang = false;
    await page.locator(".viewer").getByRole("button", { name: "Try again" }).click();
    await ready(page);
    await expect(line(page)).toBeVisible();
  });

  for (const how of ["Try again", "a second zoom"])
    test(`a full photo that hangs after a zoom says so after 20 seconds, and ${how} brings it`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "a laptop starts with the full photo");
      let hang = true;
      await page.clock.install();
      await page.route(/\/scenes\/subic\/now\.webp/, (r) => (hang ? undefined : r.continue()));
      await calm(page);
      await page.goto("/subic");
      await ready(page);
      const note = page.locator(".viewer [role=alert]");
      await page.getByRole("button", { name: "Zoom in" }).click();
      await page.clock.runFor(19_000);
      await expect(note).toHaveCount(0);
      await page.clock.runFor(2000);
      await expect(note).toContainText("The sharper picture did not load.");
      // The small picture stays.
      await expect(shots(page)).toHaveCount(2);
      hang = false;
      if (how === "Try again") await note.getByRole("button", { name: how }).click();
      else {
        await page.getByRole("button", { name: "Zoom out" }).click();
        await page.getByRole("button", { name: "Zoom in" }).click();
      }
      for (const img of await shots(page).all())
        await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
      await expect(note).toHaveCount(0);
      await page.clock.runFor(25_000);
      await expect(note).toHaveCount(0);
    });

  test("a late failure of an old request does not bring the note back", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop starts with the full photo");
    let fail = () => {};
    let asked = 0;
    const held = new Promise<void>((done) => (fail = done));
    await page.clock.install();
    await page.route(/\/scenes\/subic\/now\.webp/, async (r) => {
      if (asked++) return r.continue();
      await held;
      await r.abort();
    });
    await calm(page);
    await page.goto("/subic");
    await ready(page);
    const note = page.locator(".viewer [role=alert]");
    await page.getByRole("button", { name: "Zoom in" }).click();
    await page.clock.runFor(21_000);
    await note.getByRole("button", { name: "Try again" }).click();
    for (const img of await shots(page).all())
      await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
    const gone = page.waitForEvent("requestfailed", (r) => /subic\/now\.webp$/.test(r.url()));
    fail();
    await gone;
    await page.waitForTimeout(300);
    await expect(note).toHaveCount(0);
  });

  test("a zoom asks for the full photo again after Try again failed too", async ({ page, isMobile }) => {
    test.skip(!isMobile, "a laptop starts with the full photo");
    let broken = true;
    await page.route(/\/scenes\/subic\/now\.webp/, (r) => (broken ? r.abort() : r.continue()));
    await calm(page);
    await page.goto("/subic");
    await ready(page);
    const note = page.locator(".viewer [role=alert]");
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect(note).toBeVisible();
    const again = page.waitForEvent("requestfailed", (r) => /subic\/now\.webp/.test(r.url()));
    await note.getByRole("button", { name: "Try again" }).click();
    await again;
    await expect(note).toBeVisible();
    broken = false;
    await page.getByRole("button", { name: "Zoom out" }).click();
    await page.getByRole("button", { name: "Zoom in" }).click();
    for (const img of await shots(page).all())
      await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
    await expect(note).toHaveCount(0);
  });

  test("the photo of the game that hangs offers Try again too", async ({ page }) => {
    let hang = true;
    await page.clock.install();
    await page.route(/\/game\/scenes\/.*\.webp/, (r) => (hang ? undefined : r.continue()));
    await page.goto("/saan-ito", BEFORE_PHOTOS);
    await expect(page.locator(".film .developing")).toHaveText("Developing the photo…");
    await page.clock.runFor(21_000);
    await expect(page.locator(".film [role=alert]")).toContainText("slow to arrive");
    hang = false;
    await page.locator(".film").getByRole("button", { name: "Try again" }).click();
    await expect(page.locator(".film .developing")).toHaveCount(0);
    expect(await page.locator(".film img").evaluate((e: HTMLImageElement) => e.naturalWidth)).toBeGreaterThan(0);
  });

  test("a slow photo that arrives after all takes the message away", async ({ page }) => {
    let release = () => {};
    const held = new Promise<void>((done) => (release = done));
    await page.clock.install();
    await page.route(/\/scenes\/manila\/now.*\.webp/, async (r) => {
      await held;
      await r.continue();
    });
    await page.goto("/manila", BEFORE_PHOTOS);
    await expect(shots(page)).toHaveCount(2);
    await page.clock.runFor(21_000);
    await expect(page.locator(".viewer [role=alert]")).toBeVisible();
    release();
    await ready(page);
    await expect(page.locator(".viewer [role=alert]")).toHaveCount(0);
  });

  test("a phone that turns keeps its small photos until the first zoom", async ({ page, isMobile }) => {
    test.skip(!isMobile, "needs a phone");
    const full: string[] = [];
    page.on("request", (r) => /\/scenes\/subic\/(then|now)\.webp/.test(r.url()) && full.push(r.url()));
    await calm(page);
    await page.goto("/subic");
    await ready(page);
    await page.setViewportSize({ width: 844, height: 390 });
    await page.waitForTimeout(500);
    await page.setViewportSize({ width: 915, height: 412 });
    await page.waitForTimeout(500);
    expect(full).toEqual([]);
    await page.getByRole("button", { name: "Zoom in" }).click();
    await expect.poll(() => full.length).toBe(2);
  });
});

test("a printed story is a small file, and the full photos come back after it", async ({ page, isMobile }) => {
  test.skip(isMobile, "a phone has the small copies already");
  await calm(page);
  await page.goto("/manila");
  await ready(page);
  const client = await page.context().newCDPSession(page);
  const { data } = await client.send("Page.printToPDF", { preferCSSPageSize: true });
  const pdf = Buffer.from(data, "base64");
  expect(pdf.length).toBeLessThan(1_500_000);
  // Both pictures are in it. Without them, the file has less than 100 KB.
  expect(pdf.length).toBeGreaterThan(300_000);
  for (const img of await shots(page).all()) {
    await expect(img).toHaveAttribute("src", /\/scenes\/manila\/(then|now)\.webp$/);
    await expect.poll(() => img.evaluate((e: HTMLImageElement) => e.naturalWidth)).toBe(1840);
  }
});

test.describe("for people who do not use a mouse, or who see less", () => {
  test("the photo shows a focus ring above the pictures", async ({ page }) => {
    await calm(page);
    await page.goto("/manila");
    await ready(page);
    const box = (await page.locator(".viewer").boundingBox())!;
    // A strip along the top edge of the photo, away from the dates.
    const clip = { x: box.x + box.width * 0.45, y: box.y, width: 30, height: 3 };
    await page.locator("h1").click();
    const before = await page.screenshot({ clip });
    await page.locator(".viewer").focus();
    await page.keyboard.press("ArrowUp");
    const ring = await page.locator(".viewer").evaluate((e) => {
      const s = getComputedStyle(e, "::after");
      return { width: s.borderTopWidth, z: Number(s.zIndex), top: Math.max(...[...e.children].map((c) => Number(getComputedStyle(c).zIndex) || 0)) };
    });
    expect(ring.width).toBe("3px");
    expect(ring.z).toBeGreaterThan(ring.top);
    expect((await page.screenshot({ clip })).equals(before)).toBe(false);
  });

  for (const path of ["/", "/manila"])
    test(`on a phone the Tab key follows the screen on ${path}`, async ({ page, isMobile }) => {
      test.skip(!isMobile, "phone layout");
      await calm(page);
      await page.goto(path);
      await ready(page);
      const parts = [".what", "h1", ".viewer", ".doors", ".times", ".strips", ".all", ".acts-row", ".credit", ".lead", ".limits", ".onward"];
      const { seen, read } = await page.evaluate((all) => {
        const here = all.filter((s) => document.querySelector(`main ${s}`));
        const top = (s: string) => document.querySelector(`main ${s}`)!.getBoundingClientRect().top;
        const found = [...document.querySelectorAll(here.map((s) => `main ${s}`).join())];
        return { seen: [...here].sort((a, b) => top(a) - top(b)), read: found.map((e) => here.find((s) => e.matches(s))!) };
      }, parts);
      expect(read).toEqual(seen);
      expect(read.length).toBe(path === "/" ? parts.length : parts.length - 1);
      // With the real key: the years come after the photo, and Share comes after the link to all stories.
      await page.getByRole("button", { name: "Zoom out" }).focus();
      await page.keyboard.press("Tab");
      if (path === "/") {
        await expect(page.locator(".doors a").first()).toBeFocused();
        await page.keyboard.press("Tab");
        await page.keyboard.press("Tab");
      }
      await expect(page.locator(".times [role=radio][aria-checked=true]").last()).toBeFocused();
      await page.locator(".all").focus();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("button", { name: "Share" })).toBeFocused();
    });

  test("the zoom buttons keep the focus at their limits, and a press there does nothing", async ({ page }) => {
    await calm(page);
    await page.goto("/manila");
    await ready(page);
    const width = async () => Math.round((await shots(page).first().boundingBox())!.width);
    const start = await width();
    const [more, less] = [page.getByRole("button", { name: "Zoom in" }), page.getByRole("button", { name: "Zoom out" })];
    await expect(less).toHaveAttribute("aria-disabled", "true");
    await less.focus();
    await page.keyboard.press("Enter");
    expect(await width()).toBe(start);
    await more.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press("Enter");
    await expect(more).toBeFocused();
    await expect(more).toHaveAttribute("aria-disabled", "true");
    // The start width is a rounded number.
    expect(Math.abs((await width()) - start * 5)).toBeLessThanOrEqual(3);
    await less.focus();
    for (let i = 0; i < 6; i++) await page.keyboard.press("Enter");
    await expect(less).toBeFocused();
    expect(await width()).toBe(start);
  });

  test("Windows high contrast keeps the arrows, the chosen year and the current page", async ({ page }) => {
    await page.emulateMedia({ forcedColors: "active", reducedMotion: "reduce" });
    await page.goto("/manila");
    await ready(page);
    const style = (selector: string, name: string) =>
      page.locator(selector).first().evaluate((e, n) => getComputedStyle(e).getPropertyValue(n), name);
    expect(await style(".line svg", "stroke")).not.toBe(await style(".line i", "background-color"));
    expect(await style(".line i", "background-color")).toBe("rgb(245, 207, 61)");
    expect(await style('.times button[aria-checked="true"]', "background-color")).not.toBe(
      await style('.times button[aria-checked="false"]', "background-color"),
    );
    expect(await style(".top nav a[aria-current]", "border-bottom-width")).toBe("3px");
    expect(await style(".top nav a:not([aria-current])", "border-bottom-width")).toBe("0px");
  });

  test("each label says its year to a screen reader", async ({ page }) => {
    await calm(page);
    await page.goto("/pinatubo");
    await ready(page);
    await expect(page.getByRole("img", { name: "Crater lake, 2025", exact: true })).toBeVisible();
    await page.goto("/taal");
    await ready(page);
    // This label has its year already.
    await expect(page.getByRole("img", { name: "Mostly brown in 2026", exact: true })).toBeVisible();
  });
});
