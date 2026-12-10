import type { NextConfig } from 'next';

const config: NextConfig = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Verification documents are uploaded through a server action (5 MB each, plus the multipart wrapping).
  experimental: { serverActions: { bodySizeLimit: '6mb' } },
};

export default config;
