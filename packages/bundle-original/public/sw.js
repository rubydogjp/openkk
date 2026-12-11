const version = new URL(self.location.href).searchParams.get("v") ?? "default";
const CACHE_PREFIX = "openkk-app-";
const CACHE_NAME = `${CACHE_PREFIX}${version}`;
const MAX_PRECACHE_RESOURCE_COUNT = 250;
const STATIC_ASSET_PATH_PATTERN =
  /\.(js|css|wasm|png|jpg|jpeg|svg|ico|ttf|woff2?|txt)$/;
const PATH_WITH_FILE_EXTENSION_PATTERN = /\.[^/]*$/;
const APP_SHELL_ROUTES = [
  "/",
  "/steps/",
  "/steps/fiscal-period-settings/",
  "/steps/opening-bs/",
  "/steps/journalizing/",
  "/steps/journalizing/analytics/",
  "/steps/document-receive/",
  "/steps/closing/",
  "/steps/next-fiscal-period/",
  "/entries/",
  "/assist/",
  "/assist/fixed-assets/",
  "/fiscal-periods/",
  "/fiscal-periods/new/",
  "/install/",
];
const PUBLIC_ASSETS = [
  "/icons/action.svg",
  "/icons/assets.svg",
  "/icons/assist-filled.svg",
  "/icons/assist.svg",
  "/icons/beginner.svg",
  "/icons/document.svg",
  "/icons/expense.svg",
  "/icons/file-open.svg",
  "/icons/liabilities.svg",
  "/icons/lock.svg",
  "/icons/loss.svg",
  "/icons/net-assets.svg",
  "/icons/openkk-icon-192.png",
  "/icons/openkk-icon-512.png",
  "/icons/openkk-icon-maskable-192.png",
  "/icons/openkk-icon-maskable-512.png",
  "/icons/profit.svg",
  "/icons/revenue.svg",
  "/icons/success.svg",
  "/icons/warning.svg",
  "/images/demo-mode.svg",
  "/images/openkk-icon.png",
];
const NEXT_ASSET_PREFIX = "/_next/";
const UNCHANGING_ASSET_PREFIX = "/_next/static/";
const PAGE_DATA_SUFFIX = ".txt";
const PAGE_BUILD_MESSAGE = "openkk-page-build";
const PAGE_BUILDS_CACHE_NAME = "openkk-page-builds";
const PAGE_BUILDS_KEY = "/__openkk/page-builds";
const APP_SHELL_URLS = [
  ...APP_SHELL_ROUTES,
  ...APP_SHELL_ROUTES.map((route) => `${route}index.txt`),
  "/manifest.json",
];
const NOT_FOUND_PAGE = "/404.html";
const OPTIONAL_PRECACHE_URLS = [
  NOT_FOUND_PAGE,
  "/favicon.ico",
  "/apple-icon.png",
  "/icon.svg",
  ...PUBLIC_ASSETS,
];
const PRECACHE_URLS = [...APP_SHELL_URLS, ...OPTIONAL_PRECACHE_URLS];

self.addEventListener("install", (event) => {
  self.skipWaiting();
  event.waitUntil(precacheAppShell());
});

self.addEventListener("activate", (event) => {
  event.waitUntil(activateWorker());
});

self.addEventListener("message", (event) => {
  const message = event.data;
  if (
    message?.type !== PAGE_BUILD_MESSAGE ||
    typeof message.build !== "string" ||
    typeof event.source?.id !== "string"
  ) {
    return;
  }
  event.waitUntil(
    rememberPageBuild(event.source.id, message.build).then(cleanupOldCaches),
  );
});

self.addEventListener("fetch", (event) => {
  const url = new URL(event.request.url);
  if (!isSameOriginGetRequest(event.request, url)) return;

  if (isNetworkFirstRequest(event.request)) {
    event.respondWith(networkFirst(event.request));
    return;
  }
  if (isPageDataPath(url.pathname)) {
    event.respondWith(servePageData(event.request, event.clientId));
    return;
  }
  if (STATIC_ASSET_PATH_PATTERN.test(url.pathname)) {
    event.respondWith(serveStaticAsset(event.request));
  }
});

