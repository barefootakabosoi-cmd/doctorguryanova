/** @type {import('next').NextConfig} */
const nextConfig = {
  images: { unoptimized: true },
  outputFileTracingIncludes: {
    '/opengraph-image': [
      './src/assets/images/doctor-about.jpg',
      './src/assets/fonts/Lato-Regular.ttf',
      './src/assets/fonts/Lato-Bold.ttf',
    ],
  },
}
module.exports = nextConfig
