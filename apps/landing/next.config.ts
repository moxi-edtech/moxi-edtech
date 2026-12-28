import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      // www.klasse.ao é tratado em middleware.ts, que conserva a query string.
      ...["admissoes", "ativar-acesso", "influencers"].map(segment => ({
        source: `/${segment}/:path*`,
        destination: `https://app.klasse.ao/${segment}/:path*`,
        permanent: false,
      })),
    ]
  },
}

export default nextConfig
