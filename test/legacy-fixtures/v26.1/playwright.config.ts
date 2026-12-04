import { defineConfig, devices } from "@playwright/test";
import { SAVE_PICKER_DISABLED_LAUNCH_OPTIONS } from "../../../e2e/browser-launch";

const PORT = 4371;

export default defineConfig({
  testDir: ".",
  timeout: 240_000,
  reporter: [["list"]],
  outputDir: "./test-results",
  use: {
    ...devices["Desktop Chrome"],
    baseURL: `http://localhost:${PORT}`,
    serviceWorkers: "block",
    launchOptions: SAVE_PICKER_DISABLED_LAUNCH_OPTIONS,
    timezoneId: "Asia/Tokyo",
    locale: "ja-JP",
    acceptDownloads: true,
  },
  webServer: {
    command: "node e2e/serve-export.mjs",
    cwd: "../../..",
    env: {
      PORT: String(PORT),
      CROSS_ORIGIN_ISOLATED: "1",
      EXPORT_DIR: `${process.env.FIXTURE_RELEASE_DIR}/packages/openkk/out`,
    },
    port: PORT,
    reuseExistingServer: false,
    timeout: 30_000,
  },
});
