import type { NextConfig } from "next";

const config: NextConfig = {
  // A second dev server in the same folder (another session) gets its own build folder: NEXT_DIST_DIR=.next-<name>
  ...(process.env.NEXT_DIST_DIR ? { distDir: process.env.NEXT_DIST_DIR } : {}),
  serverExternalPackages: ["sharp", "@libsql/client", "libsql", "bullmq", "ioredis", "fontkit", "pdfjs-dist"],
};

export default config;
