// The frame around the photos: the first page, weak connections, credit, paper, embeds and the way between pages.
import { readFileSync } from "node:fs";
import AxeBuilder from "@axe-core/playwright";
import { expect, test, type Page } from "@playwright/test";
import type { Entry } from "../src/lib/atlas";
import { longDate } from "../src/lib/dates";
import { dayNumber, sceneOfDay } from "../src/lib/game";
import type { Place, Scene, Story } from "../src/types";

const read = <T>(file: string) => JSON.parse(readFileSync(`public/${file}`, "utf8")) as T;
const PLACES = read<Place[]>("scenes/index.json");
const STORIES = read<Story[]>("scenes/stories.json");
const MAP = read<Entry[]>("atlas/index.json");
const SCENES = read<Scene[]>("game/scenes.json");
const today = () => dayNumber(new Date());
const secret = () => MAP.find((e) => e.game === sceneOfDay(SCENES.map((s) => s.id), today()))!;
const open = MAP.find((e) => !e.game)!;

const ready = async (page: Page) => {
  await expect(page.locator(".viewer .shot")).toHaveCount(2);
  await expect(page.locator(".developing")).toHaveCount(0);
};
const errors = (page: Page) => {
  const bad: string[] = [];
  page.on("pageerror", (e) => bad.push(e.message));
  return bad;
};
const menu = (page: Page, name: string) =>
  page.getByRole("navigation", { name: "Main" }).getByRole("link", { name });
const wide = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - innerWidth);

test.describe("a site that changed since the last visit", () => {
  test("a story without a place goes away, and the others stay", async ({ page }) => {
    const bad = errors(page);
    await page.route("**/scenes/index.json", (r) => r.fulfill({ json: PLACES.filter((p) => p.id !== "tacloban") }));
    await page.goto("/stories");
    await expect(page.locator(".stories li")).toHaveCount(STORIES.length - 1);
    await page.goto("/tacloban");
    await expect(page.locator("h1")).toHaveText("This page does not exist");
    expect(bad).toEqual([]);
  });

  test("a place without a story goes away too", async ({ page }) => {
    const bad = errors(page);
    await page.route("**/scenes/stories.json", (r) => r.fulfill({ json: STORIES.filter((s) => s.id !== "manila") }));
    await page.goto("/pinatubo");
    await ready(page);
    await expect(page.locator(".strip a")).toHaveCount(PLACES.length - 1);
    await page.goto("/embed/manila");
    await expect(page.locator("h1")).toHaveText("This page does not exist");
    expect(bad).toEqual([]);
  });
});

test.describe("a weak connection", () => {
  for (const how of ["fails", "hangs for 20 seconds"])
    test(`a file that ${how} gives a button, and the button works without a reload`, async ({ page }) => {
      let broken = true;
      await page.clock.install();
      await page.route("**/scenes/stories.json", async (r) => {
        if (!broken) await r.continue();
        else if (how === "fails") await r.abort();
      });
      await page.goto("/manila");
      await page.evaluate(() => Object.assign(window, { same: true }));
      if (how !== "fails") {
        await expect(page.locator(".developing")).toBeVisible();
        await page.clock.runFor(20_100);
      }
      await expect(page.locator("h1")).toHaveText("The photos did not load");
      broken = false;
      await page.getByRole("button", { name: "Try again" }).click();
      await expect(page.locator("h1")).toHaveText(STORIES.find((s) => s.id === "manila")!.title);
      expect(await page.evaluate(() => "same" in window)).toBe(true);
    });

  test("an unexpected error shows a message with a link, and the menu still works", async ({ page }) => {
    const text = STORIES.map((s) => (s.id === "manila" ? { ...s, body: undefined } : s));
    let broken = true;
    await page.route("**/scenes/stories.json", (r) => (broken ? r.fulfill({ json: text }) : r.continue()));
    await page.goto("/manila");
    await expect(page.locator("h1")).toHaveText("This page stopped working");
    await menu(page, "About").click();
    await expect(page.locator("h1")).toContainText("spy satellite");
    await page.goBack();
    await expect(page.locator("h1")).toHaveText("This page stopped working");
    broken = false;
    await page.getByRole("link", { name: "Load the page again" }).click();
    await expect(page.locator("h1")).toHaveText(STORIES.find((s) => s.id === "manila")!.title);
  });

  test("without the script, the page shows a line of text after about two seconds", async ({ page }) => {
    await page.route("**/assets/*.js", (r) => r.abort());
    await page.goto("/");
    const text = page.getByText("load the page again");
    await expect(text).toBeHidden();
    await expect(text).toBeVisible({ timeout: 4000 });
  });

  for (const path of ["/", "/stories"])
    test(`the small pictures of ${path} wait until they come near the screen, also in Safari`, async ({ page }) => {
      await page.goto(path);
      const small = page.locator(path === "/" ? ".strip img" : ".stories img");
      await expect(small).toHaveCount(STORIES.length);
      // Safari reads the attributes in the order of the page, and starts the download at "src".
      for (const names of await small.evaluateAll((all) => all.map((e) => e.getAttributeNames()))) {
        expect(names.indexOf("loading")).toBeGreaterThanOrEqual(0);
        expect(names.indexOf("loading")).toBeLessThan(names.indexOf("src"));
      }
      await expect(small.first()).toHaveAttribute("src", /\/scenes\/\w+\/split\.webp$/);
      await expect(small.last()).toHaveCSS("opacity", "1");
    });
});

