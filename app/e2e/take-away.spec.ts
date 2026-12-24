// What teachers, reporters and players must be able to take away from the site. The review found none of these.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { Entry } from "../src/lib/atlas";
import { dayNumber, sceneOfDay } from "../src/lib/game";
import type { Scene, Story } from "../src/types";

const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const STORIES = read<Story[]>("public/scenes/stories.json");
const MAP = read<Entry[]>("public/atlas/index.json");
const SCENES = read<Scene[]>("public/game/scenes.json");
const ids = SCENES.map((s) => s.id);
const open = MAP.find((e) => !e.game)!;

const ready = async (page: Page) => {
  await expect(page.locator(".viewer .shot")).toHaveCount(2);
  await expect(page.locator(".developing")).toHaveCount(0);
};
const status = (page: Page) => page.getByRole("status").first();

/** Width and height of a JPEG, from its frame header. */
function jpegSize(file: Buffer): [number, number] {
  let at = 2;
  while (at < file.length) {
    const mark = file[at + 1]!;
    if (mark >= 0xc0 && mark <= 0xc3) return [file.readUInt16BE(at + 7), file.readUInt16BE(at + 5)];
    at += 2 + file.readUInt16BE(at + 2);
  }
  throw new Error("not a JPEG");
}

test.describe("send a place", () => {
  test("Share copies the address with the chosen years", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
    await page.goto("/manila?from=1984&to=1995");
    await page.getByRole("button", { name: "Share" }).click();
    await expect(status(page)).toContainText(/copied/i);
    expect(await page.evaluate(() => navigator.clipboard.readText())).toMatch(/\/manila\?.*to=1995$/);
  });

  test("a phone opens its own share menu, and closing it is not an error", async ({ page }) => {
    await page.addInitScript(() => {
      const w = window as unknown as { sent: ShareData[] };
      w.sent = [];
      Object.defineProperty(navigator, "share", {
        value: async (d: ShareData) => {
          w.sent.push(d);
          throw new DOMException("closed", "AbortError");
        },
      });
    });
    const bad: string[] = [];
    page.on("pageerror", (e) => bad.push(e.message));
    await page.goto(`/map/${open.id}`);
    await page.getByRole("button", { name: "Share" }).click();
    const [sent] = await page.evaluate(() => (window as unknown as { sent: ShareData[] }).sent);
    expect(sent!.url).toContain(`/map/${open.id}`);
    expect(sent!.title).toContain(open.name);
    expect(bad).toEqual([]);
  });
});

test.describe("use a comparison elsewhere", () => {
  test("a story shows who made its pictures", async ({ page }) => {
    await page.goto("/manila");
    const credit = page.locator(".credit").first();
    await expect(credit).toContainText("USGS");
    await expect(credit).toContainText("Copernicus Sentinel");
    await expect(credit).toContainText("CC BY 4.0");
  });

  for (const [path, name] of [
    ["/manila", /^dati-manila-1984-2026\.jpg$/],
    ["/manila?from=1984&to=1995", /^dati-manila-1984-1995\.jpg$/],
    [`/map/${open.id}`, new RegExp(`^dati-${open.id}-\\d{4}-\\d{4}\\.jpg$`)],
  ] as const)
    test(`${path} gives one picture file with both years`, async ({ page }) => {
      await page.goto(path);
      await ready(page);
      const [file] = await Promise.all([
        page.waitForEvent("download"),
        page.getByRole("button", { name: /^Download/ }).click(),
      ]);
      expect(file.suggestedFilename()).toMatch(name);
      const bytes = readFileSync(await file.path());
      const [w, h] = jpegSize(bytes);
      expect(w).toBeGreaterThanOrEqual(2000);
      expect(w / h).toBeGreaterThan(2);
      expect(bytes.length).toBeGreaterThan(200_000);
      expect(bytes.length).toBeLessThan(6_000_000);
    });

  test("a story gives the code to embed it", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto("/manila?from=1984&to=1995");
    await page.getByRole("button", { name: /embed/i }).click();
    const code = await page.evaluate(() => navigator.clipboard.readText());
    expect(code).toMatch(/^<iframe [^>]*src="http[^"]*\/embed\/manila\?[^"]*to=1995"[^>]*><\/iframe>$/);
    expect(code).toMatch(/title="[^"]*Manila Bay[^"]*"/);
  });

  test("the embedded page holds the pictures, the credit and a link, and nothing else", async ({ page }) => {
    await page.setViewportSize({ width: 640, height: 480 });
    await page.goto("/embed/manila?from=1984&to=1995");
    await ready(page);
    await expect(page.getByRole("navigation", { name: "Main" })).toHaveCount(0);
    await expect(page.locator(".story, .dock")).toHaveCount(0);
    await expect(page.locator(".tag.right b")).toHaveText("1995");
    await expect(page.locator(".credit")).toBeInViewport({ ratio: 1 });
    const back = page.getByRole("link", { name: /dati/i });
    await expect(back).toHaveAttribute("href", /\/manila/);
    await expect(back).toHaveAttribute("target", "_blank");
    expect(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight)).toBe(true);
  });

  test("only the embedded page can stand in another site", () => {
    type Rule = { source: string; headers: { key: string; value: string }[] };
    const rules = read<{ headers: Rule[] }>("vercel.json").headers;
    const sent = (path: string) => {
      const out: Record<string, string> = {};
      for (const r of rules)
        if (new RegExp(`^${r.source}$`).test(path)) for (const h of r.headers) out[h.key.toLowerCase()] = h.value;
      return out;
    };
    for (const path of ["/", "/manila", "/map/x", "/saan-ito", "/embedded"]) {
      expect(sent(path)["x-frame-options"], path).toBe("DENY");
      expect(sent(path)["content-security-policy"], path).toContain("frame-ancestors 'none'");
    }
    const embed = sent("/embed/manila");
    expect(embed["x-frame-options"]).toBeUndefined();
    expect(embed["content-security-policy"]).toContain("frame-ancestors *");
    expect(embed["content-security-policy"]).toContain("script-src 'self'");
    expect(embed["x-content-type-options"]).toBe("nosniff");
  });
});

