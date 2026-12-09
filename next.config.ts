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
  outputFileTracingIncludes: {
    "/**": [
      // Read from disk by the social preview images (src/lib/og.tsx).
      "./assets/fonts/*.woff",
      "./assets/fonts/*.ttf",
      // "Find my photos" (lib/faces): the models with their licences (MIT and Apache 2.0
      // ask for them to go along), and the worker that runs them with onnxruntime's
      // WebAssembly build. Loaded from disk, never bundled: unlisted, the standalone
      // build wouldn't carry them.
      "./assets/faces/*",
      "./src/lib/faces/worker.mjs",
      "./node_modules/onnxruntime-web/package.json",
      "./node_modules/onnxruntime-web/dist/ort.wasm.bundle.min.mjs",
      // Loaded by the bundle above under Node.js (in browsers it is inlined).
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.mjs",
      "./node_modules/onnxruntime-web/dist/ort-wasm-simd-threaded.wasm",
    ],
  },
  outputFileTracingExcludes: { "*": ["data/**", "media/**", "tests/**"] },
  // The home page's screenshots are encoded already (scripts/brand/home-shots.mjs):
  // emitted as they are, under a hashed name, rather than through the image pipeline.
  turbopack: {
    rules: {
      "*.{avif,webp}": { condition: { path: /src[\\/]components[\\/]home[\\/]shots[\\/]/ }, type: "asset" },
    },
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
