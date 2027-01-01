// apps/web/next.config.ts
import path from 'path';
import { existsSync } from 'node:fs';
import { withSentryConfig } from "@sentry/nextjs";
import bundleAnalyzer from "@next/bundle-analyzer";

const appRoot = path.resolve(process.cwd(), "apps/web");
const configDir = typeof __dirname === "string" ? __dirname : existsSync(path.join(appRoot, "next.config.ts")) ? appRoot : process.cwd();
const LUCIDE_SOURCEMAP_STRIPPER = path.join(configDir, "loaders", "strip-lucide-sourcemap.cjs");
const IS_VERCEL = process.env.VERCEL === "1";

const REQUIRED_PUBLIC_ENV = ["NEXT_PUBLIC_SUPABASE_URL", "NEXT_PUBLIC_SUPABASE_ANON_KEY"];
const OPTIONAL_SERVER_ENV = ["SUPABASE_SERVICE_ROLE_KEY"];

function ensureSupabaseEnv() {
  const missingPublic = REQUIRED_PUBLIC_ENV.filter((name) => !process.env[name]);
  const missingServer = OPTIONAL_SERVER_ENV.filter((name) => !process.env[name]);

  const isStrict = process.env.CI === "true" || process.env.NODE_ENV === "production";

  if (missingPublic.length > 0) {
    const message = `Missing required Supabase environment variables: ${missingPublic.join(", ")}`;
    if (isStrict) {
      throw new Error(`[next.config] ${message}`);
    }
    console.warn(`[next.config] ${message}`);
  }

  if (missingServer.length > 0 && isStrict) {
    const message = `Missing optional Supabase server environment variables: ${missingServer.join(", ")}`;
    console.warn(`[next.config] ${message}. Server-side features that rely on these values may not function until they are configured.`);
  }
}

ensureSupabaseEnv();

