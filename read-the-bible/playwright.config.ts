import { defineConfig, devices } from "@playwright/test";

const external = process.env.BASE_URL;
const local = "http://127.0.0.1:8797";

export default defineConfig({
  testDir: "tests/pwa",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "line",
  use: {
    baseURL: external || local,
    ...devices["Desktop Chrome"],
    channel: "chrome",
    serviceWorkers: "allow",
  },
  webServer: external ? undefined : {
    command: "npm run dev -- --port 8797",
    url: `${local}/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
