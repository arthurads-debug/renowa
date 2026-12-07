import type { MetadataRoute } from 'next';

// Instalar na tela de início: no iPhone/iPad, as notificações só funcionam no app adicionado à Tela de Início
// (iOS 16.4+, manifesto com display "standalone" — webkit.org/blog/13878).
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'Renowa Nutra', short_name: 'Nutra', description: 'Gestão operacional Pay After',
    id: '/nutra/', start_url: '/nutra/visao-geral', scope: '/nutra/', display: 'standalone',
    background_color: '#0E211B', theme_color: '#132B24', lang: 'pt-BR',
    icons: [
      { src: '/nutra/pwa-icon/192', sizes: '192x192', type: 'image/png' },
      { src: '/nutra/pwa-icon/512', sizes: '512x512', type: 'image/png' },
      { src: '/nutra/pwa-icon/512', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}
