/** @type {import('next').NextConfig} */
// image optimization is not used, and its open address has known vulnerabilities
const nextConfig = { images: { unoptimized: true } };
module.exports = nextConfig;
