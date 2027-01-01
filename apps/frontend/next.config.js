/** @type {import('next').NextConfig} */
const nextConfig = {
  // image optimization is not used, and its open address has known vulnerabilities
  images: { unoptimized: true },
  poweredByHeader: false,
  // the same for every answer; Content-Security-Policy is in proxy.ts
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
    {
      // Wallets, orders and login cookies: no browser or proxy on the way may keep a
      // copy. Next.js itself does this only for pages
      source: '/api/:path*',
      headers: [{ key: 'Cache-Control', value: 'no-store' }],
    },
  ],
};
module.exports = nextConfig;