async function activateWorker() {
  await cleanupOldCaches();
  await self.clients.claim();
}

function isSameOriginGetRequest(request, url) {
  return url.origin === self.location.origin && request.method === "GET";
}

function isPageDataPath(pathname) {
  return (
    pathname.endsWith(PAGE_DATA_SUFFIX) &&
    !pathname.startsWith(NEXT_ASSET_PREFIX)
  );
}

async function servePageData(request, clientId) {
  const build = await buildOfPage(clientId);
  if (build === version) return cacheFirst(request);
  const cached =
    build == null ? null : await readFromBuildCacheIfAvailable(build, request);
  return cached ?? pageDataFromNetwork(request);
}

async function pageDataFromNetwork(request) {
  try {
    const response = await fetch(request);
    if (response.status < 500) return response;
    return (await readFromAnyCacheIfAvailable(request)) ?? response;
  } catch (error) {
    const cached = await readFromAnyCacheIfAvailable(request);
    if (cached) return cached;
    throw error;
  }
}

let pageBuilds = null;

function readPageBuilds() {
  pageBuilds ??= loadPageBuilds();
  return pageBuilds;
}

async function loadPageBuilds() {
  try {
    const cache = await caches.open(PAGE_BUILDS_CACHE_NAME);
    const stored = await cache.match(PAGE_BUILDS_KEY);
    const parsed = stored == null ? {} : await stored.json();
    return new Map(
      Object.entries(parsed).filter(([, build]) => typeof build === "string"),
    );
  } catch {
    return new Map();
  }
}

async function buildOfPage(clientId) {
  if (!clientId) return null;
  return (await readPageBuilds()).get(clientId) ?? null;
}

async function rememberPageBuild(clientId, build) {
  const builds = await readPageBuilds();
  builds.set(clientId, build);
  try {
    await forgetClosedPages(builds);
  } catch {}
  try {
    const cache = await caches.open(PAGE_BUILDS_CACHE_NAME);
    await cache.put(
      PAGE_BUILDS_KEY,
      new Response(JSON.stringify(Object.fromEntries(builds)), {
        headers: { "content-type": "application/json" },
      }),
    );
  } catch {}
}

async function forgetClosedPages(builds) {
  const openPageIds = new Set(
    (
      await self.clients.matchAll({ type: "window", includeUncontrolled: true })
    ).map((client) => client.id),
  );
  for (const clientId of [...builds.keys()]) {
    if (!openPageIds.has(clientId)) builds.delete(clientId);
  }
  return openPageIds;
}

async function buildsStillInUse() {
  const builds = await readPageBuilds();
  const openPageIds = await forgetClosedPages(builds);
  if ([...openPageIds].some((clientId) => !builds.has(clientId))) return null;
  const workers = [
    self.registration.installing,
    self.registration.waiting,
    self.registration.active,
  ].filter((worker) => worker != null);
  return new Set([
    version,
    ...builds.values(),
    ...workers.map((worker) => new URL(worker.scriptURL).searchParams.get("v")),
  ]);
}

async function buildsStillInUseIfKnown() {
  try {
    return await buildsStillInUse();
  } catch {
    return null;
  }
}

function isNetworkFirstRequest(request) {
  return (
    request.destination === "document" || request.destination === "manifest"
  );
}

