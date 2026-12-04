import type { NextConfig } from "next";

const BUILD_ID = process.env.NEXT_PUBLIC_BUILD_ID ?? String(Date.now());

const nextConfig: NextConfig = {
  agentRules: false,
  allowedDevOrigins: ["127.0.0.1"],
  devIndicators: false,
  generateBuildId: () => BUILD_ID,
  output: "export",
  images: {
    unoptimized: true,
  },
  trailingSlash: true,
  env: {
    NEXT_PUBLIC_BUILD_ID: BUILD_ID,
  },
  turbopack: {
    resolveAlias: {
      "./sqlite3-worker1.mjs": false,
    },
  },
};

export default nextConfig;
