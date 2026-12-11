import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { describe, expect, it, vi } from "vitest";

type ServiceWorkerFunctions = {
  activateWorker: () => Promise<void>;
  cacheFirst: (request: Request) => Promise<Response>;
  cleanupOldCaches: () => Promise<void>;
  networkFirst: (request: Request) => Promise<Response>;
  precacheAppShell: () => Promise<void>;
  rememberPageBuild: (clientId: string, build: string) => Promise<void>;
  servePageData: (request: Request, clientId: string) => Promise<Response>;
  serveStaticAsset: (request: Request) => Promise<Response>;
};

type WorkerSurroundings = {
  openPageIds: readonly string[] | Error;
  otherWorkerBuilds: {
    installing: string | null;
    waiting: string | null;
    active: string | null;
  };
};

const NO_OTHER_PAGES_OR_WORKERS: WorkerSurroundings = {
  openPageIds: [],
  otherWorkerBuilds: { installing: null, waiting: null, active: null },
};

const workerUrl = new URL(
  "../packages/bundle-original/public/sw.js",
  import.meta.url,
);

describe("service worker", () => {
  it("is made only for the product that registers it", () => {
    expect(
      Object.fromEntries(
        ["original", "sim", "demo"].map((bundle) => [
          bundle,
          /registerServiceWorker: (true|false)/.exec(
            readFileSync(
              new URL(
                `../packages/bundle-${bundle}/app/providers.tsx`,
                import.meta.url,
              ),
              "utf8",
            ),
          )?.[1] ?? null,
        ]),
      ),
    ).toEqual({ original: "true", sim: "false", demo: "false" });
    expect(
      ["original", "sim", "demo"].filter((bundle) =>
        existsSync(
          new URL(`../packages/bundle-${bundle}/public/sw.js`, import.meta.url),
        ),
      ),
    ).toEqual(["original"]);
    expect(readFileSync(workerUrl, "utf8")).not.toContain('"/debug/"');
  });

  it("keeps every page of the product, besides the debug pages and the sign-in return, for offline use", () => {
    const appFolder = fileURLToPath(
      new URL("../packages/bundle-original/app/", import.meta.url),
    );
    const pages = readdirSync(appFolder, { recursive: true })
      .map((file) => String(file).split(path.sep).join("/"))
      .filter((file) => file.endsWith("page.tsx"))
      .map((file) =>
        `/${file.replace(/page\.tsx$/, "")}`.replace(/\([^)]*\)\//g, ""),
      )
      .filter(
        (route) => !route.startsWith("/debug/") && !route.startsWith("/auth/"),
      )
      .sort();
    const worker = readFileSync(workerUrl, "utf8");
    const listed = [
      ...(
        /const APP_SHELL_ROUTES = \[([^\]]*)\];/.exec(worker)?.[1] ?? ""
      ).matchAll(/"([^"]*)"/g),
    ].map((match) => match[1]);

    expect(listed.sort()).toEqual(pages);
  });

  it("uses a pathname cache fallback for offline navigation with a query", async () => {
    const cached = new Response("cached page", { status: 200 });
    const cacheMatch = vi.fn(async () => cached);
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => {
        throw new TypeError("offline");
      }),
      caches: {
        open: vi.fn(),
        match: cacheMatch,
      },
    });
    const request = new Request(
      "https://example.test/assist/fixed-assets?asset=asset-1",
    );

    await expect(networkFirst(request)).resolves.toBe(cached);
    expect(cacheMatch).toHaveBeenCalledWith(request, { ignoreSearch: true });
  });

  it("finds a page asked for without its trailing slash when offline", async () => {
    const cached = new Response("steps page", { status: 200 });
    const cacheMatch = vi.fn(async (...args: unknown[]) =>
      new URL((args[0] as Request).url).pathname === "/steps/"
        ? cached
        : undefined,
    );
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => {
        throw new TypeError("offline");
      }),
      caches: {
        open: vi.fn(),
        match: cacheMatch,
      },
    });

    await expect(
      networkFirst(new Request("https://example.test/steps?fiscalPeriodId=x")),
    ).resolves.toBe(cached);
    await expect(
      networkFirst(new Request("https://example.test/manifest.webmanifest")),
    ).rejects.toThrow("offline");
  });

  it("opens the page of its own build when offline, also while the cache of an earlier build is still kept", async () => {
    const { worker } = loadWorkerAmong(
      {
        fetch: vi.fn(async () => {
          throw new TypeError("offline");
        }),
        caches: cacheStorageHolding({
          "openkk-app-earlier": {
            "/entries/": "page of the earlier build",
            "/entries":
              "page the earlier build kept at the address without the slash",
            "/install/": "page only the earlier build kept",
            "/help":
              "page only the earlier build kept at an address without the slash",
          },
          "openkk-app-test": { "/entries/": "page of this build" },
        }),
      },
      NO_OTHER_PAGES_OR_WORKERS,
    );
    const opened = async (address: string) =>
      (await worker.networkFirst(new Request(address))).text();

    await expect(opened("https://example.test/entries/")).resolves.toBe(
      "page of this build",
    );
    await expect(opened("https://example.test/entries")).resolves.toBe(
      "page of this build",
    );
    await expect(opened("https://example.test/install/")).resolves.toBe(
      "page only the earlier build kept",
    );
    await expect(opened("https://example.test/install")).resolves.toBe(
      "page only the earlier build kept",
    );
    await expect(opened("https://example.test/help")).resolves.toBe(
      "page only the earlier build kept at an address without the slash",
    );
  });

  it("uses the last known-good page for a transient server failure", async () => {
    const cached = new Response("cached page", { status: 200 });
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => new Response("unavailable", { status: 503 })),
      caches: {
        open: vi.fn(),
        match: vi.fn(async () => cached),
      },
    });

    await expect(
      networkFirst(new Request("https://example.test/entries")),
    ).resolves.toBe(cached);
  });

  it("returns current 4xx responses instead of hiding them with stale cache", async () => {
    const notFound = new Response("not found", { status: 404 });
    const cacheMatch = vi.fn(async () => new Response("stale page"));
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => notFound),
      caches: {
        open: vi.fn(),
        match: cacheMatch,
      },
    });

    await expect(
      networkFirst(new Request("https://example.test/missing")),
    ).resolves.toBe(notFound);
    expect(cacheMatch).not.toHaveBeenCalled();
  });

  it("finishes runtime caching before resolving a successful fetch", async () => {
    let finishPut: (() => void) | undefined;
    const put = vi.fn(
      () =>
        new Promise<void>((resolve) => {
          finishPut = resolve;
        }),
    );
    const response = new Response("fresh page", { status: 200 });
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => response),
      caches: {
        open: vi.fn(async () => ({ put })),
        match: vi.fn(),
      },
    });
    let resolved = false;
    const result = networkFirst(
      new Request("https://example.test/entries"),
    ).then((value) => {
      resolved = true;
      return value;
    });

    await vi.waitFor(() => expect(put).toHaveBeenCalledOnce());
    expect(resolved).toBe(false);
    finishPut?.();
    await expect(result).resolves.toBe(response);
  });

  it("serves a fresh response even if the cache write fails", async () => {
    const response = new Response("fresh page", { status: 200 });
    const { cacheFirst } = loadWorker({
      fetch: vi.fn(async () => response),
      caches: {
        open: vi.fn(async () => ({
          match: vi.fn(async () => undefined),
          put: vi.fn(async () => {
            throw new Error("quota exceeded");
          }),
        })),
        match: vi.fn(),
      },
    });

    await expect(
      cacheFirst(new Request("https://example.test/_next/static/app.js")),
    ).resolves.toBe(response);
  });

  it("starts a worker from its own URL even when the cached script was stored for another worker", async () => {
    const cachedForAnotherWorker = responseFrom(
      "https://example.test/_next/static/chunks/worker.js#params=another",
      "bootstrap",
    );
    const { serveStaticAsset } = loadWorker({
      fetch: vi.fn(),
      caches: {
        has: vi.fn(async () => true),
        open: vi.fn(async () => ({
          match: vi.fn(async () => cachedForAnotherWorker),
        })),
        match: vi.fn(),
      },
    });

    const served = await serveStaticAsset(
      workerRequest(
        "https://example.test/_next/static/chunks/worker.js#params=sqlite",
      ),
    );

    expect(served.url).toBe("");
    expect(served.status).toBe(200);
    await expect(served.text()).resolves.toBe("bootstrap");
  });

  it("keeps the cached response for scripts loaded by documents", async () => {
    const cached = responseFrom(
      "https://example.test/_next/static/chunks/app.js",
      "app",
    );
    const { serveStaticAsset } = loadWorker({
      fetch: vi.fn(),
      caches: {
        has: vi.fn(async () => true),
        open: vi.fn(async () => ({ match: vi.fn(async () => cached) })),
        match: vi.fn(),
      },
    });

    await expect(
      serveStaticAsset(
        new Request("https://example.test/_next/static/chunks/app.js"),
      ),
    ).resolves.toBe(cached);
  });

  it("serves static files from the network when cache storage cannot open", async () => {
    const response = new Response("fresh script", { status: 200 });
    const { cacheFirst } = loadWorker({
      fetch: vi.fn(async () => response),
      caches: {
        open: vi.fn(async () => {
          throw new Error("storage disabled");
        }),
        match: vi.fn(),
      },
    });

    await expect(
      cacheFirst(new Request("https://example.test/_next/static/app.js")),
    ).resolves.toBe(response);
  });

  it("serves a navigation response when only runtime caching fails", async () => {
    const response = new Response("fresh page", { status: 200 });
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => response),
      caches: {
        open: vi.fn(async () => {
          throw new Error("storage disabled");
        }),
        match: vi.fn(),
      },
    });

    await expect(
      networkFirst(new Request("https://example.test/entries")),
    ).resolves.toBe(response);
  });

  it("preserves the network error when the offline cache lookup also fails", async () => {
    const offline = new TypeError("network offline");
    const { networkFirst } = loadWorker({
      fetch: vi.fn(async () => {
        throw offline;
      }),
      caches: {
        open: vi.fn(),
        match: vi.fn(async () => {
          throw new Error("storage disabled");
        }),
      },
    });

    await expect(
      networkFirst(new Request("https://example.test/entries")),
    ).rejects.toBe(offline);
  });

  it("rejects an incomplete install so the previous offline shell stays active", async () => {
    const { precacheAppShell } = loadWorker({
      fetch: vi.fn(async () => new Response("missing", { status: 503 })),
      caches: {
        open: vi.fn(async () => ({ put: vi.fn() })),
        match: vi.fn(),
      },
    });

    await expect(precacheAppShell()).rejects.toThrow(
      "OpenKK app shell precache is incomplete",
    );
  });

  it("installs when only an icon cannot be fetched", async () => {
    const { precacheAppShell } = loadWorker({
      fetch: vi.fn(async (request: Request) =>
        new URL(request.url).pathname === "/apple-icon.png"
          ? new Response("missing", { status: 404 })
          : new Response("page", { status: 200 }),
      ) as unknown as typeof fetch,
      caches: {
        open: vi.fn(async () => ({ put: vi.fn() })),
        match: vi.fn(),
      },
    });

    await expect(precacheAppShell()).resolves.toBeUndefined();
  });

  it("copies files whose names carry their content from the earlier version's cache instead of downloading them again", async () => {
    const chunk = "/_next/static/chunks/app-3f2a.js";
    const earlier = new Response("chunk", {
      status: 200,
      headers: { "Content-Type": "application/javascript" },
    });
    const put = vi.fn();
    const fetchMock = vi.fn(async (request: Request) =>
      new URL(request.url).pathname === "/"
        ? new Response(`<script src="${chunk}"></script>`, {
            status: 200,
            headers: { "Content-Type": "text/html" },
          })
        : new Response("page", { status: 200 }),
    );
    const { precacheAppShell } = loadWorker({
      fetch: fetchMock as unknown as typeof fetch,
      caches: {
        open: vi.fn(async () => ({ put, match: vi.fn() })),
        match: vi.fn(async (...args: unknown[]) =>
          new URL((args[0] as Request).url).pathname === chunk
            ? earlier
            : undefined,
        ),
      },
    });

    await precacheAppShell();

    const fetched = fetchMock.mock.calls.map(
      ([request]) => new URL(request.url).pathname,
    );
    const stored = put.mock.calls.map(
      (call) => new URL((call[0] as Request).url).pathname,
    );
    expect(fetched).not.toContain(chunk);
    expect(stored).toContain(chunk);
  });

  it.each(["text/javascript", "application/javascript"])(
    "precaches chunks a worker names without the /_next/ prefix and icons named in scripts, when scripts are served as %s",
    async (javascriptContentType) => {
      const put = vi.fn();
      const { precacheAppShell } = loadWorker({
        fetch: vi.fn(async (request: Request) => {
          const { pathname } = new URL(request.url);
          if (pathname === "/_next/static/chunks/app.js") {
            return new Response(
              'e.f("static/chunks/turbopack-worker-a.js",["static/chunks/b.js"]);x("/icons/assets.svg")',
              {
                status: 200,
                headers: { "Content-Type": javascriptContentType },
              },
            );
          }
          if (pathname === "/") {
            return new Response('<script src="/_next/static/chunks/app.js">', {
              status: 200,
              headers: { "Content-Type": "text/html" },
            });
          }
          return new Response("", { status: 200 });
        }) as unknown as typeof fetch,
        caches: {
          open: vi.fn(async () => ({ put, match: vi.fn() })),
          match: vi.fn(),
        },
      });

      await precacheAppShell();

      const cached = put.mock.calls.map(
        (call) => new URL((call[0] as Request).url).pathname,
      );
      expect(cached).toEqual(
        expect.arrayContaining([
          "/_next/static/chunks/turbopack-worker-a.js",
          "/_next/static/chunks/b.js",
          "/icons/assets.svg",
        ]),
      );
    },
  );

  it("fetches a font named with two spellings of the same path once and caches it under both", async () => {
    const fetched: string[] = [];
    const stored = new Map<string, Response>();
    const { precacheAppShell } = loadWorker({
      fetch: vi.fn(async (request: Request) => {
        const { pathname } = new URL(request.url);
        fetched.push(pathname);
        if (pathname === "/") {
          return new Response(
            '<link href="/_next/static/media/Mono_wdth%2Cwght.ttf"><style>@font-face{src:url(/_next/static/media/Mono_wdth,wght.ttf)}</style>',
            { status: 200, headers: { "Content-Type": "text/html" } },
          );
        }
        return new Response("font", { status: 200 });
      }) as unknown as typeof fetch,
      caches: {
        open: vi.fn(async () => ({
          put: vi.fn(async (request: Request, response: Response) => {
            stored.set(new URL(request.url).pathname, response);
          }),
          match: vi.fn(
            async (request: Request) =>
              stored.get(new URL(request.url).pathname) ?? undefined,
          ),
        })),
        match: vi.fn(),
      },
    });

    await precacheAppShell();

    expect(
      fetched.filter((pathname) => pathname.includes("Mono_wdth")),
    ).toHaveLength(1);
    expect([...stored.keys()]).toEqual(
      expect.arrayContaining([
        "/_next/static/media/Mono_wdth%2Cwght.ttf",
        "/_next/static/media/Mono_wdth,wght.ttf",
      ]),
    );
  });

  it("precaches every page at the address the browser opens it with", () => {
    const source = readFileSync(workerUrl, "utf8");

    expect(source).toContain('"/steps/journalizing/"');
    expect(source).not.toContain('"/steps/journalizing"');
    expect(source).toContain('"/icons/assets.svg"');
  });

  it("skips discovery candidates that are template literals or escaped strings", async () => {
    const templateLiteralChunkPath = '"/_next/static/chunks/${chunkId}.js"';
    const flightPayloadWithEscapedChunkPath =
      'self.__next_f.push([1,"2:I[34666,[\\"/_next/static/chunks/app.js\\"]]"])';
    const put = vi.fn();
    const requested: string[] = [];
    const { precacheAppShell } = loadWorker({
      fetch: vi.fn(async (request: Request) => {
        const { pathname } = new URL(request.url);
        requested.push(pathname);
        return new Response(
          `<script>${templateLiteralChunkPath};${flightPayloadWithEscapedChunkPath}</script>`,
          { status: 200, headers: { "Content-Type": "text/html" } },
        );
      }) as unknown as typeof fetch,
      caches: {
        open: vi.fn(async () => ({ put, match: vi.fn() })),
        match: vi.fn(),
      },
    });

    await expect(precacheAppShell()).resolves.toBeUndefined();
    expect(requested.filter((pathname) => pathname.includes("$"))).toEqual([]);
    expect(requested).not.toContain("/_next/static/chunks/app.js/");
  });

  it("deletes only old OpenKK app-shell caches", async () => {
    const remove = vi.fn(async () => true);
    const { cleanupOldCaches } = loadWorker({
      fetch: vi.fn(),
      caches: {
        open: vi.fn(),
        match: vi.fn(),
        keys: vi.fn(async () => [
          "openkk-app-old",
          "openkk-app-test",
          "openkk-user-data",
          "another-app-cache",
        ]),
        delete: remove,
      },
    });

    await expect(cleanupOldCaches()).resolves.toBeUndefined();
    expect(remove).toHaveBeenCalledOnce();
    expect(remove).toHaveBeenCalledWith("openkk-app-old");
  });

  it("keeps the caches of the builds that open pages and the workers coming next still use", async () => {
    const caches = cacheStorageHolding({
      "openkk-app-of-an-open-page": {},
      "openkk-app-of-a-closed-page": {},
      "openkk-app-installing": {},
      "openkk-app-waiting": {},
      "openkk-app-test": {},
      "openkk-user-data": {},
    });
    const { worker } = loadWorkerAmong(
      { fetch: vi.fn(), caches },
      {
        openPageIds: ["open-page"],
        otherWorkerBuilds: {
          installing: "installing",
          waiting: "waiting",
          active: "test",
        },
      },
    );
    await worker.rememberPageBuild("closed-page", "of-a-closed-page");
    await worker.rememberPageBuild("open-page", "of-an-open-page");

    await worker.cleanupOldCaches();

    expect(caches.names()).toEqual([
      "openkk-app-installing",
      "openkk-app-of-an-open-page",
      "openkk-app-test",
      "openkk-app-waiting",
      "openkk-page-builds",
      "openkk-user-data",
    ]);
  });

  it("deletes no cache while a page it has not heard the build of is open, and deletes the old one once that page tells its build", async () => {
    const caches = cacheStorageHolding({
      "openkk-app-of-the-page": {},
      "openkk-app-old": {},
      "openkk-app-test": {},
    });
    const { worker, claim } = loadWorkerAmong(
      { fetch: vi.fn(), caches },
      { ...NO_OTHER_PAGES_OR_WORKERS, openPageIds: ["page"] },
    );

    await worker.activateWorker();

    expect(caches.names()).toEqual([
      "openkk-app-of-the-page",
      "openkk-app-old",
      "openkk-app-test",
      "openkk-page-builds",
    ]);
    expect(claim).toHaveBeenCalledOnce();

    await worker.rememberPageBuild("page", "of-the-page");
    await worker.cleanupOldCaches();

    expect(caches.names()).toEqual([
      "openkk-app-of-the-page",
      "openkk-app-test",
      "openkk-page-builds",
    ]);
  });

  it("deletes no cache and still takes over the pages when it cannot tell which pages are open", async () => {
    const caches = cacheStorageHolding({
      "openkk-app-old": {},
      "openkk-app-test": {},
    });
    const { worker, claim } = loadWorkerAmong(
      { fetch: vi.fn(), caches },
      {
        ...NO_OTHER_PAGES_OR_WORKERS,
        openPageIds: new Error("the pages cannot be listed"),
      },
    );

    await expect(worker.activateWorker()).resolves.toBeUndefined();

    expect(caches.names()).toEqual([
      "openkk-app-old",
      "openkk-app-test",
      "openkk-page-builds",
    ]);
    expect(claim).toHaveBeenCalledOnce();
  });

  it("remembers the build of a page even when it cannot tell which pages are open", async () => {
    const caches = cacheStorageHolding({
      "openkk-app-of-the-page": { "/entries/index.txt": "of the page" },
    });
    const { worker } = loadWorkerAmong(
      {
        fetch: vi.fn(async () => new Response("of the network")),
        caches,
      },
      {
        ...NO_OTHER_PAGES_OR_WORKERS,
        openPageIds: new Error("the pages cannot be listed"),
      },
    );

    await worker.rememberPageBuild("page", "of-the-page");

    const served = await worker.servePageData(
      new Request("https://example.test/entries/index.txt"),
      "page",
    );
    await expect(served.text()).resolves.toBe("of the page");
  });

  it("gives a page the screen data of its own build: from this worker's cache for a page of this build, from the other build's cache for a page of that build, and from the network when that cache is gone or the page is unknown", async () => {
    const caches = cacheStorageHolding({
      "openkk-app-test": { "/entries/index.txt": "of this build" },
      "openkk-app-earlier": { "/entries/index.txt": "of the earlier build" },
    });
    const fetched = vi.fn(async () => new Response("of the network"));
    const { worker } = loadWorkerAmong(
      { fetch: fetched as unknown as typeof fetch, caches },
      {
        ...NO_OTHER_PAGES_OR_WORKERS,
        openPageIds: [
          "page-of-this-build",
          "page-of-the-earlier-build",
          "page-of-a-gone-build",
        ],
      },
    );
    await worker.rememberPageBuild("page-of-this-build", "test");
    await worker.rememberPageBuild("page-of-the-earlier-build", "earlier");
    await worker.rememberPageBuild("page-of-a-gone-build", "gone");
    const servedTo = async (clientId: string) =>
      (
        await worker.servePageData(
          new Request("https://example.test/entries/index.txt"),
          clientId,
        )
      ).text();

    await expect(servedTo("page-of-this-build")).resolves.toBe("of this build");
    await expect(servedTo("page-of-the-earlier-build")).resolves.toBe(
      "of the earlier build",
    );
    expect(fetched).not.toHaveBeenCalled();
    await expect(servedTo("page-of-a-gone-build")).resolves.toBe(
      "of the network",
    );
    await expect(servedTo("page-that-never-told-its-build")).resolves.toBe(
      "of the network",
    );
    await expect(servedTo("page-of-this-build")).resolves.toBe("of this build");
    expect(caches.names()).not.toContain("openkk-app-gone");
  });

  it("does not block activation when cache storage cannot list caches", async () => {
    const { cleanupOldCaches } = loadWorker({
      fetch: vi.fn(),
      caches: {
        open: vi.fn(),
        match: vi.fn(),
        keys: vi.fn(async () => {
          throw new Error("storage disabled");
        }),
        delete: vi.fn(),
      },
    });

    await expect(cleanupOldCaches()).resolves.toBeUndefined();
  });
});

