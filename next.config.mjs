/** @type {import('next').NextConfig} */
const config = {
  reactStrictMode: true,
  poweredByHeader: false,
  // Vigilode is JavaScript only: pages are .jsx, shared code is .js. TypeScript files are not picked up.
  pageExtensions: ['jsx', 'js'],
  devIndicators: false,
};

export default config;
