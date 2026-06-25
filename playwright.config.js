import { defineConfig } from "@playwright/test";

// Mobile-sized e2e + screenshot tests. The screenshots written to docs/screenshots/
// are committed and embedded in the README, so the viewport here is the phone size
// those images are taken at. Runs against the zero-dependency test server, which
// serves the real site with small deterministic data fixtures.
export default defineConfig({
  testDir: "./test/e2e",
  testMatch: "**/*.spec.js",
  fullyParallel: false,
  workers: 1,
  retries: 0,
  reporter: process.env.CI ? "line" : "list",
  use: {
    baseURL: "http://localhost:5173",
    viewport: { width: 390, height: 844 }, // iPhone-ish portrait
    deviceScaleFactor: 2,
    isMobile: true,
    hasTouch: true,
  },
  webServer: {
    command: "node test/e2e/server.js",
    port: 5173,
    reuseExistingServer: !process.env.CI,
    stdout: "ignore",
  },
});
