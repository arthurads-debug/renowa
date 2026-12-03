import type { NextConfig } from 'next';

const securityHeaders = [
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'same-origin' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains' },
];

const config: NextConfig = {
  basePath: '/nutra',
  // O servidor de desenvolvimento usa outra pasta (.next-dev): assim `npm run build` (checagens, e2e)
  // não sobrescreve os arquivos do dev em execução, o que derrubava a tela de login com erro 500.
  distDir: process.env.NEXT_DIST_DIR || '.next',
  poweredByHeader: false,
  reactStrictMode: true,
  transpilePackages: ['@nutra/shared', '@nutra/domain', '@nutra/database', '@nutra/validation', '@nutra/integrations', '@nutra/events', '@nutra/automation-engine'],
  serverExternalPackages: ['pg'],
  // Em produção o Nutra é servido via rewrite de renowa-theta.vercel.app/nutra: o Origin do navegador
  // difere do host interno do projeto, e o Next recusaria as Server Actions sem esta lista.
  experimental: { serverActions: { allowedOrigins: ['renowa-theta.vercel.app'] } },
  eslint: { ignoreDuringBuilds: true }, // lint roda na raiz (npm run lint)
  async headers() { return [{ source: '/:path*', headers: securityHeaders }]; },
};
export default config;
