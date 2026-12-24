/// <reference types="vitest/config" />
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import type { Entry } from "./src/lib/atlas";
import {
  addAddress,
  allCards,
  embedCards,
  HOME,
  missingPage,
  noIndex,
  robots,
  siteAddress,
  siteMap,
  writeText,
} from "./src/lib/pages";
import type { Place, Story } from "./src/types";

// Link previews need full addresses. Vercel gives the live host at build time, and SITE_URL can replace it.
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
let site: string | undefined;

const read = <T>(file: string) => JSON.parse(readFileSync(new URL(`public/${file}`, import.meta.url), "utf8")) as T;

/** Chat apps and search engines do not run the site, so each page gets its own HTML file with its own tags. */
const pages: Plugin = {
  name: "pages",
  apply: "build",
  buildStart() {
    site = siteAddress(process.env.SITE_URL || (host && `https://${host}`));
  },
  writeBundle({ dir }) {
    const save = (file: string, text: string) => writeFileSync(`${dir}/${file}`, text);
    const shell = readFileSync(`${dir}/index.html`, "utf8");
    const places = read<Place[]>("scenes/index.json");
    const stories = read<Story[]>("scenes/stories.json");
    const entries = read<Entry[]>("atlas/index.json");
    const cards = allCards(places, stories, entries);
    for (const folder of ["map", "embed/map"]) mkdirSync(`${dir}/${folder}`, { recursive: true });
    save("index.html", addAddress(shell, HOME, site));
    for (const card of cards) save(`${card.path.slice(1)}.html`, addAddress(writeText(shell, card), card, site));
    for (const card of embedCards(places, stories, entries))
      save(`${card.path.slice(1)}.html`, noIndex(writeText(shell, card)));
    save("404.html", missingPage(shell));
    save("robots.txt", robots(site));
    if (site) save("sitemap.xml", siteMap([HOME.path, ...cards.map((c) => c.path)], site));
  },
};

export default defineConfig({
  plugins: [react(), pages],
  // The first page names this number without a download of the whole list. The map hides one place each day.
  define: { MAP_PLACES: read<Entry[]>("atlas/index.json").length - 1 },
  // Unit tests live under src. Playwright owns e2e/. The searches of all 149 cities take long on a busy machine.
  test: { include: ["src/**/*.test.ts"], testTimeout: 20_000 },
});
