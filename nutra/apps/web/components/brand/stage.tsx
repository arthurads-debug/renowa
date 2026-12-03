import { NutraLogo } from './logo';
import { NutraScene } from '@/components/three/nutra-scene';

/** Tela cheia escura com a cena 3D ao fundo, usada fora da área logada. */
export function Stage({ children, scene = true }: { children: React.ReactNode; scene?: boolean }) {
  return (
    <main className="grain relative isolate flex min-h-screen flex-col overflow-hidden bg-forest-950 text-white">
      <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
        <div className="absolute -left-[25%] -top-[35%] h-[90vmax] w-[90vmax] animate-aurora rounded-full bg-[radial-gradient(circle,rgba(68,144,79,.5),transparent_60%)] blur-3xl" />
        <div className="absolute -bottom-[45%] -right-[25%] h-[80vmax] w-[80vmax] animate-aurora rounded-full bg-[radial-gradient(circle,rgba(207,245,168,.18),transparent_60%)] blur-3xl [animation-delay:-11s]" />
      </div>
      {scene && <div className="absolute inset-0 -z-[5] opacity-60"><NutraScene variant="hero" /></div>}
      <header className="reveal p-6 sm:p-10"><NutraLogo onDark size={40} /></header>
      <div className="flex flex-1 items-center justify-center px-6 pb-16">{children}</div>
    </main>
  );
}
