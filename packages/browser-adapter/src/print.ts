const PRINT_FRAME_LOAD_CHECK_INTERVAL_MS = 3000;
const PRINT_FRAME_LOADED_STATE = "complete";
const PRINT_FRAME_DOCUMENT_URL = "about:srcdoc";
const PRINT_FRAME_REMOVAL_DELAY_MS = 100;
const PRINT_FRAME_MAX_LIFETIME_MS = 10 * 60_000;
const PRINT_FRAME_SANDBOX = "allow-same-origin allow-modals";

let removeEarlierPrintFrame: (() => void) | null = null;

export function openBrowserPrintFrame(html: string): void {
  if (typeof document === "undefined") return;
  removeEarlierPrintFrame?.();

  const iframe = document.createElement("iframe");
  iframe.setAttribute("aria-hidden", "true");
  iframe.setAttribute("sandbox", PRINT_FRAME_SANDBOX);
  iframe.tabIndex = -1;
  iframe.style.position = "fixed";
  iframe.style.right = "0";
  iframe.style.bottom = "0";
  iframe.style.width = "0";
  iframe.style.height = "0";
  iframe.style.border = "0";
  iframe.style.visibility = "hidden";
  iframe.srcdoc = html;

  let printTriggered = false;
  let frameRemoved = false;
  let printCompletionHandled = false;
  let frameAfterPrint: (() => void) | null = null;
  let windowAfterPrint: (() => void) | null = null;
  const timers = new Set<ReturnType<typeof setTimeout>>();

  function scheduleTask(task: () => void, delayMilliseconds: number): void {
    const timer = setTimeout(() => {
      timers.delete(timer);
      task();
    }, delayMilliseconds);
    timers.add(timer);
  }

  function removePrintFrame() {
    if (frameRemoved) return;
    frameRemoved = true;
    if (removeEarlierPrintFrame === removePrintFrame) {
      removeEarlierPrintFrame = null;
    }
    for (const timer of timers) clearTimeout(timer);
    timers.clear();
    if (frameAfterPrint != null) {
      iframe.contentWindow?.removeEventListener("afterprint", frameAfterPrint);
      frameAfterPrint = null;
    }
    if (windowAfterPrint != null) {
      window.removeEventListener("afterprint", windowAfterPrint);
      windowAfterPrint = null;
    }
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  }

  function triggerFramePrint() {
    if (printTriggered) return;
    printTriggered = true;
    const frameWindow = iframe.contentWindow;
    if (!frameWindow) {
      removePrintFrame();
      return;
    }
    const handlePrintCompletion = () => {
      if (printCompletionHandled) return;
      printCompletionHandled = true;
      scheduleTask(removePrintFrame, PRINT_FRAME_REMOVAL_DELAY_MS);
    };
    frameAfterPrint = handlePrintCompletion;
    windowAfterPrint = handlePrintCompletion;
    frameWindow.addEventListener("afterprint", frameAfterPrint);
    window.addEventListener("afterprint", windowAfterPrint);
    try {
      frameWindow.focus();
      frameWindow.print();
    } catch {
      removePrintFrame();
      return;
    }
    scheduleTask(removePrintFrame, PRINT_FRAME_MAX_LIFETIME_MS);
  }

  function printOnceTheFrameHasLoaded() {
    if (printTriggered || frameRemoved) return;
    const frameDocument = iframe.contentDocument;
    if (
      frameDocument?.URL === PRINT_FRAME_DOCUMENT_URL &&
      frameDocument.readyState === PRINT_FRAME_LOADED_STATE
    ) {
      triggerFramePrint();
      return;
    }
    scheduleTask(
      printOnceTheFrameHasLoaded,
      PRINT_FRAME_LOAD_CHECK_INTERVAL_MS,
    );
  }

  iframe.addEventListener("load", triggerFramePrint, { once: true });
  document.body.appendChild(iframe);
  removeEarlierPrintFrame = removePrintFrame;

  scheduleTask(printOnceTheFrameHasLoaded, PRINT_FRAME_LOAD_CHECK_INTERVAL_MS);
  scheduleTask(removePrintFrame, PRINT_FRAME_MAX_LIFETIME_MS);
}
