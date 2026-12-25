import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { browserFiles } from "./files.js";

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("browserFiles.save", () => {
  it("removes temporary resources after a successful click, keeping the data until the browser has had time to read it", () => {
    const remove = vi.fn();
    const click = vi.fn();
    const revokeObjectURL = vi.fn();
    stubBrowserDownload({ click, remove, revokeObjectURL });

    browserFiles.save(
      Uint8Array.of(1, 2, 3),
      "test.bin",
      "application/octet-stream",
    );

    expect(click).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledOnce();
    vi.advanceTimersByTime(40_000);
    expect(revokeObjectURL).not.toHaveBeenCalled();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });

  it("removes temporary resources even when the browser rejects the click", () => {
    const remove = vi.fn();
    const click = vi.fn(() => {
      throw new Error("download blocked");
    });
    const revokeObjectURL = vi.fn();
    stubBrowserDownload({ click, remove, revokeObjectURL });

    expect(() =>
      browserFiles.save(
        Uint8Array.of(1, 2, 3),
        "test.bin",
        "application/octet-stream",
      ),
    ).toThrow("download blocked");
    expect(remove).toHaveBeenCalledOnce();
    vi.runAllTimers();
    expect(revokeObjectURL).toHaveBeenCalledWith("blob:test");
  });
});

function stubBrowserDownload(input: {
  click: ReturnType<typeof vi.fn>;
  remove: ReturnType<typeof vi.fn>;
  revokeObjectURL: ReturnType<typeof vi.fn>;
}): void {
  const anchor = {
    href: "",
    download: "",
    click: input.click,
    remove: input.remove,
  };
  vi.stubGlobal("document", {
    body: { appendChild: vi.fn() },
    createElement: vi.fn(() => anchor),
  });
  vi.stubGlobal("URL", {
    createObjectURL: vi.fn(() => "blob:test"),
    revokeObjectURL: input.revokeObjectURL,
  });
  vi.stubGlobal("window", { setTimeout });
}
