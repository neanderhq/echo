import type { NextConfig } from "next";

const config: NextConfig = {
  output: "standalone",
  agentRules: false,
  outputFileTracingRoot: process.cwd(),
  // The shared runtime preloads an adapter that patches the native Scheduler client.
  serverExternalPackages: ["@aws-sdk/client-scheduler"],
};

export default config;
