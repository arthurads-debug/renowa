import { NutraLogo } from '@/components/brand/logo';
import { NutraScene } from '@/components/three/nutra-scene';
import { Icon } from '@/components/ui/icons';
import { AuthForms } from './forms';

export const metadata = { title: 'Entrar' };

const PILLARS = [
  { icon: 'shield', title: 'Permissões por cargo', text: '10 cargos, regras no servidor e no banco' },
  { icon: 'check', title: 'Auditoria encadeada', text: 'Cada alteração assinada por hash' },
  { icon: 'pulse', title: 'Eventos confiáveis', text: 'Outbox transacional e reprocessamento' },
];

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ erro?: string }> }) {
  const { erro } = await searchParams;
  return (
    <main className="grain relative isolate min-h-screen overflow-hidden bg-forest-950 text-white">
      <Backdrop />
      <div className="relative z-10 mx-auto grid min-h-screen max-w-[1400px] lg:grid-cols-[1.15fr_.85fr]">
        {/* Palco 3D */}
        <section className="relative flex min-h-[46vh] flex-col justify-between p-6 sm:p-10 lg:min-h-screen lg:p-14">
          <div aria-hidden className="pointer-events-none absolute inset-0 opacity-80"><NutraScene variant="hero" /></div>
          {/* Véu atrás do título: garante leitura sobre a cena */}
          <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_75%_55%_at_25%_72%,rgba(8,21,16,.92),rgba(8,21,16,.55)_55%,transparent_80%)]" />
          <div aria-hidden className="pointer-events-none absolute inset-x-0 bottom-0 h-3/5 bg-gradient-to-t from-forest-950 via-forest-950/70 to-transparent lg:h-2/5 lg:via-forest-950/40" />
          <div className="reveal relative"><NutraLogo onDark size={44} /></div>
          <div className="relative max-w-xl pt-40 lg:pt-0">
            <p className="reveal page-eyebrow !text-lime-300/80" style={{ '--i': 1 } as React.CSSProperties}>Gestão operacional Pay After</p>
            <h1 className="reveal mt-4 [filter:drop-shadow(0_2px_18px_rgba(8,21,16,.75))] text-[clamp(2.4rem,5.2vw,4.6rem)] font-extrabold leading-[.95] tracking-[-.03em]" style={{ '--i': 2, fontStretch: '118%' } as React.CSSProperties}>
              Cada pedido,<br /><span className="text-gradient">do clique ao caixa.</span>
            </h1>
            <ul className="mt-10 hidden gap-3 sm:grid sm:grid-cols-3">
              {PILLARS.map((p, i) => (
                <li key={p.title} className="reveal rounded-2xl border border-white/10 bg-white/[.04] p-4 backdrop-blur-md" style={{ '--i': 3 + i } as React.CSSProperties}>
                  <span className="grid h-8 w-8 place-items-center rounded-lg bg-lime-300/15 text-lime-300"><Icon name={p.icon} /></span>
                  <p className="mt-3 text-sm font-semibold">{p.title}</p>
                  <p className="mt-1 text-xs leading-relaxed text-white/50">{p.text}</p>
                </li>
              ))}
            </ul>
          </div>
        </section>

        {/* Formulário */}
        <section className="relative flex flex-col items-center justify-center gap-4 p-6 pb-14 sm:p-10">
          {erro === 'link' && <p role="alert" className="w-full max-w-[420px] rounded-xl bg-red-500/10 px-4 py-3 text-sm text-red-200">O link expirou ou já foi usado. Peça um novo em “Esqueci minha senha” (e abra-o neste mesmo navegador).</p>}
          <AuthForms />
        </section>
      </div>
    </main>
  );
}

function Backdrop() {
  return (
    <div aria-hidden className="pointer-events-none absolute inset-0 -z-10">
      <div className="absolute -left-[20%] top-[-30%] h-[90vmax] w-[90vmax] animate-aurora rounded-full bg-[radial-gradient(circle,rgba(68,144,79,.55),transparent_60%)] blur-3xl" />
      <div className="absolute -right-[25%] bottom-[-40%] h-[80vmax] w-[80vmax] animate-aurora rounded-full bg-[radial-gradient(circle,rgba(207,245,168,.22),transparent_60%)] blur-3xl [animation-delay:-11s]" />
      <div className="absolute inset-0 bg-[linear-gradient(rgba(207,245,168,.05)_1px,transparent_1px),linear-gradient(90deg,rgba(207,245,168,.05)_1px,transparent_1px)] bg-[size:64px_64px] [mask-image:radial-gradient(ellipse_at_30%_50%,black,transparent_70%)]" />
    </div>
  );
}
