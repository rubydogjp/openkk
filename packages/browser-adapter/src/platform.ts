import type { PlatformPort } from "@rubydogjp/openkk-driver";

import { browserAppInstall } from "./app-install.js";
import { deliverBookFile } from "./book-file-delivery.js";
import { browserFiles } from "./files.js";
import { browserNavigation } from "./navigation.js";
import { browserOfflineCache } from "./offline-cache.js";
import { openBrowserPrintFrame } from "./print.js";
import { browserStorage } from "./storage.js";

export const browserPlatformAdapter: PlatformPort = {
  appInstall: browserAppInstall,
  offlineCache: browserOfflineCache,
  storage: browserStorage,
  files: { save: browserFiles.save, saveBookFile: deliverBookFile },
  navigation: browserNavigation,
  print: { open: openBrowserPrintFrame },
};