test.describe("the first page", () => {
  const map = (page: Page) => page.locator("main").getByRole("link", { name: "Find your town" });
  const game = (page: Page) => page.locator("main").getByRole("link", { name: "Guess today's photo" });

  test("says what the site is in one sentence, in large light text", async ({ page }) => {
    await page.goto("/");
    const said = page.locator(".what");
    await expect(said).toHaveText(
      "Drag the yellow line to compare a US spy satellite photo of the Philippines from 1984 with today.",
    );
    await expect(said).toHaveCSS("font-size", "18px");
    await expect(said).toHaveCSS("color", "rgb(236, 232, 219)");
  });

  test("leads to the map and to the game, with the real number of places", async ({ page }) => {
    await page.goto("/");
    const count = /\d+/.exec(await map(page).innerText())![0];
    await map(page).click();
    await expect(page).toHaveURL(/\/map$/);
    await expect(page.locator("h1")).toHaveText(`${count} places, then and now`);
    await page.goBack();
    await expect(game(page)).toContainText("A new photo every day");
    await game(page).click();
    await expect(page).toHaveURL(/\/saan-ito$/);
    await page.goto("/pinatubo");
    await expect(page.locator(".story h1")).toBeVisible();
    await expect(map(page)).toHaveCount(0);
  });

  test("keeps the sentence about Cebu and Tacloban for the end of the story", async ({ page }) => {
    await page.goto("/");
    const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
    await expect(page.locator(".others")).toContainText("Cebu and Tacloban");
    expect(await top(".others")).toBeGreaterThan(await top(".limits"));
    expect(await top(".others")).toBeLessThan(await top(".from"));
  });

  test("another year leaves the visitor on the first page, with the same parts in the same places", async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto("/");
    await ready(page);
    const before = (await page.locator(".times").boundingBox())!;
    await page.getByRole("radio", { name: "1992" }).click();
    await expect(page).toHaveURL(/\/\?from=1984&to=1992$/);
    await expect(page.locator(".what")).toContainText("from 1984 with 1992.");
    await expect(map(page)).toBeVisible();
    expect(await page.locator(".times").boundingBox()).toEqual(before);
    await page.reload();
    await expect(page.getByRole("radio", { name: "1992" })).toBeChecked();
  });

  test("shows the picture, both buttons and the years on the first screen of a phone", async ({ page, isMobile }) => {
    test.skip(!isMobile, "phone layout");
    await page.goto("/");
    await expect(page.locator(".viewer")).toBeInViewport({ ratio: 1 });
    const [a, b] = [(await map(page).boundingBox())!, (await game(page).boundingBox())!];
    const picture = (await page.locator(".viewer").boundingBox())!;
    expect(a.y).toBe(b.y);
    expect(a.width).toBeCloseTo(b.width, 0);
    expect(a.y - (picture.y + picture.height)).toBeLessThan(16);
    for (const part of [map(page), game(page), page.locator(".times")]) await expect(part).toBeInViewport({ ratio: 1 });
  });

  for (const [w, h] of [
    [1366, 650],
    [1366, 768],
    [1440, 900],
  ])
    test(`shows both buttons under the first paragraph on a ${w} by ${h} laptop`, async ({ page, isMobile }) => {
      test.skip(isMobile, "sets its own window size");
      await page.setViewportSize({ width: w!, height: h! });
      await page.goto("/");
      const lead = (await page.locator(".lead").boundingBox())!;
      const story = (await page.locator(".story").boundingBox())!;
      for (const link of [map(page), game(page)]) {
        const box = (await link.boundingBox())!;
        expect(box.y).toBeGreaterThanOrEqual(lead.y + lead.height);
        // The last 44 px of the text fade out.
        expect(box.y + box.height).toBeLessThanOrEqual(story.y + story.height - 44);
      }
    });
});

