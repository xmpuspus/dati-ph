// Draws the "how it works" figure in the README from the files that pipeline/figure.py exports.
// Usage: node scripts/how-figure.mjs ../tmp/figure taal ../docs/img/how-it-lines-up.jpg
import { chromium } from "@playwright/test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

const [from, id, out] = process.argv.slice(2);
const at = (path) => new URL(path, import.meta.url).pathname;
const data = (path, type) => `data:${type};base64,${readFileSync(path).toString("base64")}`;
const font = (pkg, file) => data(at(`../node_modules/@fontsource/${pkg}/files/${file}`), "font/woff2");
const facts = JSON.parse(readFileSync(resolve(from, "facts.json"), "utf8"));
const place = JSON.parse(readFileSync(at("../public/scenes/index.json"), "utf8")).find((p) => p.id === id);
const [first, last] = [place.stops[0], place.stops.at(-1)];
const scene = (stop) => data(at(`../public/scenes/${id}/${stop.file}`), "image/webp");
const long = (iso) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" });

const W = 1200;
const strip = Math.round((W * facts.strip[1]) / facts.strip[0]);
const [side, gap] = [560, 80];
const size = (name) => {
  const jpg = readFileSync(resolve(from, name));
  for (let i = 2; i < jpg.length; i += 2 + jpg.readUInt16BE(i + 2)) {
    if (jpg[i + 1] >= 0xc0 && jpg[i + 1] <= 0xc2) return jpg.readUInt16BE(i + 5) / jpg.readUInt16BE(i + 7);
  }
};
const [filmH, mapH] = [side * size("film.jpg"), side * size("landsat.jpg")];
const pairH = Math.max(filmH, mapH);
const ring = facts.ring.map(([x, y]) => `${(x * W).toFixed(1)},${(y * strip).toFixed(1)}`).join(" ");
const label = facts.ring.reduce((a, b) => (b[0] > a[0] ? b : a));
const lines = facts.matches
  .map(([a, b, c, d]) => {
    const [x1, y1, x2, y2] = [a * side, b * filmH + (pairH - filmH) / 2, side + gap + c * side, d * mapH + (pairH - mapH) / 2];
    return `<line x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}"/><circle cx="${x1}" cy="${y1}" r="5"/><circle cx="${x2}" cy="${y2}" r="5"/>`;
  })
  .join("");

const html = `<!doctype html><meta charset="utf-8"><style>
@font-face { font-family: B612; src: url(${font("b612", "b612-latin-400-normal.woff2")}); }
@font-face { font-family: B612; font-weight: 700; src: url(${font("b612", "b612-latin-700-normal.woff2")}); }
@font-face { font-family: Hand; src: url(${font("covered-by-your-grace", "covered-by-your-grace-latin-400-normal.woff2")}); }
* { box-sizing: border-box; margin: 0; }
body { width: ${W + 80}px; padding: 36px 40px 40px; background: #0e0f0c; color: #ece8db; font: 24px/1.4 B612; }
p { margin: 44px 0 16px; }
p:first-child { margin-top: 0; }
b { color: #f5cf3d; margin-right: 6px; }
.box { position: relative; width: ${W}px; }
.box img { position: absolute; display: block; }
svg { position: absolute; inset: 0; overflow: visible; }
polygon { fill: none; stroke: #f5cf3d; stroke-width: 4; stroke-linejoin: round; }
line { stroke: #f5cf3d; stroke-width: 1.6; opacity: 0.85; }
circle { fill: #0e0f0c; stroke: #f5cf3d; stroke-width: 2.4; }
.hand { position: absolute; font: 40px/1 Hand; color: #f5cf3d; background: #0e0f0cd9; padding: 4px 12px 2px; white-space: nowrap; }
.cut { position: absolute; top: 0; bottom: 0; left: 50%; width: 4px; margin-left: -2px; background: #f5cf3d; }
</style><body>
<p><b>1</b> The satellite took one long photo. The yellow line marks the part that shows ${facts.place}.</p>
<div class="box" style="height:${strip}px"><img src="${data(resolve(from, "strip.jpg"), "image/jpeg")}" width="${W}" height="${strip}">
<svg><polygon points="${ring}"/></svg>
<span class="hand" style="left:${label[0] * W + 14}px;top:${strip / 2 - 22}px">${long(first.date)}</span></div>
<p><b>2</b> A program finds features that the old photo shares with a ${facts.reference} satellite picture. It found ${facts.features} here. The figure draws ${facts.matches.length}.</p>
<div class="box" style="height:${pairH}px">
<img src="${data(resolve(from, "film.jpg"), "image/jpeg")}" width="${side}" height="${filmH}" style="left:0;top:${(pairH - filmH) / 2}px">
<img src="${data(resolve(from, "landsat.jpg"), "image/jpeg")}" width="${side}" height="${mapH}" style="right:0;top:${(pairH - mapH) / 2}px">
<svg>${lines}</svg></div>
<p><b>3</b> The program bends the photo until those features meet. The shore now continues across the line.</p>
<div class="box" style="height:560px;overflow:hidden">
<img src="${scene(last)}" width="${W}" style="top:-300px">
<img src="${scene(first)}" width="${W}" style="top:-300px;clip-path:inset(0 50% 0 0)">
<i class="cut"></i><span class="hand" style="right:calc(50% + 14px);bottom:14px">${long(first.date)}</span>
<span class="hand" style="left:calc(50% + 14px);bottom:14px">${long(last.date)}</span></div>
</body>`;

const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const page = await browser.newPage({ viewport: { width: W + 80, height: 800 }, deviceScaleFactor: 1.5 });
await page.setContent(html);
await page.evaluate(() => document.fonts.ready);
await page.screenshot({ path: resolve(out), type: "jpeg", quality: 84, fullPage: true });
await browser.close();
