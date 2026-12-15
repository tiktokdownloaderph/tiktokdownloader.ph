import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  output: "export",
  experimental: { inlineCss: true, turbopackFileSystemCacheForDev: false },
  trailingSlash: false,
  images: { unoptimized: true, qualities: [50, 60, 75] },
};

export default nextConfig;