test.describe("the dot beside the game", () => {
  const dot = (page: Page) => menu(page, "Saan ito?").getByText("new photo");

  test("stands there until the visitor made a guess today", async ({ page }) => {
    await page.goto("/");
    await expect(dot(page)).toBeAttached();
    await menu(page, "Saan ito?").click();
    await page.locator(".guessmap svg").focus();
    await page.keyboard.press("ArrowRight");
    await expect(page.locator("button.go")).toBeEnabled();
    await page.locator("button.go").click();
    await expect(page.locator(".tries li")).toHaveCount(1);
    await menu(page, "Stories").click();
    await expect(page.locator(".story h1")).toBeVisible();
    await expect(dot(page)).toHaveCount(0);
  });

  test("comes back after a day", async ({ page }) => {
    const guesses = { [today() - 1]: [{ lon: 121, lat: 14 }] };
    await page.addInitScript((v) => localStorage.setItem("dati-saan-ito", v), JSON.stringify(guesses));
    await page.goto("/about");
    await expect(dot(page)).toBeAttached();
  });

  test("goes away when the visitor guesses in another tab", async ({ page, context }) => {
    await page.goto("/about");
    await expect(dot(page)).toBeAttached();
    const second = await context.newPage();
    await second.goto("/about");
    await second.evaluate(
      (v) => localStorage.setItem("dati-saan-ito", v),
      JSON.stringify({ [today()]: [{ lon: 121, lat: 14 }] }),
    );
    await expect(dot(page)).toHaveCount(0);
  });
});

test.describe("the credit", () => {
  for (const path of ["/manila", "/embed/manila", `/map/${open.id}`, `/embed/map/${open.id}`])
    test(`of ${path} has the words that Copernicus asks for, with the year of the picture`, async ({ page }) => {
      await page.goto(path);
      const year = (await page.locator(".tag.right b").innerText()).trim();
      await expect(page.locator(".credit")).toContainText(`Contains modified Copernicus Sentinel data ${year}.`);
    });

  test("does not name Copernicus when no picture on the screen is from it", async ({ page }) => {
    await page.goto("/manila?from=1984&to=1995");
    await expect(page.locator(".credit")).toHaveText("Pictures: USGS. Lined up by Dati, CC BY 4.0.");
  });
});

test.describe("the handout of a story", () => {
  test.skip(({ isMobile }) => isMobile, "the paper has one size");
  const print = async (page: Page, path: string) => {
    await page.setViewportSize({ width: 1047, height: 718 });
    await page.goto(path);
    await ready(page);
    await page.emulateMedia({ media: "print" });
  };

  test("asks the question without the answer", async ({ page }) => {
    await print(page, "/pinatubo");
    await expect(page.locator(".handout")).toHaveText("Mount Pinatubo, 1984 and 2025");
    const story = STORIES.find((s) => s.id === "pinatubo")!;
    for (const part of [".story h1", ".story .lead", ".story .from"]) await expect(page.locator(part)).toBeHidden();
    const text = await page.locator("main").innerText();
    for (const told of [story.title, story.lead, story.limits, ...story.sources.map((s) => s.name)])
      expect(text).not.toContain(told);
    expect(text).toContain("The pictures show 18.4 by 13.8 kilometres, with north up.");
    expect(text).toContain("A spot in the 1984 picture is typically 32 metres away from the same spot in a later picture.");
    expect(text).toContain("What changed? What may have caused it?");
    expect(text).toMatch(/This page: http\S+\/pinatubo\?from=1984&to=2025/);
    expect(text).toContain("Contains modified Copernicus Sentinel data 2025.");
  });

  test("fits the years that the teacher picked", async ({ page }) => {
    await print(page, "/pinatubo?from=1984&to=1992");
    await expect(page.locator(".handout")).toHaveText("Mount Pinatubo, 1984 and 1992");
    await expect(page.locator("main")).not.toContainText(/today|Copernicus/, { useInnerText: true });
    await expect(page.locator(".address")).toContainText("/pinatubo?from=1984&to=1992");
  });

  test("does not give the gap of a picture that is not on the page", async ({ page }) => {
    await print(page, "/taal");
    await expect(page.locator(".handout")).toHaveText("Taal Volcano, 1990 and 2026");
    expect(await page.locator("main").innerText()).not.toContain("typically");
  });

  test("shows none of its own lines on the screen", async ({ page }) => {
    await page.goto("/pinatubo");
    for (const part of [".handout", ".accuracy", ".address"]) {
      await expect(page.locator(part)).toBeAttached();
      await expect(page.locator(part)).toBeHidden();
    }
  });
});

