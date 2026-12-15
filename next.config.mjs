/** @type {import('next').NextConfig} */

const isDev = process.env.NODE_ENV !== "production";

// Content-Security-Policy. 'unsafe-inline' is needed for Next's injected styles
// and bootstrap scripts; 'unsafe-eval' + ws: are dev-only (Turbopack/HMR).
const csp = [
  "default-src 'self'",
  "img-src 'self' data: blob:",
  "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
  `script-src 'self' 'unsafe-inline'${isDev ? " 'unsafe-eval'" : ""}`,
  "font-src 'self' data: https://fonts.gstatic.com",
  `connect-src 'self'${isDev ? " ws:" : ""}`,
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: csp },
  // HSTS: force HTTPS for 2 years (ignored by browsers on http/localhost).
  { key: "Strict-Transport-Security", value: "max-age=63072000; includeSubDomains; preload" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "X-Frame-Options", value: "DENY" },
  // Secure links can carry tokens in the URL - never leak them via Referer.
  { key: "Referrer-Policy", value: "no-referrer" },
  // Allow the mic on our own origin (voice notes on the worklist); camera and
  // geolocation stay fully disabled.
  { key: "Permissions-Policy", value: "camera=(), microphone=(self), geolocation=()" },
];

const nextConfig = {
  reactStrictMode: true,
  // pdf-parse (and its pdfjs dependency) must run as a real Node module, not be
  // bundled — bundling breaks its worker/module resolution on the server.
  serverExternalPackages: ["pdf-parse"],
  // The invoice-email route reads public/tifec-mark.png from disk to stamp the
  // logo on the emailed PDF. Vercel doesn't bundle public/ into a function by
  // default, so trace the file into any billing route that generates a PDF.
  outputFileTracingIncludes: {
    "/api/billing/**": ["./public/tifec-mark.png", "./public/tifec-logo.png", "./public/cms1500-0805.jpg"],
  },
  // Pin the workspace root so Next doesn't get confused by other lockfiles
  // that may exist higher up in the home directory.
  turbopack: {
    root: import.meta.dirname,
  },
  async headers() {
    return [{ source: "/:path*", headers: securityHeaders }];
  },
  async redirects() {
    // Intuitive-guess / old-bookmark URLs that real users (esp. the biller) hit,
    // landing on a 404. Send each to the page it's actually looking for. These
    // show up in /admin "Reported issues" as auto-reported broken links.
    return [
      { source: "/clients", destination: "/billing/clients", permanent: false },
      // The biller's nav labels this "Billing queue" but the page is /billing/payments.
      { source: "/billing/queue", destination: "/billing/payments", permanent: false },
      { source: "/billing/today", destination: "/today", permanent: false },
      // The in-app handbook/guide (role-aware) lives at /billing/guide.
      { source: "/billing/biller/handbook", destination: "/billing/guide", permanent: false },
      { source: "/billing/handbook", destination: "/billing/guide", permanent: false },
      // "Rates"/settings → Setup, where the biller's "My rates" section lives.
      { source: "/settings/rates", destination: "/billing/config", permanent: false },
      { source: "/settings", destination: "/billing/config", permanent: false },
    ];
  },
};

export default nextConfig;
