// Records the demo clips in docs/demo/ from the production build.
// Each frame is a screenshot of the real page. A dot shows the pointer, and a caption names the step.
// Every step checks the page, so a click that misses stops the recording.
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium, expect } from "@playwright/test";
import { drawMap, spotToBox } from "../src/lib/map.ts";

const PORT = 4176;
const CAPTION = 44;
const app = fileURLToPath(new URL("..", import.meta.url));
const demo = fileURLToPath(new URL("../../docs/demo/", import.meta.url));
mkdirSync(demo, { recursive: true });

const server = spawn("pnpm", ["exec", "vite", "preview", "--port", String(PORT), "--strictPort"], {
  cwd: app,
  stdio: "ignore",
  detached: true,
});
const stopServer = () => process.kill(-server.pid);
const base = `http://localhost:${PORT}`;
for (let i = 0; i < 60; i++) {
  const up = await fetch(base).then(
    (r) => r.ok,
    () => false,
  );
  if (up) break;
  await new Promise((r) => setTimeout(r, 250));
}

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined }).catch((e) => {
  stopServer();
  throw e;
});

async function record(name, path, viewport, script, { speed, width, colors, fps }) {
  const page = await browser.newPage({ viewport, deviceScaleFactor: 1 });
  await page.goto(`${base}${path}`);
  await expect(page.locator(".developing")).toHaveCount(0);

  const dress = () =>
    page.evaluate((height) => {
      if (document.getElementById("demo-dot")) return;
      const dot = Object.assign(document.createElement("div"), { id: "demo-dot" });
      Object.assign(dot.style, {
        position: "fixed",
        zIndex: 99,
        width: "24px",
        height: "24px",
        margin: "-12px",
        borderRadius: "50%",
        background: "#ffffff55",
        border: "2.5px solid #fff",
        boxShadow: "0 0 0 1.5px #0e0f0c",
        pointerEvents: "none",
        left: "-40px",
        top: "-40px",
      });
      const caption = Object.assign(document.createElement("div"), { id: "demo-caption" });
      Object.assign(caption.style, {
        position: "fixed",
        zIndex: 98,
        left: "0",
        right: "0",
        bottom: "0",
        height: `${height}px`,
        display: "grid",
        placeItems: "center",
        padding: "0 12px",
        background: "#ece8db",
        color: "#0e0f0c",
        font: "700 17px B612",
        textAlign: "center",
        pointerEvents: "none",
      });
      // The caption has its own strip under the page, so it does not cover any of it.
      const room = document.createElement("style");
      room.textContent = `@media (min-width: 861px) { .place, .game, .atlas { height: calc(100dvh - 60px - ${height}px) !important; } }
        @media (max-width: 860px) { .place > .viewer { height: 440px !important; } }`;
      document.head.append(room);
      document.body.append(dot, caption);
      addEventListener(
        "pointermove",
        (e) => Object.assign(dot.style, { left: `${e.clientX}px`, top: `${e.clientY}px` }),
        true,
      );
    }, CAPTION);
  await dress();

  const folder = mkdtempSync(join(tmpdir(), "dati-demo-"));
  const frames = [];
  let running = true;
  const camera = (async () => {
    while (running) {
      const file = join(folder, `${String(frames.length).padStart(5, "0")}.jpg`);
      const at = performance.now();
      await page.screenshot({ path: file, type: "jpeg", quality: 90 });
      frames.push({ file, at });
    }
  })();

  const say = (text) => page.evaluate((t) => (document.getElementById("demo-caption").textContent = t), text);
  const wait = (ms) => page.waitForTimeout(ms);
  const press = async (locator, position) => {
    const b = await locator.boundingBox();
    const at = position ?? { x: b.width / 2, y: b.height / 2 };
    if (b.y + at.y < 0 || b.y + at.y > viewport.height - CAPTION) throw new Error(`${name}: ${locator} is hidden`);
    await page.mouse.move(b.x + at.x, b.y + at.y, { steps: 12 });
    await wait(150);
    await page.mouse.down();
    await page.mouse.up();
  };
  /** Drags the line to each share of the width in turn, and checks that it arrives. */
  const drag = async (...stops) => {
    const line = page.getByRole("slider");
    const box = await page.locator(".viewer").boundingBox();
    const from = Number(await line.getAttribute("aria-valuenow")) / 100;
    const y = box.y + box.height / 2;
    await page.mouse.move(box.x + box.width * from, y, { steps: 10 });
    await page.mouse.down();
    for (const s of stops) {
      await page.mouse.move(box.x + box.width * s, y, { steps: 34 });
      await expect(line).toHaveAttribute("aria-valuenow", String(Math.round(s * 100)));
      await wait(500);
    }
    await page.mouse.up();
  };

  try {
    await script({ page, say, wait, press, drag });
  } finally {
    running = false;
    await camera;
    await page.close();
  }

  const list = frames
    .map((f, i) => `file '${f.file}'\nduration ${(((frames[i + 1]?.at ?? f.at + 400) - f.at) / 1000).toFixed(4)}`)
    .join("\n");
  writeFileSync(join(folder, "list.txt"), list);
  const input = ["-loglevel", "error", "-y", "-f", "concat", "-safe", "0", "-i", join(folder, "list.txt")];
  const mp4 = ["-vf", "fps=30,format=yuv420p", "-c:v", "libx264", "-crf", "23", "-movflags", "+faststart"];
  execFileSync("ffmpeg", [...input, ...mp4, join(demo, `${name}.mp4`)]);
  const look = `setpts=PTS/${speed},fps=${fps},scale=${width}:-1:flags=lanczos`;
  const palette = `palettegen=max_colors=${colors}:stats_mode=diff[p];[b][p]paletteuse=dither=bayer:bayer_scale=5:diff_mode=rectangle`;
  execFileSync("ffmpeg", [...input, "-vf", `${look},split[a][b];[a]${palette}`, join(demo, `${name}.gif`)]);
  rmSync(folder, { recursive: true });
  const seconds = (frames.at(-1).at - frames[0].at) / 1000;
  const size = (file) => `${(statSync(join(demo, file)).size / 1e6).toFixed(1)} MB`;
  console.log(`${name}: ${frames.length} frames in ${seconds.toFixed(1)} s, GIF ${size(`${name}.gif`)}, MP4 ${size(`${name}.mp4`)}`);
}

