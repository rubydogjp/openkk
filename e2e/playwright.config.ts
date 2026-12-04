import { defineConfig, devices } from "@playwright/test";

import { SAVE_PICKER_DISABLED_LAUNCH_OPTIONS } from "./browser-launch";

const OPENKK_DEV_PORT = 4306;

export default defineConfig({
  testDir: "./tests",
  outputDir: "./test-results",
  fullyParallel: false,
  workers: 1,
  timeout: 180_000,
  retries: 0,
  reporter: [["list"]],
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${OPENKK_DEV_PORT}`,
    screenshot: "on",
    trace: "retain-on-failure",
    launchOptions: SAVE_PICKER_DISABLED_LAUNCH_OPTIONS,
  },
  webServer: {
    command: "npm --workspace @rubydogjp/openkk-bundle-sim run dev:e2e",
    port: OPENKK_DEV_PORT,
    reuseExistingServer: false,
    timeout: 180_000,
  },
});
