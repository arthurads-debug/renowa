import Link from 'next/link';
import type { HubItem, HubKey, HubState } from '@/lib/integration-hub';

/** Marca de cada integração: quadrado colorido com um símbolo simples (sem logos de terceiros). */
const MARK: Record<HubKey, { bg: string; fg: string; d: string }> = {
  meta: { bg: 'bg-[#E8F0FE]', fg: 'text-[#1877F2]', d: 'M4 15c0-4 2-8 4.5-8 3.5 0 4.5 10 7 10 1.8 0 3.5-2 3.5-5s-1.7-5-3.5-5c-2.5 0-3.5 10-7 10C6 17 4 16 4 15z' },
  google: { bg: 'bg-[#FEF3E2]', fg: 'text-[#EA8600]', d: 'M20 12.2c0-.6-.1-1.2-.2-1.7H12v3.3h4.5a3.9 3.9 0 0 1-1.7 2.5v2h2.7c1.6-1.5 2.5-3.6 2.5-6.1zM12 20.5c2.3 0 4.2-.8 5.5-2.1l-2.7-2a5 5 0 0 1-7.5-2.7H4.5v2.1A8.5 8.5 0 0 0 12 20.5zM7.3 13.7a5 5 0 0 1 0-3.4V8.2H4.5a8.5 8.5 0 0 0 0 7.6zM12 6.9c1.3 0 2.5.4 3.4 1.3l2.5-2.5A8.5 8.5 0 0 0 4.5 8.2l2.8 2.1A5 5 0 0 1 12 6.9z' },
  whatsapp: { bg: 'bg-[#E7F8EE]', fg: 'text-[#1FA855]', d: 'M20 11.6a8 8 0 0 1-11.8 7L4 20l1.4-4A8 8 0 1 1 20 11.6zM9 8.5c.3 2.6 3.4 5.8 6 6.1l1-1.3-1.8-.9-.8.8c-1-.4-2.3-1.6-2.7-2.6l.8-.8-.9-1.8z' },
  paylog: { bg: 'bg-[#EEF2FF]', fg: 'text-[#4F46E5]', d: 'M3 7h11v9H3zM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-.01M17 19a2 2 0 1 0 0-.01' },
  zivechatz: { bg: 'bg-[#E8F0FB]', fg: 'text-[#2F5FA8]', d: 'M5 6h14v9H11l-4 4v-4H5zM9.5 10.5h.01M14.5 10.5h.01' },
  log123: { bg: 'bg-[#E9F6F4]', fg: 'text-[#0F766E]', d: 'M12 3l8 4.5v9L12 21l-8-4.5v-9zM4 7.5l8 4.5 8-4.5M12 12v9' },
  ai: { bg: 'bg-[#FBEFEA]', fg: 'text-[#C15F3C]', d: 'M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6' },
  invoices: { bg: 'bg-forest-50', fg: 'text-forest-600', d: 'M7 3h7l4 4v14H7zM14 3v4h4M10 12h5M10 16h5' },
  routine: { bg: 'bg-forest-50', fg: 'text-forest-600', d: 'M12 7v5l3 2M21 12a9 9 0 1 1-9-9 9 9 0 0 1 9 9z' },
};

export function IntegrationMark({ k, size = 'md' }: { k: HubKey; size?: 'sm' | 'md' | 'lg' }) {
  const m = MARK[k];
  const box = size === 'lg' ? 'h-14 w-14 rounded-2xl' : size === 'sm' ? 'h-8 w-8 rounded-lg' : 'h-11 w-11 rounded-xl';
  const icon = size === 'lg' ? 'h-7 w-7' : size === 'sm' ? 'h-4 w-4' : 'h-5 w-5';
  const fill = k === 'google' || k === 'whatsapp';
  return (
    <span className={`grid shrink-0 place-items-center ${box} ${m.bg} ${m.fg}`}>
      <svg viewBox="0 0 24 24" className={icon} fill={fill ? 'currentColor' : 'none'} stroke={fill ? 'none' : 'currentColor'} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" aria-hidden><path d={m.d} /></svg>
    </span>
  );
}

const STATE: Record<HubState, { label: string; cls: string; dot: string }> = {
  connected: { label: 'Conectado', cls: 'bg-leaf-50 text-leaf-700', dot: 'bg-leaf-500' },
  ready: { label: 'Pronto para conectar', cls: 'bg-sky-50 text-sky-700', dot: 'bg-sky-500' },
  pending: { label: 'Pendente', cls: 'bg-amber-50 text-amber-700', dot: 'bg-amber-500' },
  error: { label: 'Com erro', cls: 'bg-red-50 text-red-700', dot: 'bg-red-500' },
  automatic: { label: 'Funcionando', cls: 'bg-forest-50 text-forest-600', dot: 'bg-forest-400' },
};

export function StatePill({ state }: { state: HubState }) {
  const s = STATE[state];
  return <span className={`badge ${s.cls}`}><span className={`h-1.5 w-1.5 rounded-full ${s.dot}`} />{s.label}</span>;
}

export function IntegrationCard({ item }: { item: HubItem }) {
  const primary = item.state === 'ready' || item.state === 'error' || (item.state === 'pending' && item.cta !== 'Ver detalhes');
  return (
    <Link href={item.href} className="card group flex flex-col gap-4 transition hover:border-forest-200 hover:shadow-md">
      <div className="flex items-start justify-between gap-3">
        <IntegrationMark k={item.key} />
        <StatePill state={item.state} />
      </div>
      <div className="min-w-0 flex-1">
        <h3 className="font-semibold text-forest-900">{item.name}</h3>
        <p className="mt-1 text-sm leading-relaxed text-forest-500">{item.description}</p>
      </div>
      <div className="flex items-center justify-between gap-3 border-t border-forest-50 pt-3">
        <p className={`min-w-0 truncate text-xs ${item.state === 'error' ? 'text-red-600' : 'text-forest-400'}`} title={item.detail}>{item.detail}</p>
        <span className={`shrink-0 text-sm font-semibold ${primary ? 'text-leaf-700' : 'text-forest-500'} group-hover:underline`}>{item.cta} →</span>
      </div>
    </Link>
  );
}
