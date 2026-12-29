'use client';
import { useState } from 'react';
import { useFormStatus } from 'react-dom';
import { setAdsView } from '@/app/(app)/actions';
import { Icon } from '@/components/ui/icons';

interface Profile { id: string; label: string; provider: string; accounts: { id: string; name: string; currency: string | null }[] }

const PROVIDER: Record<string, string> = { meta: 'Facebook', google: 'Google' };

function Submit({ children, className, name }: { children: React.ReactNode; className: string; name?: string }) {
  const { pending } = useFormStatus();
  return <button name={name} value={name ? '1' : undefined} disabled={pending} className={className}>{pending ? 'Mudando…' : children}</button>;
}

/**
 * Escolhe quais perfis/contas de anúncio os painéis mostram: todas, um perfil inteiro ou contas avulsas.
 * Salvar muda Início e Tráfego na hora (a escolha fica neste navegador).
 */
export function AdsViewPicker({ profiles, selected }: { profiles: Profile[]; selected: string[] | null }) {
  const all = profiles.flatMap((p) => p.accounts.map((a) => a.id));
  const [open, setOpen] = useState(false);
  const [marked, setMarked] = useState<Set<string>>(new Set(selected ?? all));
  if (all.length < 2) return null; // uma conta só: nada para escolher

  const summary = (() => {
    if (!selected) return `Todas as contas (${all.length})`;
    const whole = profiles.filter((p) => p.accounts.every((a) => selected.includes(a.id)));
    if (whole.length === 1 && selected.length === whole[0]!.accounts.length) return `Perfil ${whole[0]!.label}`;
    if (selected.length === 1) return profiles.flatMap((p) => p.accounts).find((a) => a.id === selected[0])?.name ?? '1 conta';
    return `${selected.length} de ${all.length} contas`;
  })();
  const toggle = (ids: string[], on: boolean) => setMarked((m) => { const n = new Set(m); for (const i of ids) { if (on) n.add(i); else n.delete(i); } return n; });
  const chip = (active: boolean) => `rounded-full px-3.5 py-1.5 text-sm font-medium transition ${active ? 'bg-forest-900 text-white shadow-sm' : 'bg-forest-50 text-forest-600 hover:bg-forest-100'}`;

  return (
    <div className="card space-y-3">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm font-semibold text-forest-500">Contas de anúncio</span>
        <form action={setAdsView}>
          <Submit name="all" className={chip(!selected)}>Todas</Submit>
        </form>
        {profiles.length > 1 && profiles.map((p) => {
          const only = !!selected && selected.length === p.accounts.length && p.accounts.every((a) => selected.includes(a.id));
          return (
            <form key={p.id} action={setAdsView}>
              {p.accounts.map((a) => <input key={a.id} type="hidden" name="accountIds" value={a.id} />)}
              <Submit className={chip(only)}>{p.label}</Submit>
            </form>);
        })}
        <button type="button" onClick={() => setOpen((v) => !v)} className={chip(!!selected && !profiles.some((p) => selected.length === p.accounts.length && p.accounts.every((a) => selected.includes(a.id))))} aria-expanded={open}>
          Escolher contas <Icon name="back" className={`-mt-0.5 inline-block h-3 w-3 transition ${open ? 'rotate-90' : '-rotate-90'}`} />
        </button>
        <span className="text-sm text-forest-400">Mostrando: {summary}</span>
      </div>
      {open && (
        <form action={setAdsView} className="space-y-3 border-t border-forest-100 pt-3" onSubmit={() => setOpen(false)}>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {profiles.map((p) => {
              const ids = p.accounts.map((a) => a.id);
              const on = ids.every((i) => marked.has(i));
              return (
                <fieldset key={p.id} className="rounded-xl border border-forest-100 p-3">
                  <legend className="sr-only">Perfil {p.label}</legend>
                  <label className="flex cursor-pointer items-center gap-2 font-semibold text-forest-900">
                    <input type="checkbox" checked={on} onChange={(e) => toggle(ids, e.target.checked)} className="h-4 w-4 accent-brand-600" />
                    {p.label} <span className="text-xs font-normal text-forest-400">· {PROVIDER[p.provider] ?? p.provider}</span>
                  </label>
                  <ul className="mt-2 space-y-1.5 pl-6">{p.accounts.map((a) => (
                    <li key={a.id}>
                      <label className="flex cursor-pointer items-center gap-2 text-sm text-forest-700">
                        <input type="checkbox" name="accountIds" value={a.id} checked={marked.has(a.id)} onChange={(e) => toggle([a.id], e.target.checked)} className="h-4 w-4 accent-brand-600" />
                        <span className="min-w-0 truncate">{a.name}</span>
                        {a.currency && a.currency !== 'BRL' && <span className="text-xs text-forest-400">{a.currency} → R$</span>}
                      </label>
                    </li>))}
                  </ul>
                </fieldset>);
            })}
          </div>
          <div className="flex items-center gap-3">
            <Submit className="btn">Mostrar {marked.size === all.length ? 'todas' : `${marked.size} conta(s)`}</Submit>
            {marked.size === 0 && <span className="text-xs text-forest-400">Nenhuma marcada = todas.</span>}
          </div>
        </form>
      )}
    </div>
  );
}
