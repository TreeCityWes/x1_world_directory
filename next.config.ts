import type { NextConfig } from "next";

const isDev = process.env.NODE_ENV === "development";

const mainnetMode = process.env.OMB_MAINNET_MODE;
const gameRpc = mainnetMode === "live" || mainnetMode === "recover"
  ? "https://rpc.testnet.x1.xyz https://rpc.mainnet.x1.xyz"
  : "https://rpc.testnet.x1.xyz";
const contentSecurityPolicy = (rpc: string, game = false) => [
  "default-src 'self'",
  `script-src 'self'${game && !isDev ? "" : " 'unsafe-inline'"} 'wasm-unsafe-eval'${isDev ? " 'unsafe-eval'" : ""}`,
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data: blob:",
  "font-src 'self' data:",
  `connect-src 'self' blob: ${rpc}${isDev ? " ws:" : ""}`,
  "worker-src 'self' blob:",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  ...(isDev ? [] : ["upgrade-insecure-requests"]),
].join("; ");

const securityHeaders = [
  { key: "Content-Security-Policy", value: contentSecurityPolicy("https://rpc.mainnet.x1.xyz") },
  { key: "X-Frame-Options", value: "DENY" },
  { key: "X-Content-Type-Options", value: "nosniff" },
  { key: "Referrer-Policy", value: "strict-origin-when-cross-origin" },
  {
    key: "Permissions-Policy",
    value: "camera=(), microphone=(), geolocation=(), payment=(), usb=(), browsing-topics=()",
  },
  ...(isDev
    ? []
    : [
        {
          key: "Strict-Transport-Security",
          value: "max-age=63072000; includeSubDomains; preload",
        },
      ]),
];

const nextConfig: NextConfig = {
  poweredByHeader: false,
  async rewrites() {
    return [{ source: "/one-more-block", destination: "/one-more-block/index.html" }];
  },
  async headers() {
    return [
      { source: "/(.*)", headers: securityHeaders },
      {
        source: "/one-more-block/:path*",
        headers: [{ key: "Content-Security-Policy", value: contentSecurityPolicy(gameRpc, true) }],
      },
      {
        source: "/one-more-block/release.json",
        headers: [{ key: "Cache-Control", value: "no-store" }],
      },
    ];
  },
};

export default nextConfig;
