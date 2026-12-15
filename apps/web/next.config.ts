import type { NextConfig } from 'next';

const nextConfig: NextConfig = {
  transpilePackages: ['@ess/shared'],
  poweredByHeader: false,
};

export default nextConfig;