test.describe("on another site", () => {
  for (const [w, h] of [
    [320, 240],
    [390, 300],
    [640, 480],
    [1200, 500],
  ] as const)
    test(`a map place and a story fit a frame of ${w} by ${h}, with their names`, async ({ page }) => {
      const bad = errors(page);
      await page.setViewportSize({ width: w, height: h });
      await page.emulateMedia({ reducedMotion: "reduce" });
      const manila = PLACES.find((p) => p.id === "manila")!;
      for (const [path, name, then, now] of [
        ["/embed/manila", "Manila Bay", manila.stops[0]!.date, manila.stops.at(-1)!.date],
        [`/embed/map/${open.id}`, `${open.name}, ${open.province}`, open.date, open.today.date],
      ] as const) {
        await page.goto(path);
        await ready(page);
        await expect(page.locator("h1")).toHaveText(name);
        await expect(page.locator("h1")).toBeInViewport({ ratio: 1 });
        const dates = page.getByText(`${longDate(then)} and ${longDate(now)}`);
        await (w < 600 ? expect(dates).toBeInViewport({ ratio: 1 }) : expect(dates).toBeHidden());
        await expect(page.locator(".credit")).toBeInViewport({ ratio: 1 });
        await expect(page.getByRole("link")).toBeInViewport({ ratio: 1 });
        expect(await page.evaluate(() => [document.documentElement.scrollWidth, document.documentElement.scrollHeight])).toEqual([w, h]);
        expect((await page.locator(".viewer").boundingBox())!.height, path).toBeGreaterThan(h * 0.6);
      }
      expect(bad).toEqual([]);
    });

  test("a map place gives the code to embed it, and the frame leads back to the place", async ({ page, context }) => {
    await context.grantPermissions(["clipboard-read", "clipboard-write"]);
    await page.goto(`/map/${open.id}`);
    await page.getByRole("button", { name: "Embed" }).click();
    const code = await page.evaluate(() => navigator.clipboard.readText());
    const [, src] = /^<iframe src="([^"]+)" title="[^"]+"[^>]*><\/iframe>$/.exec(code)!;
    expect(src).toMatch(new RegExp(`/embed/map/${open.id}$`));
    expect(code).toContain(open.name);
    await page.goto(src!);
    await expect(page.getByRole("link")).toHaveAttribute("href", `/map/${open.id}`);
    await expect(page.getByRole("link")).toHaveAttribute("target", "_blank");
    await expect(page.getByRole("navigation")).toHaveCount(0);
  });

  test("the frame of a map place works on the day when the map hides the place", async ({ page }) => {
    await page.goto(`/embed/map/${secret().id}`);
    await ready(page);
    await expect(page.locator("h1")).toHaveText(`${secret().name}, ${secret().province}`);
  });

  test("an unknown map place leads to the site in a new tab", async ({ page }) => {
    await page.goto("/embed/map/nowhere");
    await expect(page.locator("h1")).toHaveText("This page does not exist");
    await expect(page.getByRole("link")).toHaveAttribute("target", "_blank");
  });

  test("the build writes a page for each framed map place, and search engines leave it out", async ({ request }) => {
    const html = await (await request.get(`/embed/map/${open.id}`)).text();
    expect(html).toContain('<meta name="robots" content="noindex" />');
    expect(html).toContain(`<title>${open.name}, ${open.province}, then and now | Dati</title>`);
    expect(await (await request.get("/sitemap.xml")).text()).not.toContain("/embed");
  });
});

