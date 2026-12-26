import { defineConfig } from "@playwright/test";

// Runs against a server that is already up: BASE=https://your.shop.domain pnpm e2e
export default defineConfig({
  testDir: "tests/e2e",
  timeout: 90_000,
  expect: { timeout: 15_000 },
  fullyParallel: true,
  reporter: [["list"]],
  use: { baseURL: process.env.BASE ?? "http://localhost:5173", locale: "en-US", timezoneId: "America/New_York", launchOptions: process.env.CHROME ? { executablePath: process.env.CHROME } : {} },
});
