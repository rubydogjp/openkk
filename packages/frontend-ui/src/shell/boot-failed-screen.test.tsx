import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import { BootFailedScreen } from "./boot-screens.js";

describe("BootFailedScreen", () => {
  it.each([
    [
      "storage_blocked_in_this_window",
      "このウィンドウでは帳簿を保存できません。プライベートでない、ふつうのウィンドウで開いてください。",
    ],
    [
      "insecure_address",
      "このアドレスでは帳簿を保存できません。https のアドレスで開いてください。",
    ],
    [null, "データを準備できませんでした。画面を再読み込みしてください。"],
  ] as const)(
    "tells in one line why it could not start: %s",
    (failure, message) => {
      expect(
        renderToStaticMarkup(
          <BootFailedScreen failure={failure} findBootRescues={null} />,
        ),
      ).toContain(message);
    },
  );
});
