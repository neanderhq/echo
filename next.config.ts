import type { NextConfig } from "next";
const config: NextConfig = { output: "standalone", agentRules: false, outputFileTracingRoot: process.cwd() };
export default config;