async function precacheAppShell() {
  const cache = await caches.open(CACHE_NAME);
  const pendingResources = PRECACHE_URLS.map((pathname) => ({
    pathname,
    isAppShell: APP_SHELL_URLS.includes(pathname),
  }));
  const queuedPathnames = new Map(
    PRECACHE_URLS.map((pathname) => [samePathKey(pathname), pathname]),
  );
  const aliasPathnames = [];
  const fetchedPathnames = new Set();
  const unreachableAppShellPathnames = new Set();
  const markUnreachable = (resource) => {
    if (resource.isAppShell) {
      unreachableAppShellPathnames.add(resource.pathname);
    }
  };

  while (
    pendingResources.length > 0 &&
    fetchedPathnames.size < MAX_PRECACHE_RESOURCE_COUNT
  ) {
    const resource = pendingResources.shift();
    fetchedPathnames.add(resource.pathname);

    const request = new Request(
      new URL(resource.pathname, self.location.origin),
      { cache: "reload" },
    );
    try {
      const response =
        (await unchangingAssetFromEarlierCache(resource.pathname)) ??
        (await fetch(request));
      if (!response.ok) {
        markUnreachable(resource);
        continue;
      }
      await cache.put(request, response.clone());

      if (isDiscoverableText(resource.pathname)) {
        const text = await response.clone().text();
        for (const asset of discoverSameOriginAssets(text, request.url)) {
          const queued = queuedPathnames.get(samePathKey(asset));
          if (queued != null) {
            if (queued !== asset) aliasPathnames.push([queued, asset]);
            continue;
          }
          queuedPathnames.set(samePathKey(asset), asset);
          pendingResources.push({ pathname: asset, isAppShell: false });
        }
      }
    } catch {
      markUnreachable(resource);
    }
  }

  for (const resource of pendingResources) markUnreachable(resource);
  await cacheAliasPathnames(cache, aliasPathnames);

  if (unreachableAppShellPathnames.size > 0) {
    throw new Error(
      `OpenKK app shell precache is incomplete: ${[...unreachableAppShellPathnames].join(", ")}`,
    );
  }
}

async function unchangingAssetFromEarlierCache(pathname) {
  if (!pathname.startsWith(UNCHANGING_ASSET_PREFIX)) return null;
  return (
    (await readFromAnyCacheIfAvailable(
      new Request(new URL(pathname, self.location.origin)),
    )) ?? null
  );
}

async function cleanupOldCaches() {
  const inUse = await buildsStillInUseIfKnown();
  if (inUse == null) return;
  const cacheNames = await readCacheNamesIfAvailable();
  await Promise.all(
    cacheNames
      .filter(
        (name) =>
          name.startsWith(CACHE_PREFIX) &&
          !inUse.has(name.slice(CACHE_PREFIX.length)),
      )
      .map(deleteCacheIfPossible),
  );
}

async function readCacheNamesIfAvailable() {
  try {
    return await caches.keys();
  } catch {
    return [];
  }
}

async function deleteCacheIfPossible(name) {
  try {
    await caches.delete(name);
  } catch {}
}

const DISCOVERABLE_TEXT_PATH_PATTERN = /(?:\/|\.(?:html?|css|m?js|txt))$/i;

function isDiscoverableText(pathname) {
  return DISCOVERABLE_TEXT_PATH_PATTERN.test(pathname);
}

function samePathKey(pathname) {
  return pathname
    .split("/")
    .map((segment) => {
      try {
        return decodeURIComponent(segment);
      } catch {
        return segment;
      }
    })
    .join("/");
}

async function cacheAliasPathnames(cache, aliasPathnames) {
  for (const [cachedPathname, aliasPathname] of aliasPathnames) {
    const cached = await cache.match(
      new Request(new URL(cachedPathname, self.location.origin)),
    );
    if (cached == null) continue;
    await cache.put(
      new Request(new URL(aliasPathname, self.location.origin)),
      cached,
    );
  }
}

function discoverSameOriginAssets(text, baseUrl) {
  const assets = new Set();
  const patterns = [
    /(?:src|href)=["']([^"']+)["']/g,
    /url\(["']?([^"')]+)["']?\)/g,
    /["'](\/_next\/static\/[^"']+)["']/g,
    /["'](\/(?:icons|images)\/[^"']+)["']/g,
  ];

  for (const pattern of patterns) {
    for (const match of text.matchAll(pattern)) {
      tryAddAsset(assets, match[1], baseUrl);
    }
  }
  for (const match of text.matchAll(/["'](static\/chunks\/[^"']+)["']/g)) {
    tryAddAsset(assets, `${NEXT_ASSET_PREFIX}${match[1]}`, baseUrl);
  }
  return assets;
}

