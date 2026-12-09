import type { NextConfig } from "next";

const securityHeaders = [
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "Referrer-Policy", value: "same-origin" },
  // The guest page needs the camera; nothing else does.
  { key: "Permissions-Policy", value: "camera=(self), microphone=(self), geolocation=()" },
];

const nextConfig: NextConfig = {
  output: "standalone",
  // A production build next to a running `next dev` would replace files under it:
  // the e2e suite builds into its own folder (scripts/start.mjs reads the same variable).
  distDir: process.env.GUESTROLL_BUILD_DIR || ".next",
  poweredByHeader: false,
  agentRules: false,
  devIndicators: false,
  // `next dev` refuses its scripts to any other host than localhost: list the
  // addresses a phone on the same network uses (e.g. 192.168.1.20), comma-separated.
  allowedDevOrigins: (process.env.DEV_ALLOWED_ORIGINS ?? "").split(",").map((s) => s.trim()).filter(Boolean),
  // Native modules must stay out of the bundle so the standalone build ships their binaries.
  serverExternalPackages: ["better-sqlite3", "sharp", "heic-decode", "pdfkit"],
  // The local data folder holds photos and the session secret: never ship it in a build.
  // Read from disk by the social preview images (src/lib/og.tsx).
  outputFileTracingIncludes: { "/**": ["./assets/fonts/*.woff", "./assets/fonts/*.ttf"] },
  outputFileTracingExcludes: { "*": ["data/**", "media/**", "tests/**"] },
  // The home page's screenshots are encoded already (scripts/brand/home-shots.mjs):
  // emitted as they are, under a hashed name, rather than through the image pipeline.
  turbopack: {
    rules: {
      "*.{avif,webp}": { condition: { path: /src[\\/]components[\\/]home[\\/]shots[\\/]/ }, type: "asset" },
    },
  },
  async headers() {
    return [
      { source: "/:path*", headers: securityHeaders },
      // The custom guest page's fonts: versioned names (lib/guestPage/fonts.ts), so a year-long cache is safe.
      { source: "/fonts/page/:file*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] },
    ];
  },
};

export default nextConfig;
