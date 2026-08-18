import type { NextConfig } from "next";
import path from "node:path";

// The workspace root also contains the huge engine (apps/engine is a junction
// into Web-design-main) and a monorepo lockfile. Left alone, Next walks up to
// c:\WebifyMain and traces that entire tree, which makes builds crawl on
// Windows. Pin the tracing root to this app so it stays local and fast.
// Dev speed comes from Turbopack (see the `dev` script).
const nextConfig: NextConfig = {
  outputFileTracingRoot: path.resolve(process.cwd()),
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
