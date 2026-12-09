import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Sign-up now lives on the login page; keep old /register links working.
  async redirects() {
    return [{ source: "/register", destination: "/login?mode=register", permanent: false }];
  },
};

export default nextConfig;
