import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["sharp", "@libsql/client", "libsql", "bullmq", "ioredis", "fontkit"],
};

export default config;
