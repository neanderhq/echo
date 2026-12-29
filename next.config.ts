import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  agentRules: false,
  outputFileTracingRoot: process.cwd(),
  // Nothing may be shown inside another website. proxy.ts opens /embed to the websites a client lists.
  headers: async () => [{ source: "/((?!embed/).*)", headers: [
    { key: "Content-Security-Policy", value: "frame-ancestors 'none'" }, { key: "X-Frame-Options", value: "DENY" },
  ] }],
  // The shared runtime preloads an adapter that patches the native Scheduler client.
  serverExternalPackages: ["@aws-sdk/client-scheduler"],
};

export default config;
