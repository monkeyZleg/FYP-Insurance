import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Hide the floating Next.js "N" badge in dev; build and runtime errors still show.
  devIndicators: false,
  // Sign-up now lives on the login page; keep old /register links working.
  async redirects() {
    return [{ source: "/register", destination: "/login?mode=register", permanent: false }];
  },
};

export default nextConfig;
