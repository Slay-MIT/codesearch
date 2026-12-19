import type { NextConfig } from "next";

const config: NextConfig = {
  // The Docker image sets NEXT_STANDALONE=true: `next build` then writes a self-contained server
  // (.next/standalone, with only the node_modules files it traces as needed), so the image needs no
  // `pnpm install`. Local builds keep the default output: standalone on Windows can need symlink
  // privileges, and `next start` (used by the browser test) does not serve standalone output.
  output: process.env.NEXT_STANDALONE === "true" ? "standalone" : undefined,
};

export default config;