function responseFrom(url: string, body: string): Response {
  return Object.defineProperty(new Response(body, { status: 200 }), "url", {
    value: url,
  });
}

function workerRequest(url: string): Request {
  return Object.defineProperty(new Request(url), "destination", {
    value: "worker",
  });
}

type WorkerInput = {
  fetch: typeof fetch;
  caches: {
    has?: (...args: unknown[]) => unknown;
    open: (...args: unknown[]) => unknown;
    match: (...args: unknown[]) => unknown;
    keys?: (...args: unknown[]) => unknown;
    delete?: (...args: unknown[]) => unknown;
  };
};

function loadWorker(input: WorkerInput): ServiceWorkerFunctions {
  return loadWorkerAmong(input, NO_OTHER_PAGES_OR_WORKERS).worker;
}

function workerOfBuild(build: string | null) {
  return build == null
    ? null
    : { scriptURL: `https://example.test/sw.js?v=${build}` };
}

function loadWorkerAmong(
  input: WorkerInput,
  surroundings: WorkerSurroundings,
): { worker: ServiceWorkerFunctions; claim: ReturnType<typeof vi.fn> } {
  const claim = vi.fn(async () => {});
  const source = readFileSync(workerUrl, "utf8");
  const factory = new Function(
    "self",
    "caches",
    "fetch",
    "Request",
    "URL",
    `${source}\nreturn { activateWorker, cacheFirst, cleanupOldCaches, networkFirst, precacheAppShell, rememberPageBuild, servePageData, serveStaticAsset };`,
  );
  const worker = factory(
    {
      location: {
        href: "https://example.test/sw.js?v=test",
        origin: "https://example.test",
      },
      addEventListener: vi.fn(),
      skipWaiting: vi.fn(),
      clients: {
        claim,
        matchAll: async () => {
          if (surroundings.openPageIds instanceof Error) {
            throw surroundings.openPageIds;
          }
          return surroundings.openPageIds.map((id) => ({ id }));
        },
      },
      registration: {
        installing: workerOfBuild(surroundings.otherWorkerBuilds.installing),
        waiting: workerOfBuild(surroundings.otherWorkerBuilds.waiting),
        active: workerOfBuild(surroundings.otherWorkerBuilds.active),
      },
    },
    input.caches,
    input.fetch,
    Request,
    URL,
  ) as ServiceWorkerFunctions;
  return { worker, claim };
}