const heading = (page) => page.getByRole("heading", { level: 1 });

/** Waits until the opening move has ended. Each place stops the line somewhere else. */
async function atRest(page) {
  let last = "";
  await expect
    .poll(
      async () => {
        const now = await page.getByRole("slider").getAttribute("aria-valuenow");
        const same = now === last && Number(now) < 90;
        last = now;
        return same;
      },
      { timeout: 9000, intervals: [250] },
    )
    .toBe(true);
}

async function openPlace(page, press, name, title) {
  await press(page.getByRole("link", { name }));
  await expect(heading(page)).toContainText(title);
  await expect(page.locator(".developing")).toHaveCount(0);
  await atRest(page);
}

async function solve({ page, say, wait, press }) {
  const scenes = await page.evaluate(() => fetch("/game/scenes.json").then((r) => r.json()));
  const src = await page.locator(".film img").getAttribute("src");
  const scene = scenes.find((s) => src.includes(s.id));
  const map = page.locator(".guessmap svg");
  await expect(map).toBeVisible();
  const guess = async (lon, lat) => {
    const shapes = await page.evaluate(() => fetch("/game/provinces.json").then((r) => r.json()));
    await press(map, spotToBox({ lon, lat }, drawMap(shapes).project, await map.boundingBox()));
    await wait(500);
    await press(page.getByRole("button", { name: /Guess here/ }));
  };
  await say("Tap the map to guess where the photo was taken");
  await guess(scene.lon + (scene.lon > 122 ? -1.6 : 1.6), scene.lat + (scene.lat > 12 ? -1.8 : 1.8));
  await expect(page.locator(".tries li")).toHaveCount(1);
  await say("Each miss tells you how far, and which way to go");
  await wait(1900);
  await guess(scene.lon, scene.lat);
  await expect(page.locator(".result")).toBeVisible();
  await say("Then the photo slides open to today");
  await wait(4200);
}

