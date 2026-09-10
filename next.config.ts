import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  experimental: {
    serverActions: {
      bodySizeLimit: '50mb',
    },
  },
  // Type checking runs locally (npx tsc --noEmit) before deploys;
  // doing it again inside `next build` OOMs the 2GB droplet.
  typescript: { ignoreBuildErrors: true },
};

export default nextConfig;
