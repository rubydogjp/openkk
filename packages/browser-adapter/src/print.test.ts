import { afterEach, describe, expect, it, vi } from "vitest";

import { openBrowserPrintFrame } from "./print.js";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe("openBrowserPrintFrame", () => {
  it("prints after load and removes both afterprint listeners", () => {
    vi.useFakeTimers();
    const frameListeners = new Map<string, () => void>();
    const windowListeners = new Map<string, () => void>();
    const frameWindow = {
      addEventListener: vi.fn((type: string, listener: () => void) => {
        frameListeners.set(type, listener);
      }),
      removeEventListener: vi.fn((type: string, listener: () => void) => {
        if (frameListeners.get(type) === listener) frameListeners.delete(type);
      }),
      focus: vi.fn(),
      print: vi.fn(),
    };
    const iframeListeners = new Map<string, () => void>();
    const removeChild = vi.fn();
    const iframe = {
      setAttribute: vi.fn(),
      tabIndex: 0,
      style: {} as Record<string, string>,
      srcdoc: "",
      contentWindow: frameWindow,
      parentNode: { removeChild },
      addEventListener: vi.fn((type: string, listener: () => void) => {
        iframeListeners.set(type, listener);
      }),
    };
    vi.stubGlobal("window", {
      addEventListener: vi.fn((type: string, listener: () => void) => {
        windowListeners.set(type, listener);
      }),
      removeEventListener: vi.fn((type: string, listener: () => void) => {
        if (windowListeners.get(type) === listener) {
          windowListeners.delete(type);
        }
      }),
    });
    vi.stubGlobal("document", {
      createElement: vi.fn(() => iframe),
      body: {
        appendChild: vi.fn(() => iframeListeners.get("load")?.()),
      },
    });

    openBrowserPrintFrame("<html><body>帳票</body></html>");
    expect(iframe.setAttribute).toHaveBeenCalledWith(
      "sandbox",
      "allow-same-origin allow-modals",
    );
    expect(frameWindow.print).toHaveBeenCalledOnce();

    frameListeners.get("afterprint")?.();
    windowListeners.get("afterprint")?.();
    vi.advanceTimersByTime(100);

    expect(removeChild).toHaveBeenCalledOnce();
    expect(frameWindow.removeEventListener).toHaveBeenCalledOnce();
    expect(window.removeEventListener).toHaveBeenCalledOnce();
    expect(frameListeners.has("afterprint")).toBe(false);
    expect(windowListeners.has("afterprint")).toBe(false);
  });

  it("waits for a large report to finish loading before it prints, when the load event does not come", () => {
    vi.useFakeTimers();
    const frameWindow = {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      focus: vi.fn(),
      print: vi.fn(),
    };
    const contentDocument = { URL: "about:blank", readyState: "complete" };
    const removeChild = vi.fn();
    const iframe = {
      setAttribute: vi.fn(),
      tabIndex: 0,
      style: {} as Record<string, string>,
      srcdoc: "",
      contentWindow: frameWindow,
      contentDocument,
      parentNode: { removeChild },
      addEventListener: vi.fn(),
    };
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", {
      createElement: vi.fn(() => iframe),
      body: { appendChild: vi.fn() },
    });

    openBrowserPrintFrame("<html><body>大きな帳票</body></html>");
    vi.advanceTimersByTime(30_000);

    expect(frameWindow.print).not.toHaveBeenCalled();
    expect(removeChild).not.toHaveBeenCalled();

    contentDocument.URL = "about:srcdoc";
    contentDocument.readyState = "loading";
    vi.advanceTimersByTime(3000);
    expect(frameWindow.print).not.toHaveBeenCalled();

    contentDocument.readyState = "complete";
    vi.advanceTimersByTime(3000);

    expect(frameWindow.print).toHaveBeenCalledOnce();
  });

  it("removes the frame of an earlier print when another print starts", () => {
    vi.useFakeTimers();
    const frames: Array<{ removeChild: ReturnType<typeof vi.fn> }> = [];
    vi.stubGlobal("window", {
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    });
    vi.stubGlobal("document", {
      createElement: vi.fn(() => {
        const removeChild = vi.fn();
        frames.push({ removeChild });
        const listeners = new Map<string, () => void>();
        return {
          setAttribute: vi.fn(),
          tabIndex: 0,
          style: {} as Record<string, string>,
          srcdoc: "",
          contentWindow: {
            addEventListener: vi.fn(),
            removeEventListener: vi.fn(),
            focus: vi.fn(),
            print: vi.fn(),
          },
          contentDocument: { URL: "about:srcdoc", readyState: "complete" },
          parentNode: { removeChild },
          addEventListener: vi.fn((type: string, listener: () => void) => {
            listeners.set(type, listener);
          }),
          fireLoad: () => listeners.get("load")?.(),
        };
      }),
      body: {
        appendChild: vi.fn((frame: { fireLoad(): void }) => frame.fireLoad()),
      },
    });

    openBrowserPrintFrame("<html><body>総勘定元帳</body></html>");
    expect(frames[0]?.removeChild).not.toHaveBeenCalled();
    openBrowserPrintFrame("<html><body>仕訳帳</body></html>");

    expect(frames[0]?.removeChild).toHaveBeenCalledOnce();
    expect(frames[1]?.removeChild).not.toHaveBeenCalled();
  });

  it("does nothing during server-side rendering", () => {
    vi.stubGlobal("document", undefined);

    expect(() => openBrowserPrintFrame("<html></html>")).not.toThrow();
  });
});
