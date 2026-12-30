import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  agentRules: false,
  outputFileTracingRoot: process.cwd(),
  // Any website may show the public pages named here. The team app, sign-in and everything else refuse. proxy.ts decides for /embed.
  headers: async () => [{ source: "/((?!embed/|w/[a-z0-9-]+(?:/(?:roadmap|changelog(?:/[^/%]+)?|post/[^/%]+|board/[^/%]+))?/?$).*)", headers: [
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "X-Frame-Options", value: "DENY" },
  ] }],
  // The shared runtime preloads an adapter that patches the native Scheduler client.
  serverExternalPackages: ["@aws-sdk/client-scheduler"],
};

export default config;
