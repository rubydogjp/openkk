import { defineConfig, devices } from "@playwright/test";

import { SAVE_PICKER_DISABLED_LAUNCH_OPTIONS } from "./browser-launch";

const ORIGINAL_URL = "http://localhost:4308";

export default defineConfig({
  outputDir: "./test-results",
  timeout: 60_000,
  reporter: [["list"]],
  use: {
    screenshot: "only-on-failure",
    launchOptions: SAVE_PICKER_DISABLED_LAUNCH_OPTIONS,
  },
  projects: [
    {
      name: "original",
      testDir: "./tests-export",
      use: { baseURL: ORIGINAL_URL },
    },
    {
      name: "demo",
      testDir: "./tests-demo",
      use: { baseURL: "http://localhost:4309" },
    },
    ...(["webkit", "firefox"] as const).map((browser) => ({
      name: `original-${browser}`,
      testDir: "./tests-other-browsers",
      use: {
        ...devices[browser === "webkit" ? "Desktop Safari" : "Desktop Firefox"],
        baseURL: ORIGINAL_URL,
        launchOptions: {},
      },
    })),
  ],
  webServer: [
    { bundle: "bundle-original", crossOriginIsolated: "1" },
    { bundle: "bundle-demo", crossOriginIsolated: "0" },
  ].map(({ bundle, crossOriginIsolated }, index) => ({
    command: "node e2e/serve-export.mjs",
    cwd: process.cwd(),
    env: {
      PORT: String(4308 + index),
      CROSS_ORIGIN_ISOLATED: crossOriginIsolated,
      EXPORT_DIR: `packages/${bundle}/out`,
    },
    port: 4308 + index,
    reuseExistingServer: false,
    timeout: 30_000,
  })),
});
