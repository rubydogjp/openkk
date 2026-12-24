import type { PlatformFiles } from "@rubydogjp/openkk-driver";

const TIME_TO_START_DOWNLOADING_MS = 60_000;

export const browserFiles: Pick<PlatformFiles, "save"> = {
  save(bytes, filename, mimeType) {
    const copy = new Uint8Array(bytes);
    const blob = new Blob([copy.buffer], { type: mimeType });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = filename;
    try {
      document.body.appendChild(anchor);
      anchor.click();
    } finally {
      anchor.remove();
      window.setTimeout(
        () => URL.revokeObjectURL(url),
        TIME_TO_START_DOWNLOADING_MS,
      );
    }
  },
};