/** @type {import('next').NextConfig} */
const nextConfig = {
  typedRoutes: false,
  transpilePackages: ["@moxi/auth-middleware", "@moxi/design-tokens", "@moxi/tenant-sdk"],
  async rewrites() {
    return [
      {
        source: "/escola/:id/operacoes/financeiro",
        destination: "/escola/:id/financeiro",
      },
      {
        source: "/escola/:id/operacoes/financeiro/dashboard",
        destination: "/escola/:id/financeiro",
      },
      {
        source: "/escola/:id/operacoes/financeiro/dashboards",
        destination: "/escola/:id/financeiro",
      },
      {
        source: "/escola/:id/operacoes/financeiro/:path*",
        destination: "/escola/:id/financeiro/:path*",
      },
    ];
  },
  async redirects() {
    return [
      // Compatibility for already distributed links; no legacy UI remains.
      { source: "/mudar-senha", destination: "/reset-password", permanent: false },
      {
        source: "/escola/:id/admin",
        destination: "/escola/:id/admin/dashboard",
        permanent: false,
      },
      {
        source: "/escola/:id/admin/operacoes-academicas/:path*",
        destination: "/escola/:id/operacoes/academico/:path*",
        permanent: false,
      },
      // Um só ecrã de preços e regras: os endereços antigos abrem Taxas e propinas.
      ...["admin", "operacoes"].flatMap((portal) => [
        { source: `/escola/:id/${portal}/configuracoes/financeiro`, destination: "/escola/:id/operacoes/financeiro/tabelas-mensalidade?view=descontos", permanent: false },
        { source: `/escola/:id/${portal}/configuracoes/mensalidades`, destination: "/escola/:id/operacoes/financeiro/tabelas-mensalidade", permanent: false },
      ]),
      { source: "/escola/:id/financeiro/configuracoes/precos", destination: "/escola/:id/financeiro/tabelas-mensalidade", permanent: false },
      { source: "/escola/:id/operacoes/financeiro/configuracoes/precos", destination: "/escola/:id/operacoes/financeiro/tabelas-mensalidade", permanent: false },
      { source: "/financeiro/configuracoes/precos", destination: "/financeiro/tabelas-mensalidade", permanent: false },
      // Um só ecrã de Cobranças e um só relatório de propinas.
      { source: "/escola/:id/financeiro/radar", destination: "/escola/:id/financeiro/cobrancas", permanent: false },
      { source: "/escola/:id/operacoes/financeiro/radar", destination: "/escola/:id/operacoes/financeiro/cobrancas", permanent: false },
      { source: "/escola/:id/operacoes/radar", destination: "/escola/:id/operacoes/financeiro/cobrancas", permanent: false },
      { source: "/escola/:id/secretaria/radar", destination: "/escola/:id/secretaria/propinas", permanent: false },
      ...["financeiro", "operacoes/financeiro"].flatMap((portal) => ["propinas", "fluxo-caixa", "pagamentos-status"].map((antigo) => (
        { source: `/escola/:id/${portal}/relatorios/${antigo}`, destination: `/escola/:id/${portal}/relatorios/mensal-escolar`, permanent: false }
      ))),
      ...["secretaria", "operacoes"].map((portal) => (
        { source: `/escola/:id/${portal}/relatorios/propinas`, destination: `/escola/:id/${portal}/relatorios/mensal-escolar`, permanent: false }
      )),
      { source: "/escola/:id/admin/relatorios", destination: "/escola/:id/operacoes/relatorios", permanent: false },
      ...[
        "alunos",
        "professores",
        "turmas",
        "avisos",
        "comunicacao",
        "documentos-oficiais",
        "configuracoes",
      ].map((segment) => ({
        source: `/escola/:id/admin/${segment}/:path*`,
        destination: `/escola/:id/operacoes/${segment}/:path*`,
        permanent: false,
      })),
    ];
  },
  async headers() {
    return [
      {
        source: "/reset-password",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: "/api/auth/password-rotation",
        headers: [
          { key: "Referrer-Policy", value: "no-referrer" },
          { key: "Cache-Control", value: "private, no-store" },
          { key: "X-Robots-Tag", value: "noindex, nofollow" },
        ],
      },
      {
        source: '/onboarding/acompanhar/:token',
        headers: [
          { key: 'Referrer-Policy', value: 'no-referrer' },
          { key: 'Cache-Control', value: 'private, no-store' },
          { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
        ],
      },
      {
        source: '/.well-known/apple-app-site-association',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/json',
          },
        ],
      },
      {
        source: '/.well-known/assetlinks.json',
        headers: [
          {
            key: 'Content-Type',
            value: 'application/json',
          },
        ],
      },
    ];
  },
  
  // Suas configurações existentes
  outputFileTracingRoot: path.join(configDir, "../.."),
  outputFileTracingIncludes: {
    "/api/escola/*/provas": ["./public/insignia_med.png"],
    "/api/escola/*/provas/print": ["./public/insignia_med.png"],
  },
  eslint: {
    ignoreDuringBuilds: true,
  },
  typescript: {
    // Vercel hobby/pro container is OOM-ing during Next's integrated type-check step.
    // Keep strict type-checking in CI/local via `pnpm -C apps/web typecheck`.
    ignoreBuildErrors: IS_VERCEL,
  },
  turbopack: {
    rules: {
      '*.svg': {
        loaders: ['@svgr/webpack'],
        as: '*.js',
      },
    },
  },
  webpack: (config) => {
    config.module.rules.push({
      test: /node_modules[\\/]+lucide-react[\\/]dist[\\/]esm[\\/].*\.js$/,
      use: [
        {
          loader: LUCIDE_SOURCEMAP_STRIPPER,
        },
      ],
    });

    return config;
  },
};

const withBundleAnalyzer = bundleAnalyzer({
  enabled: process.env.ANALYZE === "true",
});

// Export final configuration with bundle analyzer and Sentry
const finalConfig = withBundleAnalyzer(nextConfig);

const isSentryEnabled = !!process.env.SENTRY_AUTH_TOKEN;

export default isSentryEnabled
  ? withSentryConfig(finalConfig, {
      // Sentry SDK options
      org: process.env.SENTRY_ORG,
      project: process.env.SENTRY_PROJECT,
      silent: !process.env.CI,
      widenClientFileUpload: true,
      hideSourceMaps: true,
    })
  : finalConfig;
