import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Lets two dev servers run at the same time.
  distDir: process.env.NEXT_DIST_DIR ?? ".next",
  // Keeps the dev badge out of screen recordings of the demo.
  devIndicators: false,
  cacheComponents: true,
  partialPrefetching: true,
  turbopack: {
    rules: {
      "*.css": {
        loaders: ["@tailwindcss/turbopack"],
        as: "*.css",
      },
    },
  },
};

export default nextConfig;