async function slide({ page, say, wait, press, drag }) {
  await say("Mount Pinatubo in 1984. Drag the line to see today");
  await atRest(page);
  await wait(900);
  await drag(0.82, 0.22);
  await say("Pick 1992 to see the ash, seven months after the eruption");
  await press(page.getByRole("radio", { name: "1992" }));
  await expect(page.locator(".tag.right b")).toHaveText("1992");
  await wait(900);
  await drag(0.7, 0.18);
  await say("Now scroll the row of places to Cebu");
  // Cebu is near the end of the row, so a visitor scrolls to it.
  const strip = page.getByRole("navigation", { name: "Places" });
  const box = await strip.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 10 });
  await page.mouse.wheel(10_000, 0);
  await wait(500);
  await openPlace(page, press, "Cebu and Mactan", "Cebu City");
  await say("Cebu City spread along its coast after 1973. The old picture is from Landsat");
  // The line rests where the old city and its label still show.
  await drag(0.85, 0.12, 0.62);
  await wait(1500);
}

const DOT = "Baguio";
const TOWN = "Davao City";

async function find({ page, say, wait, press, drag }) {
  const title = page.locator(".caption h2");
  const settle = async (town) => {
    await expect(title).toContainText(town);
    await expect(page.locator(".developing")).toHaveCount(0);
    await atRest(page);
  };
  await say("Each dot is a place with an old photo and a new one. Tap one");
  await atRest(page);
  await wait(1000);
  // The page hides today's answer, so its own list says which dots it draws.
  const links = await page.locator(".list a").evaluateAll((all) => all.map((a) => a.getAttribute("href")));
  const entries = await page.evaluate(() => fetch("/atlas/index.json").then((r) => r.json()));
  const drawn = entries.filter((e) => links.includes(`/map/${e.id}`));
  const dot = drawn.findIndex((e) => e.name === DOT);
  if (dot < 0) throw new Error(`find: the map has no dot for ${DOT}`);
  await press(page.locator(".dot:not(.here)").nth(dot));
  await settle(DOT);
  await say("Drag the line to compare the two pictures");
  await drag(0.85, 0.15);
  await wait(500);
  await say("Or type the name of a town");
  await press(page.getByRole("searchbox"));
  await page.keyboard.type(TOWN, { delay: 160 });
  await wait(600);
  // The story of Davao City comes first in the results. The second result is the place on the map.
  await press(page.locator('.list a[href="/map/davao-davao-del-sur"]'));
  await settle("Davao");
  await say("Davao City in 1982 and today");
  await drag(0.85, 0.45);
  await wait(1200);
}

async function guess({ page, say, wait, press }) {
  await say("Saan ito? Where is this? A new photo to guess every day");
  await wait(2200);
  await solve({ page, say, wait, press });
}

async function phone({ page, say, wait, press, drag }) {
  await say("Drag the line");
  await atRest(page);
  await wait(900);
  await drag(0.85, 0.2);
  await say("Pick another year");
  await press(page.getByRole("radio", { name: "1992" }));
  await wait(700);
  await drag(0.75, 0.3);
  await wait(500);
}

const desk = { width: 1280, height: 800 + CAPTION };
const wide = { speed: 1.4, width: 800, colors: 128, fps: 8 };
const clips = {
  slide: ["/pinatubo", desk, slide, wide],
  find: ["/map", desk, find, wide],
  guess: ["/saan-ito", desk, guess, wide],
  phone: ["/pinatubo", { width: 390, height: 888 + CAPTION }, phone, { speed: 1.3, width: 340, colors: 128, fps: 9 }],
};
const only = process.argv[2];
try {
  for (const [name, clip] of Object.entries(clips)) if (!only || only === name) await record(name, ...clip);
} finally {
  await browser.close();
  stopServer();
}
