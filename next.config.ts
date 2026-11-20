import type { NextConfig } from "next";

const config: NextConfig = {
  serverExternalPackages: ["sharp", "@libsql/client", "libsql", "bullmq", "ioredis", "fontkit", "pdfjs-dist"],
};

export default config;
