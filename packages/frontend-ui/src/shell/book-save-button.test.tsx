import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";

import type { OpenkkConfig, ReadableState } from "@rubydogjp/openkk-driver";

import { OpenkkConfigAndTodayProvider } from "../bindings/shared/openkk-config-context.js";
import { palette } from "../shared/design-tokens.js";
import {
  backupFailedFor,
  ShellBookSave,
  ShellBookSaveCompact,
} from "./book-save-button.js";
import { SHELL_PALETTE } from "./shell-palette.js";

const TODAY = new Date(2026, 5, 1);

function bookSave(state: { saving: boolean; failed: boolean }) {
  return {
    bookFile: {
      fileName: "2026年分.openkk",
      hasUnsavedChanges: true,
      lastSavedAt: null,
      lastSavedByDownload: false,
      reminderDue: false,
      save: async () => "saved" as const,
    },
    saving: state.saving,
    failed: state.failed,
    save: () => {},
  };
}

const fixedToday: ReadableState<Date> = {
  getState: () => TODAY,
  subscribe: () => () => {},
};

function render(element: React.ReactElement): string {
  return renderToStaticMarkup(
    <OpenkkConfigAndTodayProvider
      config={{} as OpenkkConfig}
      today={fixedToday}
    >
      {element}
    </OpenkkConfigAndTodayProvider>,
  );
}

const statusOf = (html: string) =>
  /<div role="status"[^>]*>(.*?)<\/div>/.exec(html)?.[1] ?? null;

const statusColorOf = (html: string) =>
  /<div role="status" style="[^"]*color:([^;"]*)/.exec(html)?.[1] ?? null;

describe("ShellBookSave", () => {
  it("shows a backup button that cannot be pressed, with the status room kept empty, when the period has no book file", () => {
    const html = render(<ShellBookSave bookSave={null} />);

    expect(html).toMatch(
      /<button[^>]*disabled=""[^>]*aria-label="バックアップ"/,
    );
    expect(statusOf(html)).toBe("");
  });

  it("says the backup failed in the danger colour instead of the last backup", () => {
    const html = render(
      <ShellBookSave bookSave={bookSave({ saving: false, failed: true })} />,
    );

    expect(statusOf(html)).toBe("バックアップできませんでした");
    expect(statusColorOf(html)).toBe(palette.danger);
    expect(html).not.toMatch(/<button[^>]*disabled=""/);
    expect(
      statusColorOf(
        render(
          <ShellBookSave
            bookSave={bookSave({ saving: false, failed: false })}
          />,
        ),
      ),
    ).toBe(SHELL_PALETTE.subtitleColor);
  });

  it("cannot be pressed again while it is saving", () => {
    for (const html of [
      render(
        <ShellBookSave bookSave={bookSave({ saving: true, failed: false })} />,
      ),
      render(
        <ShellBookSaveCompact
          bookSave={bookSave({ saving: true, failed: false })}
        />,
      ),
    ]) {
      expect(html).toMatch(/<button[^>]*disabled=""/);
    }
  });
});

describe("backupFailedFor", () => {
  it("shows a failed backup only in the period it failed in, until a backup of that period succeeds somewhere else", () => {
    const failure = { fiscalPeriodId: "fp-1", lastSavedAt: 100 };

    expect(backupFailedFor(failure, failure)).toBe(true);
    expect(
      backupFailedFor(failure, { fiscalPeriodId: "fp-2", lastSavedAt: 100 }),
    ).toBe(false);
    expect(
      backupFailedFor(failure, { fiscalPeriodId: "fp-1", lastSavedAt: 200 }),
    ).toBe(false);
    expect(
      backupFailedFor(null, { fiscalPeriodId: "fp-1", lastSavedAt: 100 }),
    ).toBe(false);
  });
});
