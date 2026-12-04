import type { PlatformOfflineCache } from "@rubydogjp/openkk-driver";

const PAGE_BUILD_MESSAGE = "openkk-page-build";

export const browserOfflineCache: PlatformOfflineCache = {
  register(scriptUrl, version) {
    if (typeof navigator === "undefined" || !("serviceWorker" in navigator)) {
      return;
    }
    const serviceWorker = navigator.serviceWorker;
    const versionedUrl = `${scriptUrl}?v=${encodeURIComponent(version)}`;
    const tellTheBuildOfThisPage = () => {
      serviceWorker.controller?.postMessage({
        type: PAGE_BUILD_MESSAGE,
        build: version,
      });
    };
    tellTheBuildOfThisPage();
    serviceWorker.addEventListener("controllerchange", tellTheBuildOfThisPage);
    void serviceWorker.register(versionedUrl).catch((error) => {
      console.error("[openkk] service worker registration failed:", error);
    });
  },
};
