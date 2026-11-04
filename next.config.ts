import type { NextConfig } from "next";

const developmentScriptPolicy = process.env.NODE_ENV === "production"
  ? "script-src 'self' 'unsafe-inline'"
  : "script-src 'self' 'unsafe-inline' 'unsafe-eval'";

const nextConfig: NextConfig = {
  devIndicators: false,
  // Next 16.3+ would otherwise rewrite the top of AGENTS.md on every
  // `next dev`; agent files are maintained by hand in this repository.
  agentRules: false,
  serverExternalPackages: ["better-sqlite3"],
  experimental: {
    webpackBuildWorker: false,
  },
  turbopack: {
    root: process.cwd(),
  },
  // These project-root patterns apply to server output-file traces only.
  // Keep the asset boundary on password-setting routes. The route keys are
  // URL globs, so unrelated server functions, including password sign-in,
  // do not receive the screening asset.
  outputFileTracingIncludes: {
    "/api/partner/admin/system-status": [
      "docs/FIREBASE-DATA-INVENTORY.md",
      "migrations/partner/*.sql",
      "scripts/partner-migration-manifest.mjs",
    ],
    "/api/partner/auth/signup": [
      "src/lib/partner/password-blocklist.sha256.bin",
      "src/lib/partner/password-blocklist.meta.json",
    ],
    "/api/partner/auth/password": [
      "src/lib/partner/password-blocklist.sha256.bin",
      "src/lib/partner/password-blocklist.meta.json",
    ],
    "/api/partner/auth/enroll": [
      "src/lib/partner/password-blocklist.sha256.bin",
      "src/lib/partner/password-blocklist.meta.json",
    ],
  },
  async headers() {
    const securityHeaders = [
      { key: "Content-Security-Policy", value: `default-src 'self'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'; object-src 'none'; img-src 'self' data: https:; font-src 'self' data:; style-src 'self' 'unsafe-inline'; ${developmentScriptPolicy}; connect-src 'self' https: wss:` },
      { key: "X-Frame-Options", value: "DENY" },
      { key: "X-Content-Type-Options", value: "nosniff" },
      { key: "Referrer-Policy", value: "no-referrer" },
      { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=()" },
    ];
    const privateHeaders = [
      { key: "Cache-Control", value: "private, no-store, max-age=0" },
      { key: "Pragma", value: "no-cache" },
    ];
    return [
      { source: "/:path*", headers: securityHeaders },
      { source: "/", headers: privateHeaders },
      { source: "/signin", headers: privateHeaders },
      { source: "/signup", headers: privateHeaders },
      { source: "/board", headers: privateHeaders },
      { source: "/me", headers: privateHeaders },
      { source: "/admin", headers: privateHeaders },
      { source: "/dispatch", headers: privateHeaders },
      { source: "/partner/:path*", headers: privateHeaders },
      { source: "/worship", headers: privateHeaders },
      { source: "/worship/:path*", headers: privateHeaders },
      { source: "/api/signups", headers: privateHeaders },
      { source: "/api/admin", headers: privateHeaders },
      { source: "/api/partner/:path*", headers: privateHeaders },
      { source: "/api/worship/:path*", headers: privateHeaders },
      { source: "/api/internal/:path*", headers: privateHeaders },
    ];
  },
};

export default nextConfig;
