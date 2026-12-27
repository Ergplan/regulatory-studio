import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["pg"],
  // lib/data.ts reads the snapshot with a computed path, so the tracer would pack every order PDF
  // (hundreds of MB) into each server function. PDFs are served as static files from public/pdf; keep them out.
  outputFileTracingExcludes: {
    "/**": ["public/pdf/**", "**/*.pdf"],
  },
  async rewrites() {
    return {
      // review.joulewise.tech is the review site: every path there is served by app/r (see that route).
      beforeFiles: [
        { source: "/", has: [{ type: "host", value: "review\\..*" }], destination: "/r" },
        { source: "/:path((?!r/|r$|review-api/|_next/).*)", has: [{ type: "host", value: "review\\..*" }], destination: "/r/:path" },
      ],
      afterFiles: [{ source: "/:path*.md", destination: "/md/:path*" }],
      fallback: [],
    };
  },
};

export default config;
