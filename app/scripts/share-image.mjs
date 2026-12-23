// Takes the picture that links to the site show. It is a real view of the page without its panels.
// Usage: node scripts/share-image.mjs http://localhost:4184
import { chromium } from "@playwright/test";

const base = process.argv[2] ?? "http://localhost:4184";
const browser = await chromium.launch({ executablePath: process.env.CHROME || undefined });
const page = await browser.newPage({ viewport: { width: 1200, height: 630 }, reducedMotion: "reduce" });
await page.goto(`${base}/pinatubo`);
await page.waitForFunction(() => !document.querySelector(".developing"));
await page.getByRole("slider").focus();
await page.keyboard.press("Home");
for (let i = 0; i < 4; i++) await page.keyboard.press("Shift+ArrowRight");
await page.keyboard.press("ArrowRight");
await page.evaluate(() => document.activeElement.blur());
await page.addStyleTag({
  content: `
    .top, .dock, .story, .tools, .fill, .zoom, .edge, .written { display: none !important; }
    .place { display: block !important; height: 630px !important; min-height: 0 !important; }
    .tag { top: auto !important; bottom: 28px; }
    .tag b { font-size: 46px !important; }
    .share { position: fixed; z-index: 30; left: 0; top: 0; padding: 14px 30px 12px; background: #0e0f0c; }
    .share strong { display: block; font: 400 92px/1 "Covered By Your Grace"; color: #f5cf3d; }
    .share span { display: block; font: 400 24px/1.3 "B612"; color: #ece8db; }
  `,
});
await page.evaluate(() => {
  const box = document.createElement("div");
  box.className = "share";
  const name = document.createElement("strong");
  name.textContent = "Dati";
  const line = document.createElement("span");
  line.textContent = "The Philippines, before";
  box.append(name, line);
  document.body.append(box);
});
await page.evaluate(() => document.fonts.ready);
await page.waitForTimeout(300);
await page.screenshot({ path: new URL("../public/og.jpg", import.meta.url).pathname, type: "jpeg", quality: 84 });
await browser.close();