function cacheStorageHolding(
  stored: Record<string, Record<string, string>>,
): WorkerInput["caches"] & { names: () => string[] } {
  const cachesByName = new Map(
    Object.entries(stored).map(([name, bodies]) => [
      name,
      new Map(Object.entries(bodies)),
    ]),
  );
  const keyOf = (request: unknown) =>
    typeof request === "string"
      ? request
      : new URL((request as Request).url).pathname;
  const cacheOf = (bodies: Map<string, string>) => ({
    match: async (request: unknown) => {
      const body = bodies.get(keyOf(request));
      return body == null ? undefined : new Response(body);
    },
    put: async (request: unknown, response: Response) => {
      bodies.set(keyOf(request), await response.text());
    },
  });
  return {
    names: () => [...cachesByName.keys()].sort(),
    has: async (name) => cachesByName.has(name as string),
    open: async (name) => {
      const bodies = cachesByName.get(name as string) ?? new Map();
      cachesByName.set(name as string, bodies);
      return cacheOf(bodies);
    },
    match: async (request) => {
      for (const bodies of cachesByName.values()) {
        const found = await cacheOf(bodies).match(request);
        if (found != null) return found;
      }
      return undefined;
    },
    keys: async () => [...cachesByName.keys()],
    delete: async (name) => cachesByName.delete(name as string),
  };
}
