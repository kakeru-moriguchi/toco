/** @type {import('next').NextConfig} */
const nextConfig = {
  reactStrictMode: true,
  outputFileTracingIncludes: {
    '/api/admin/schedule/pdf': ['./assets/fonts/MPLUS1p-Regular.ttf'],
  },
  experimental: {
    webpackBuildWorker: false,
  },
};

export default nextConfig;
