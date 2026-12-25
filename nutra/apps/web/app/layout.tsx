import type { Metadata, Viewport } from 'next';
import { Archivo, JetBrains_Mono } from 'next/font/google';
import './globals.css';
import { ThemeCss } from '@/components/ui/theme-css';

const archivo = Archivo({ subsets: ['latin'], axes: ['wdth'], variable: '--font-archivo', display: 'swap' });
const mono = JetBrains_Mono({ subsets: ['latin'], variable: '--font-mono', display: 'swap' });

export const metadata: Metadata = {
  title: { default: 'Renowa Nutra', template: '%s · Renowa Nutra' },
  description: 'Gestão operacional Pay After',
  robots: { index: false, follow: false },
  appleWebApp: { capable: true, title: 'Nutra', statusBarStyle: 'black-translucent' },
  icons: { apple: '/nutra/pwa-icon/180' },
};
export const viewport: Viewport = { themeColor: '#132B24', viewportFit: 'cover' };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="pt-BR" className={`${archivo.variable} ${mono.variable}`} suppressHydrationWarning>
      <head><ThemeCss /></head>
      <body className="min-h-screen">{children}</body>
    </html>
  );
}
