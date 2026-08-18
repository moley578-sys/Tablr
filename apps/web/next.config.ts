import type { NextConfig } from "next";
import path from "node:path";

// npm workspaces hoist `next` to the repo root. Pinning the tracing root to
// apps/web omits `next/dist/compiled/source-map` from Vercel serverless
// bundles and 500s every dynamic route. Trace from the repo root, but skip
// the local engine tree so Windows builds stay fast.
const repoRoot = path.join(__dirname, "../..");

const nextConfig: NextConfig = {
  outputFileTracingRoot: repoRoot,
  outputFileTracingIncludes: {
    "*": [
      "node_modules/next/dist/compiled/source-map/**/*",
      "apps/web/node_modules/next/dist/compiled/source-map/**/*",
    ],
  },
  outputFileTracingExcludes: {
    "*": [
      "Web-design-main/**/*",
      "apps/engine/**/*",
      "graphic-whisper-play/**/*",
    ],
  },
  async rewrites() {
    return {
      // Serve public previews from the API route, not the App Router page tree.
      // Colocating a route.ts under /projects/[id] makes Next treat the URL as a
      // page and client-nav/prefetch /_next/data/.../preview.json, which 500s.
      beforeFiles: [
        {
          source: "/projects/:id/preview",
          destination: "/api/projects/:id/preview",
        },
        {
          source: "/projects/:id/preview/",
          destination: "/api/projects/:id/preview",
        },
        {
          source: "/projects/:id/preview/:path*",
          destination: "/api/projects/:id/preview/:path*",
        },
      ],
    };
  },
};

export default nextConfig;
