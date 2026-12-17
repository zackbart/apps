import { defineConfig, devices } from "@playwright/test";

const external = process.env.BASE_URL;
const local = "http://127.0.0.1:8797";

export default defineConfig({
  testDir: ".",
  timeout: 30_000,
  expect: { timeout: 8_000 },
  fullyParallel: false,
  workers: 1,
  reporter: "line",
  use: {
    baseURL: external || local,
    serviceWorkers: "allow",
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        launchOptions: { executablePath: process.env.CHROME_PATH },
      },
    },
    {
      name: "webkit-audio-prefetch",
      testMatch: ["**/audio-prefetch.spec.ts", "**/offline-audio.spec.ts"],
      use: { ...devices["Desktop Safari"] },
    },
  ],
  webServer: external ? undefined : {
    cwd: "../..",
    command: "npm run dev -- --port 8797",
    url: `${local}/health`,
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
