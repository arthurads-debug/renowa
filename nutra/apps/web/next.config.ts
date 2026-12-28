import { fileURLToPath } from 'node:url';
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
  // Correção do React para o erro #418 ao abrir as telas; sai quando o Nutra for para o Next 16
  webpack(cfg) {
    cfg.module.rules.push({
      test: /next[\\/]dist[\\/]compiled[\\/]react-dom[\\/]cjs[\\/]react-dom-client\.(production|development)\.js$/,
      loader: fileURLToPath(new URL('./react-hydration-fix.cjs', import.meta.url)),
    });
    return cfg;
  },
  async headers() { return [{ source: '/:path*', headers: securityHeaders }]; },
};
export default config;
