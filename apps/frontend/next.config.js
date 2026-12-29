/** @type {import('next').NextConfig} */
const nextConfig = {
  // image optimization is not used, and its open address has known vulnerabilities
  images: { unoptimized: true },
  poweredByHeader: false,
  // the same for every answer; Content-Security-Policy is in middleware.ts
  headers: async () => [
    {
      source: '/:path*',
      headers: [
        { key: 'X-Frame-Options', value: 'DENY' },
        { key: 'X-Content-Type-Options', value: 'nosniff' },
        { key: 'Referrer-Policy', value: 'same-origin' },
        { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
      ],
    },
  ],
};
module.exports = nextConfig;
