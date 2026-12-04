#!/usr/bin/env node

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { fileURLToPath } from "node:url";
import path from "node:path";

const ORIGIN = "https://openkk.invalid";
const JAVASCRIPT_CONTENT_TYPES = ["text/javascript", "application/javascript"];
const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".css": "text/css",
  ".txt": "text/plain; charset=utf-8",
  ".json": "application/json",
  ".wasm": "application/wasm",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
};
const CHUNK_REFERENCE_PATTERN =
  /["'](?:\/_next\/)?(static\/(?:chunks|media)\/[^"'?#]+)["']/g;
const CSS_URL_PATTERN = /url\(\s*["']?([^"')]+?)["']?\s*\)/g;
const BUNDLES = ["original"];

const rootDirectory = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);

function filesUnder(directory) {
  return readdirSync(directory).flatMap((name) => {
    const fullPath = path.join(directory, name);
    return statSync(fullPath).isDirectory() ? filesUnder(fullPath) : [fullPath];
  });
}

function contentTypeOf(file, javascriptContentType) {
  const extension = path.extname(file);
  if (extension === ".js" || extension === ".mjs") return javascriptContentType;
  return CONTENT_TYPES[extension] ?? "application/octet-stream";
}

function serve(outDirectory, pathname, javascriptContentType) {
  const relative = decodeURIComponent(pathname).replace(/^\/+/, "");
  const candidates = pathname.endsWith("/")
    ? [path.join(outDirectory, relative, "index.html")]
    : [
        path.join(outDirectory, relative),
        path.join(outDirectory, relative, "index.html"),
      ];
  for (const candidate of candidates) {
    if (existsSync(candidate) && statSync(candidate).isFile()) {
      return new Response(readFileSync(candidate), {
        status: 200,
        headers: {
          "Content-Type": contentTypeOf(candidate, javascriptContentType),
        },
      });
    }
  }
  return new Response("not found", { status: 404 });
}

async function runPrecache(bundle, outDirectory, javascriptContentType) {
  const source = readFileSync(
    path.join(rootDirectory, "packages", `bundle-${bundle}`, "public", "sw.js"),
    "utf8",
  );
  const cached = new Set();
  const cache = {
    put: async (request) => {
      cached.add(new URL(request.url).pathname);
    },
    match: async (request) =>
      cached.has(new URL(request.url).pathname) ? new Response("") : undefined,
  };
  const worker = new Function(
    "self",
    "caches",
    "fetch",
    "Request",
    "URL",
    `${source}\nreturn { precacheAppShell, routes: APP_SHELL_ROUTES };`,
  )(
    {
      location: { href: `${ORIGIN}/sw.js?v=check`, origin: ORIGIN },
      addEventListener: () => {},
      skipWaiting: () => {},
      clients: { claim: async () => {} },
    },
    { open: async () => cache, match: async () => undefined },
    async (request) =>
      serve(outDirectory, new URL(request.url).pathname, javascriptContentType),
    Request,
    URL,
  );
  await worker.precacheAppShell();
  return { cached, routes: worker.routes };
}

function filesTheAppStartsFrom(outDirectory, routes) {
  const routeFiles = routes.flatMap((route) => {
    const directory = path.join(outDirectory, route);
    return readdirSync(directory)
      .filter((name) => /\.(html|txt)$/.test(name))
      .map((name) => path.join(directory, name));
  });
  return [...routeFiles, ...filesUnder(path.join(outDirectory, "_next"))];
}

function requiredPathnames(bundle, outDirectory, routes) {
  const required = new Set();
  for (const file of filesTheAppStartsFrom(outDirectory, routes)) {
    if (![".js", ".html", ".txt", ".css"].includes(path.extname(file))) {
      continue;
    }
    const text = readFileSync(file, "utf8");
    for (const match of text.matchAll(CHUNK_REFERENCE_PATTERN)) {
      const pathname = `/_next/${match[1]}`;
      if (existsSync(path.join(outDirectory, pathname))) required.add(pathname);
    }
    if (path.extname(file) !== ".css") continue;
    const fileUrl = `${ORIGIN}/${path.relative(outDirectory, file).split(path.sep).join("/")}`;
    for (const match of text.matchAll(CSS_URL_PATTERN)) {
      const reference = match[1];
      if (reference == null || reference.startsWith("data:")) continue;
      const { origin, pathname } = new URL(reference, fileUrl);
      if (origin !== ORIGIN || !pathname.startsWith("/_next/")) continue;
      if (existsSync(path.join(outDirectory, pathname))) required.add(pathname);
    }
  }
  const publicDirectory = path.join(
    rootDirectory,
    "packages",
    `bundle-${bundle}`,
    "public",
  );
  for (const directory of ["icons", "images"]) {
    for (const name of readdirSync(path.join(publicDirectory, directory))) {
      if (!name.startsWith(".")) required.add(`/${directory}/${name}`);
    }
  }
  return required;
}

const outDirectoryOf = (bundle) =>
  path.join(rootDirectory, "packages", `bundle-${bundle}`, "out");
const unbuilt = BUNDLES.filter((bundle) => !existsSync(outDirectoryOf(bundle)));
if (unbuilt.length > 0) {
  throw new Error(
    `Not built: ${unbuilt.map((bundle) => `bundle-${bundle}`).join(", ")}. Run npm run build:apps first.`,
  );
}

const problems = [];
for (const bundle of BUNDLES) {
  const outDirectory = outDirectoryOf(bundle);
  for (const javascriptContentType of JAVASCRIPT_CONTENT_TYPES) {
    const { cached, routes } = await runPrecache(
      bundle,
      outDirectory,
      javascriptContentType,
    );
    const missing = [...requiredPathnames(bundle, outDirectory, routes)].filter(
      (pathname) => !cached.has(pathname),
    );
    if (missing.length > 0) {
      problems.push(
        `bundle-${bundle} (.js as ${javascriptContentType}): ${missing.sort().join(", ")}`,
      );
    }
  }
}

if (problems.length > 0) {
  throw new Error(
    `The service worker does not precache files the app needs offline:\n${problems.join("\n")}`,
  );
}
