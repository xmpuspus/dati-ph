import { defineConfig, devices } from "@playwright/test";

const PORT = Number(process.env.DATI_E2E_PORT ?? 5194);
/** The few tests that run in WebKit, the engine of Safari. */
const SAFARI = /safari\.spec\.ts/;
const chromium = { launchOptions: { executablePath: process.env.CHROME || undefined } };
const webkit = { launchOptions: { executablePath: process.env.WEBKIT || undefined } };

export default defineConfig({
  testDir: "./e2e",
  timeout: 30_000,
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: `http://localhost:${PORT}` },
  projects: [
    {
      name: "desktop",
      testIgnore: SAFARI,
      use: { ...devices["Desktop Chrome"], ...chromium, viewport: { width: 1440, height: 900 } },
    },
    {
      name: "phone",
      testIgnore: SAFARI,
      use: { ...devices["Pixel 7"], ...chromium, viewport: { width: 390, height: 844 } },
    },
    { name: "safari", testMatch: SAFARI, use: { ...devices["iPhone 15"], ...webkit } },
  ],
  webServer: {
    // A production build in its own folder, so a test run never changes app/dist.
    command: `pnpm exec vite build --outDir dist-e2e --emptyOutDir && pnpm exec vite preview --outDir dist-e2e --port ${PORT} --strictPort`,
    // Shared links need full addresses, so the test build gets a made-up public home.
    env: { SITE_URL: "https://dati.example" },
    url: `http://localhost:${PORT}`,
    reuseExistingServer: !process.env.CI,
    timeout: 60_000,
  },
});
