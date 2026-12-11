import type {
  OpenkkBackendPort,
  OpenkkBookFormatPort,
  OpenkkInAppBooksPort,
  PlatformPort,
} from "@rubydogjp/openkk-driver";
import type { OpenkkDbPort } from "@rubydogjp/openkk-engine";
import type { browserPlatformAdapter } from "@rubydogjp/openkk-browser-adapter";
import type { openInAppBooks } from "@rubydogjp/openkk-browser-adapter/books";
import type {
  bookFormat,
  createMemoryDb,
  openPeriodBooks,
} from "@rubydogjp/openkk-db-shared/memory";
import type { createOpenkkEmbeddedBackendAdapter } from "@rubydogjp/openkk-embedded-backend-adapter";
import type { createRemoteBackendAdapter } from "@rubydogjp/openkk-remote-backend-adapter";
import type { openBookFile } from "@rubydogjp/openkk-file-adapter";

type Satisfies<Implementation extends Port, Port> = Implementation;
type InAppBooks = Awaited<ReturnType<typeof openInAppBooks>>;

export type PortImplementations = {
  "platform browser-adapter": Satisfies<
    typeof browserPlatformAdapter,
    PlatformPort
  >;
  "backend embedded-backend-adapter": Satisfies<
    ReturnType<typeof createOpenkkEmbeddedBackendAdapter>,
    OpenkkBackendPort
  >;
  "backend remote-backend-adapter": Satisfies<
    ReturnType<typeof createRemoteBackendAdapter>,
    OpenkkBackendPort
  >;
  "in-app-books browser-adapter/books": Satisfies<
    InAppBooks,
    OpenkkInAppBooksPort
  >;
  "in-app-books db-shared/memory": Satisfies<
    Awaited<ReturnType<typeof openPeriodBooks>>,
    OpenkkInAppBooksPort
  >;
  "book-format db-shared/memory": Satisfies<
    typeof bookFormat,
    OpenkkBookFormatPort
  >;
  "db browser-adapter/books": Satisfies<InAppBooks["db"], OpenkkDbPort>;
  "db db-shared/memory": Satisfies<
    Awaited<ReturnType<typeof createMemoryDb>>["db"],
    OpenkkDbPort
  >;
  "db file-adapter": Satisfies<
    Awaited<ReturnType<typeof openBookFile>>["db"],
    OpenkkDbPort
  >;
};
