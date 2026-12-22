/// <reference types="vitest/config" />
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";

// Link previews need a full image address. Vercel gives the live host at build time, and SITE_URL can replace it.
const host = process.env.VERCEL_PROJECT_PRODUCTION_URL;
const site = process.env.SITE_URL ?? (host && `https://${host}`);
const image = site ? new URL("og.jpg", site).href : "/og.jpg";

const shareImage: Plugin = {
  name: "share-image",
  transformIndexHtml: (html) => html.replace('content="og.jpg"', `content="${image}"`),
};

export default defineConfig({
  plugins: [react(), shareImage],
  // Unit tests live under src. Playwright owns e2e/.
  test: { include: ["src/**/*.test.ts"] },
});
