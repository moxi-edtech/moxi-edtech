import type { NextConfig } from 'next'

const nextConfig: NextConfig = {
  reactStrictMode: true,
  async redirects() {
    return [
      { source: "/:path*", has: [{ type: "host", value: "www.klasse.ao" }], destination: "https://klasse.ao/:path*", permanent: true },
      ...["admissoes", "ativar-acesso", "influencers"].map(segment => ({
        source: `/${segment}/:path*`,
        destination: `https://app.klasse.ao/${segment}/:path*`,
        permanent: false,
      })),
    ]
  },
}

export default nextConfig
