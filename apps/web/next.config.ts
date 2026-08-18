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
      // Outreach URL must resolve even if a nested catch-all is missed.
      fallback: [
        {
          source: "/projects/:id/preview",
          destination: "/api/projects/:id/preview/index.html",
        },
        {
          source: "/projects/:id/preview/",
          destination: "/api/projects/:id/preview/index.html",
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
