import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  serverExternalPackages: ["pg"],
  outputFileTracingRoot: import.meta.dirname,
  experimental: {
    // Photos de visage et imports CSV via les Server Actions
    serverActions: { bodySizeLimit: "8mb" },
  },
};

export default nextConfig;