function isSourceCodeFragment(value) {
  return value.includes("\\") || value.includes("${");
}

function tryAddAsset(assets, value, baseUrl) {
  if (value == null || value.startsWith("data:")) return;
  if (isSourceCodeFragment(value)) return;
  let url;
  try {
    url = new URL(value, baseUrl);
  } catch {
    return;
  }
  if (url.origin !== self.location.origin) return;
  if (!isPrecacheAsset(url.pathname)) return;
  assets.add(url.pathname);
}

function isPrecacheAsset(pathname) {
  return (
    pathname.startsWith("/_next/static/") ||
    pathname.startsWith("/icons/") ||
    pathname.startsWith("/images/") ||
    pathname === "/favicon.ico" ||
    pathname === "/apple-icon.png" ||
    pathname === "/icon.svg" ||
    pathname === "/manifest.json"
  );
}

async function serveStaticAsset(request) {
  const response = await cacheFirst(request);
  return isWorkerScriptRequest(request)
    ? withoutResponseUrl(response)
    : response;
}

function isWorkerScriptRequest(request) {
  return (
    request.destination === "worker" || request.destination === "sharedworker"
  );
}

function withoutResponseUrl(response) {
  return new Response(response.body, {
    status: response.status,
    statusText: response.statusText,
    headers: response.headers,
  });
}

async function cacheFirst(request) {
  const cached =
    (await readFromCurrentCacheIfAvailable(request)) ??
    (new URL(request.url).pathname.startsWith(UNCHANGING_ASSET_PREFIX)
      ? await readFromAnyCacheIfAvailable(request)
      : null);
  if (cached) return cached;
  const response = await fetch(request);
  if (response.ok) {
    await cacheResponseIfPossible(request, response);
  }
  return response;
}

async function networkFirst(request) {
  let networkFailure = null;
  let serverFailureResponse = null;
  try {
    const response = await fetch(request);
    if (response.ok) {
      await cacheResponseIfPossible(request, response);
      return response;
    }
    if (response.status < 500) return response;
    serverFailureResponse = response;
  } catch (error) {
    networkFailure = error;
  }
  const cached =
    (await readPageIfAvailable(request, readFromCurrentCacheIfAvailable)) ??
    (await readPageIfAvailable(request, readFromAnyCacheIfAvailable));
  if (cached) return cached;
  if (serverFailureResponse != null) return serverFailureResponse;
  if (request.mode === "navigate") {
    const notFound =
      (await readFromCurrentCacheIfAvailable(NOT_FOUND_PAGE)) ??
      (await readFromAnyCacheIfAvailable(NOT_FOUND_PAGE));
    if (notFound) {
      return new Response(notFound.body, {
        status: 404,
        headers: notFound.headers,
      });
    }
  }
  throw networkFailure;
}

async function readPageIfAvailable(request, read) {
  return (
    (await read(request)) ??
    (await readPageWithTrailingSlashIfAvailable(request, read))
  );
}

async function readPageWithTrailingSlashIfAvailable(request, read) {
  const url = new URL(request.url);
  if (
    url.pathname.endsWith("/") ||
    PATH_WITH_FILE_EXTENSION_PATTERN.test(url.pathname)
  ) {
    return null;
  }
  url.pathname = `${url.pathname}/`;
  return read(new Request(url.href));
}

async function readFromCurrentCacheIfAvailable(request) {
  return readFromBuildCacheIfAvailable(version, request);
}

async function readFromBuildCacheIfAvailable(build, request) {
  const name = `${CACHE_PREFIX}${build}`;
  try {
    if (!(await caches.has(name))) return null;
    const cache = await caches.open(name);
    return (await cache.match(request, { ignoreSearch: true })) ?? null;
  } catch {
    return null;
  }
}

async function readFromAnyCacheIfAvailable(request) {
  try {
    return await caches.match(request, { ignoreSearch: true });
  } catch {
    return null;
  }
}

async function cacheResponseIfPossible(request, response) {
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
  } catch {}
}