test.describe("from page to page without a mouse", () => {
  const focused = (page: Page) => page.evaluate(() => document.activeElement?.closest("h1, [data-arrive]")?.textContent ?? "");
  const live = (page: Page) => page.locator("body > div > [aria-live]");

  test("the focus goes to the title of the new page, and a screen reader hears it", async ({ page }) => {
    await page.goto("/about");
    await expect(live(page)).toBeEmpty();
    for (const [name, title] of [
      ["Stories", STORIES[0]!.title],
      ["Saan ito?", "Saan ito?"],
      ["About", "Most of the old photos"],
    ] as const) {
      await menu(page, name).focus();
      await page.keyboard.press("Enter");
      await expect.poll(() => focused(page), name).toContain(title);
      await expect(live(page)).toHaveText(await page.title());
      expect(await page.evaluate(() => scrollY)).toBe(0);
    }
    await page.goBack();
    await expect.poll(() => focused(page)).toContain("Saan ito?");
  });

  test("the focus follows the next place, and a new year leaves it alone", async ({ page }) => {
    await page.goto("/pinatubo");
    await ready(page);
    await page.locator(".onward a").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(page)).toBe(STORIES[1]!.title);
    await expect(live(page)).toHaveText("Manila Bay, then and now | Dati");
    await page.getByRole("radio", { name: "1995" }).click();
    await expect(page).toHaveURL(/to=1995/);
    await expect(page.getByRole("radio", { name: "1995" })).toBeFocused();
  });

  test("the focus waits for a page that still loads, and also reaches a failure", async ({ page }) => {
    let broken = true;
    await page.route("**/scenes/stories.json", (r) => (broken ? r.abort() : r.continue()));
    await page.goto("/about");
    await menu(page, "Stories").focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(page)).toBe("The photos did not load");
    broken = false;
    await page.getByRole("button", { name: "Try again" }).focus();
    await page.keyboard.press("Enter");
    await expect.poll(() => focused(page)).toBe(STORIES[0]!.title);
  });

  test("the first Tab shows a link that skips the menu", async ({ page, isMobile }) => {
    test.skip(isMobile, "needs a keyboard");
    await page.goto("/manila");
    await ready(page);
    const skip = page.getByRole("link", { name: "Skip to the content" });
    await expect(skip).not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(skip).toBeFocused();
    await expect(skip).toBeInViewport({ ratio: 1 });
    await page.keyboard.press("Enter");
    await expect(skip).not.toBeInViewport();
    await page.keyboard.press("Tab");
    await expect(page.locator(".viewer")).toBeFocused();
    await expect(page).toHaveURL(/\/manila$/);
  });
});

test("wider text does not make a phone page scroll sideways", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  for (const path of ["/", "/manila", "/stories", "/map", "/saan-ito", "/about", "/nowhere"]) {
    await page.goto(path);
    await expect(page.locator("h1")).toBeVisible();
    // The sizes that WCAG 1.4.12 names.
    await page.addStyleTag({
      content: "* { line-height: 1.5 !important; letter-spacing: 0.12em !important; word-spacing: 0.16em !important }",
    });
    expect(await wide(page), path).toBeLessThanOrEqual(0);
    for (const link of await page.locator(".top a").all()) await expect(link, path).toBeInViewport({ ratio: 1 });
  }
});

test("the menu stays on one line in ordinary text", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  for (const width of [320, 360, 390, 600]) {
    await page.setViewportSize({ width, height: 640 });
    await page.goto("/about");
    expect((await page.locator(".top").boundingBox())!.height, `${width} px`).toBeLessThanOrEqual(60);
    expect(await wide(page), `${width} px`).toBeLessThanOrEqual(0);
  }
});

test("About does not repeat the number of game photos, and its map text agrees with the README", async ({ page }) => {
  await page.goto("/about");
  const text = await page.locator("main").innerText();
  expect(text).not.toMatch(/\b60 (of these|photos|days)/);
  const readme = readFileSync("../README.md", "utf8");
  for (const fact of ["100 metres or less", "In steep mountains, parts of a photo can be farther off."]) {
    expect(readme).toContain(fact);
    expect(text).toContain(fact);
  }
});

for (const path of [`/embed/map/${open.id}`, "/manila", "/nowhere"])
  test(`${path} has no accessibility fault that axe can find`, async ({ page }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.goto(path);
    await expect(page.locator("h1").first()).toBeVisible();
    const found = await new AxeBuilder({ page }).analyze();
    expect(found.violations.map((v) => `${v.id}: ${v.nodes[0]?.html}`)).toEqual([]);
  });
