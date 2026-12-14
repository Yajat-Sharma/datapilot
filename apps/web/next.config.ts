import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV !== "production";

/** Origin of a URL from the environment, or null if it isn't set or isn't a URL. */
function originOf(value: string | undefined): string | null {
  if (!value?.trim()) return null;
  try {
    return new URL(value.trim()).origin;
  } catch {
    return null;
  }
}

// The page only talks to its own site, the DataPilot API and (when accounts are on) Supabase.
// Without NEXT_PUBLIC_API_URL the local API may be reached as 127.0.0.1 or localhost; allow both.
const apiOrigins = originOf(process.env.NEXT_PUBLIC_API_URL)
  ? [originOf(process.env.NEXT_PUBLIC_API_URL)]
  : ["http://127.0.0.1:8000", "http://localhost:8000"];
const connectSources = [
  "'self'",
  ...apiOrigins,
  originOf(process.env.NEXT_PUBLIC_SUPABASE_URL),
].filter(Boolean);

const contentSecurityPolicy = [
  "default-src 'self'",
  // Next.js and the theme script in layout.tsx use inline scripts; dev mode also needs eval.
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src ${connectSources.join(" ")}${isDev ? " ws: wss:" : ""}`,
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  { key: "Permissions-Policy", value: "camera=(), microphone=(), geolocation=(), payment=()" },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
};

export default nextConfig;