test.describe("teach with a story", () => {
  test("one page lists every story by theme", async ({ page }) => {
    await page.goto("/");
    await page.getByRole("link", { name: `All ${STORIES.length} stories` }).click();
    await expect(page).toHaveURL(/\/stories$/);
    await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
    expect(await page.locator("main h2").count()).toBeGreaterThanOrEqual(4);
    const links = await page.locator("main a[href]").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
    for (const s of STORIES) expect(links.filter((l) => l === `/${s.id}`), s.id).toHaveLength(1);
    await expect(page.locator("main")).toContainText(STORIES[1]!.title);
    await expect(page.getByRole("link", { name: "Stories", exact: true })).toHaveAttribute("aria-current", "page");
  });

  test("a printed story is a handout with both pictures and dark text", async ({ page }) => {
    await page.goto("/manila");
    await ready(page);
    await page.emulateMedia({ media: "print" });
    await expect(page.locator(".top")).toBeHidden();
    await expect(page.locator(".dock")).toBeHidden();
    const boxes = await page.locator("main img:visible").evaluateAll((all) =>
      all.map((e) => e.getBoundingClientRect()).filter((r) => r.width > 200).map((r) => [r.left, r.right, r.width]),
    );
    expect(boxes).toHaveLength(2);
    expect(boxes[0]![1]!).toBeLessThanOrEqual(boxes[1]![0]! + 1);
    // The lead and the sources give the answer away, so the handout has its own title and the address of the page.
    for (const part of [".story .handout", ".story .limits", ".address"]) {
      await expect(page.locator(part)).toBeVisible();
      const dark = await page.locator(part).evaluate((e) => getComputedStyle(e).color);
      expect(Math.max(...dark.match(/\d+/g)!.slice(0, 3).map(Number)), part).toBeLessThan(90);
    }
    await expect(page.locator(".credit").first()).toBeVisible();
    await expect(page.getByRole("button", { name: "Share" })).toBeHidden();
  });

  test("the picture fills a projector screen", async ({ page, isMobile }) => {
    test.skip(isMobile, "a classroom uses a laptop");
    await page.goto("/manila");
    await ready(page);
    await page.getByRole("button", { name: "Full screen" }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement?.className ?? "")).toContain("viewer");
    await expect(page.getByRole("slider")).toBeVisible();
    await page.getByRole("button", { name: "Leave full screen" }).click();
    await expect.poll(() => page.evaluate(() => document.fullscreenElement === null)).toBe(true);
  });
});

test.describe("come back to the game", () => {
  const today = () => dayNumber(new Date());
  /** Stores a finished game for a day: a win on the first try, or five misses. */
  const saved = (day: number, won: boolean) => {
    const s = SCENES.find((x) => x.id === sceneOfDay(ids, day))!;
    const miss = { lon: s.lon, lat: s.lat > 12 ? s.lat - 6 : s.lat + 6 };
    return won ? [{ lon: s.lon, lat: s.lat }] : Array(5).fill(miss);
  };
  const keep = (page: Page, days: Record<number, unknown>) =>
    page.addInitScript((v) => localStorage.setItem("dati-saan-ito", v), JSON.stringify(days));

  test("a player sees the streak before today's game", async ({ page }) => {
    await page.clock.setFixedTime(new Date("2026-12-28T04:00:00Z"));
    await keep(page, { 2: saved(2, false), 3: saved(3, true), 4: saved(4, true), 5: saved(5, true) });
    await page.goto("/saan-ito");
    await expect(page.locator(".record")).toContainText(/3 wins? in a row/i);
    await expect(page.locator(".record")).toContainText(/4 played/i);
  });

  test("a new player does not see an empty score", async ({ page }) => {
    await page.goto("/saan-ito");
    await expect(page.locator("h1")).toBeVisible();
    await expect(page.locator(".record")).toHaveCount(0);
  });

  for (const won of [true, false])
    test(`after a ${won ? "win" : "loss"} the copy button is in sight, and the text says how close it was`, async ({
      page,
      context,
    }) => {
      await context.grantPermissions(["clipboard-read", "clipboard-write"]);
      await page.addInitScript(() => Object.defineProperty(navigator, "share", { value: undefined }));
      await keep(page, { [today()]: saved(today(), won) });
      await page.goto("/saan-ito");
      const copy = page.getByRole("button", { name: "Copy your result" });
      await expect(copy).toBeInViewport({ ratio: 1 });
      await copy.click();
      await expect(status(page)).not.toBeEmpty();
      const text = await page.evaluate(() => navigator.clipboard.readText());
      expect(text).toContain(won ? "1/5" : "X/5");
      expect(text).toMatch(won ? /under 10 km/ : /closest:? \d+ km/i);
      const answer = SCENES.find((s) => s.id === sceneOfDay(ids, today()))!;
      expect(text).not.toContain(answer.label);
      expect(text).not.toContain(answer.province);
    });
});

for (const path of ["/stories", "/embed/manila", "/manila?from=1984&to=1995"])
  test(`${path} has no accessibility fault that axe can find`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1, .viewer").first()).toBeVisible();
    expect((await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id)).toEqual([]);
  });
