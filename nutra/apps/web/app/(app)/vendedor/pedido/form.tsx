'use client';
import { useActionState, useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { lookupCepAction, lookupCustomerAction, quickOrderAction } from '../actions';

export interface CatalogItem { key: string; name: string; kind: 'Kit' | 'Produto'; priceCents: number; stock: number | null }

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const toCents = (s: string) => { const v = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0; };
const onlyDigits = (s: string) => s.replace(/\D/g, '');
const maskPhone = (s: string) => { const d = onlyDigits(s).slice(0, 11); return d.length <= 2 ? d : d.length <= 7 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`; };
const maskCpf = (s: string) => onlyDigits(s).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const maskCep = (s: string) => onlyDigits(s).slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2');

export function QuickOrderForm({ catalog, ship }: { catalog: CatalogItem[]; ship: 'off' | 'ask' | 'auto' }) {
  const [state, run, pending] = useActionState(quickOrderAction, null);
  const [f, setF] = useState({ name: '', phone: '', cpf: '', zip: '', street: '', number: '', complement: '', district: '', city: '', state: '', notes: '' });
  const [qty, setQty] = useState<Record<string, number>>({});
  const [discount, setDiscount] = useState('');
  const [shipping, setShipping] = useState('');
  const [agreed, setAgreed] = useState('');
  const [known, setKnown] = useState<string | null>(null);
  const [cepMsg, setCepMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [confirmNow, setConfirmNow] = useState(true);
  const [send123, setSend123] = useState(true);
  const [, start] = useTransition();
  const numberRef = useRef<HTMLInputElement>(null);
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  // CEP completo → endereço preenchido; o cursor vai para o número
  useEffect(() => {
    const cep = onlyDigits(f.zip);
    if (cep.length !== 8) { setCepMsg(null); return; }
    setCepMsg('Buscando endereço…');
    start(async () => {
      const r = await lookupCepAction(cep);
      if (!r) { setCepMsg('CEP não encontrado. Preencha o endereço à mão.'); return; }
      setF((x) => ({ ...x, street: r.street || x.street, district: r.district || x.district, city: r.city, state: r.state }));
      setCepMsg(null);
      numberRef.current?.focus();
    });
  }, [f.zip]);

  // telefone de cliente já cadastrado → nome, CPF e último endereço
  const lookupPhone = () => {
    const d = onlyDigits(f.phone);
    if (d.length < 10) return;
    start(async () => {
      const c = await lookupCustomerAction(d);
      if (!c) { setKnown(null); return; }
      setKnown(c.name);
      setF((x) => ({
        ...x, name: x.name || c.name, cpf: x.cpf || (c.cpf ? maskCpf(c.cpf) : ''),
        ...(c.address && !onlyDigits(x.zip) ? { zip: maskCep(c.address.zip), street: c.address.street, number: c.address.number, complement: c.address.complement ?? '',
          district: c.address.district, city: c.address.city, state: c.address.state } : {}),
      }));
    });
  };

  const lines = catalog.filter((c) => (qty[c.key] ?? 0) > 0);
  const subtotal = useMemo(() => lines.reduce((s, c) => s + c.priceCents * (qty[c.key] ?? 0), 0), [lines, qty]);
  const total = toCents(agreed) || Math.max(0, subtotal - toCents(discount) + toCents(shipping));
  const items = lines.map((c) => (c.key.startsWith('p:') ? { productId: c.key.slice(2), quantity: qty[c.key] } : { kitId: c.key.slice(2), quantity: qty[c.key] }));
  const bump = (k: string, d: number) => setQty((q) => ({ ...q, [k]: Math.max(0, Math.min(99, (q[k] ?? 0) + d)) }));

  const summary = [
    `*Pedido* — ${f.name || 'cliente'}`,
    ...lines.map((c) => `• ${qty[c.key]}× ${c.name}${toCents(agreed) ? '' : ` — ${brl(c.priceCents * (qty[c.key] ?? 0))}`}`),
    !toCents(agreed) && toCents(discount) ? `Desconto: − ${brl(toCents(discount))}` : '',
    !toCents(agreed) && toCents(shipping) ? `Frete: ${brl(toCents(shipping))}` : '',
    `*Total: ${brl(total)}* (pagamento na entrega)`,
    f.street ? `Entrega: ${f.street}, ${f.number}${f.complement ? ` (${f.complement})` : ''} — ${f.district}, ${f.city}/${f.state} — CEP ${f.zip}` : '',
  ].filter(Boolean).join('\n');

  if (state?.ok) {
    return (
      <div className="card mx-auto max-w-xl text-center">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-leaf-500/15 text-2xl text-leaf-600">✓</span>
        <h2 className="mt-3 text-xl font-bold text-forest-900">Pedido lançado!</h2>
        <p className="mt-1 text-sm text-forest-500">Total {brl(total)}</p>
        <p role="status" className={`mt-2 text-sm font-semibold ${state.message.startsWith('Não foi') ? 'text-red-600' : 'text-leaf-700'}`}>{state.message}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(summary).then(() => setCopied(true))}>{copied ? 'Resumo copiado ✓' : 'Copiar resumo para o WhatsApp'}</button>
          {state.id && <Link href={`/pedidos/${state.id}`} className="btn-secondary">Ver pedido</Link>}
          <button type="button" className="btn" onClick={() => window.location.reload()}>Lançar outro</button>
        </div>
      </div>
    );
  }

  return (
    <form action={run} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <input type="hidden" name="discountCents" value={discount || '0'} />
      <input type="hidden" name="shippingCents" value={shipping || '0'} />
      <input type="hidden" name="agreedCents" value={toCents(agreed) ? agreed : ''} />
      <div className="space-y-6">
        <section className="card space-y-4">
          <h2 className="flex items-center gap-2 font-bold text-forest-900"><span className="grid h-6 w-6 place-items-center rounded-full bg-forest-900 text-xs text-white">1</span> Cliente</h2>
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="label">WhatsApp<input name="phone" required inputMode="tel" autoComplete="off" value={f.phone} onChange={(e) => setF((x) => ({ ...x, phone: maskPhone(e.target.value) }))} onBlur={lookupPhone} placeholder="(91) 99999-9999" className="input mt-1" />
              {known && <span className="mt-1 block text-xs font-normal text-leaf-600">Cliente já cadastrado: {known}</span>}</label>
            <label className="label">Nome completo<input name="name" required minLength={2} maxLength={160} value={f.name} onChange={set('name')} className="input mt-1" /></label>
            <label className="label">CPF <span className="font-normal text-forest-400">(opcional)</span><input name="cpf" inputMode="numeric" value={f.cpf} onChange={(e) => setF((x) => ({ ...x, cpf: maskCpf(e.target.value) }))} placeholder="000.000.000-00" className="input mt-1" /></label>
          </div>
        </section>

        <section className="card space-y-4">
          <h2 className="flex items-center gap-2 font-bold text-forest-900"><span className="grid h-6 w-6 place-items-center rounded-full bg-forest-900 text-xs text-white">2</span> Endereço de entrega</h2>
          <div className="grid gap-3 sm:grid-cols-6">
            <label className="label sm:col-span-2">CEP<input name="zip" required inputMode="numeric" value={f.zip} onChange={(e) => setF((x) => ({ ...x, zip: maskCep(e.target.value) }))} placeholder="00000-000" className="input mt-1" />
              {cepMsg && <span className="mt-1 block text-xs font-normal text-forest-400">{cepMsg}</span>}</label>
            <label className="label sm:col-span-4">Rua<input name="street" required value={f.street} onChange={set('street')} className="input mt-1" /></label>
            <label className="label sm:col-span-2">Número<input ref={numberRef} name="number" required maxLength={20} value={f.number} onChange={set('number')} className="input mt-1" /></label>
            <label className="label sm:col-span-4">Complemento / referência<input name="complement" maxLength={120} value={f.complement} onChange={set('complement')} className="input mt-1" /></label>
            <label className="label sm:col-span-3">Bairro<input name="district" required value={f.district} onChange={set('district')} className="input mt-1" /></label>
            <label className="label sm:col-span-2">Cidade<input name="city" required value={f.city} onChange={set('city')} className="input mt-1" /></label>
            <label className="label sm:col-span-1">UF<input name="state" required maxLength={2} value={f.state} onChange={(e) => setF((x) => ({ ...x, state: e.target.value.toUpperCase() }))} className="input mt-1 uppercase" /></label>
          </div>
        </section>

        <section className="card space-y-4">
          <h2 className="flex items-center gap-2 font-bold text-forest-900"><span className="grid h-6 w-6 place-items-center rounded-full bg-forest-900 text-xs text-white">3</span> Produtos</h2>
          <ul className="grid gap-2 sm:grid-cols-2">{catalog.map((c) => {
            const q = qty[c.key] ?? 0;
            const out = c.stock !== null && c.stock <= 0;
            return (
              <li key={c.key} className={`flex items-center gap-3 rounded-2xl border p-3 transition ${q > 0 ? 'border-leaf-500 bg-lime-300/10' : 'border-forest-100'}`}>
                <div className="min-w-0 flex-1">
                  <p className="truncate text-sm font-semibold text-forest-900">{c.name}</p>
                  <p className="text-xs text-forest-500">{c.kind} · {brl(c.priceCents)}
                    {c.stock !== null && <span className={`ml-1 ${out ? 'text-red-600' : c.stock <= 10 ? 'text-amber-600' : 'text-forest-400'}`}>· {out ? 'esgotado' : `${c.stock} em estoque`}</span>}</p>
                </div>
                <div className="flex items-center gap-1">
                  <button type="button" onClick={() => bump(c.key, -1)} disabled={q === 0} className="grid h-8 w-8 place-items-center rounded-full border border-forest-100 text-forest-600 disabled:opacity-30" aria-label={`Menos ${c.name}`}>−</button>
                  <span className="w-6 text-center font-semibold tabular-nums">{q}</span>
                  <button type="button" onClick={() => bump(c.key, 1)} className="grid h-8 w-8 place-items-center rounded-full bg-forest-900 text-white" aria-label={`Mais ${c.name}`}>+</button>
                </div>
              </li>);
          })}</ul>
          <label className="label">Observações para a entrega <span className="font-normal text-forest-400">(opcional)</span><textarea name="notes" rows={2} maxLength={4000} value={f.notes} onChange={set('notes')} className="input mt-1" /></label>
        </section>
      </div>

      <aside className="card h-fit space-y-3 lg:sticky lg:top-6">
        <h2 className="font-bold text-forest-900">Resumo</h2>
        {lines.length === 0 ? <p className="text-sm text-forest-400">Escolha ao menos um produto.</p> : (
          <ul className="space-y-1 text-sm">{lines.map((c) => <li key={c.key} className="flex justify-between gap-2"><span className="truncate">{qty[c.key]}× {c.name}</span><span className="tabular-nums">{brl(c.priceCents * (qty[c.key] ?? 0))}</span></li>)}</ul>
        )}
        <label className="label">Valor combinado com o cliente (R$)<input value={agreed} onChange={(e) => setAgreed(e.target.value)} inputMode="decimal" placeholder={subtotal ? (subtotal / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 }) : '0,00'} className="input mt-1" />
          <span className="mt-1 block text-xs font-normal text-forest-400">Vazio, vale o preço da tabela.</span></label>
        {!toCents(agreed) && <div className="grid grid-cols-2 gap-2">
          <label className="label">Desconto (R$)<input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" placeholder="0,00" className="input mt-1" /></label>
          <label className="label">Frete (R$)<input value={shipping} onChange={(e) => setShipping(e.target.value)} inputMode="decimal" placeholder="0,00" className="input mt-1" /></label>
        </div>}
        <div className="flex items-baseline justify-between border-t border-forest-100 pt-3"><span className="text-forest-500">Total</span><span className="text-2xl font-extrabold tabular-nums text-forest-900">{brl(total)}</span></div>
        <label className="flex items-center gap-2 text-sm text-forest-600"><input type="checkbox" checked={confirmNow} onChange={(e) => setConfirmNow(e.target.checked)} /> Confirmar agora (vai para envio)</label>
        <input type="hidden" name="confirm" value={confirmNow ? '1' : '0'} />
        {ship === 'ask' && <label className={`flex items-center gap-2 text-sm text-forest-600 ${confirmNow ? '' : 'opacity-40'}`}><input type="checkbox" checked={confirmNow && send123} disabled={!confirmNow} onChange={(e) => setSend123(e.target.checked)} /> Enviar já para a 123log separar e postar</label>}
        {ship === 'ask' && <input type="hidden" name="send123" value={confirmNow && send123 ? '1' : '0'} />}
        {ship === 'auto' && confirmNow && <p className="text-xs text-forest-500">Ao confirmar, o pedido vai sozinho para a 123log.</p>}
        <button className="btn w-full justify-center" disabled={pending || lines.length === 0}>
          {pending && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />} Lançar pedido
        </button>
        <button type="button" disabled={lines.length === 0} onClick={() => navigator.clipboard.writeText(summary).then(() => setCopied(true))} className="btn-secondary w-full justify-center">{copied ? 'Resumo copiado ✓' : 'Copiar resumo para o WhatsApp'}</button>
        {state && !state.ok && <p role="status" className="text-sm text-red-600">{state.message}</p>}
        <p className="text-xs text-forest-400">O total oficial é calculado pelo servidor com os preços cadastrados.</p>
      </aside>
    </form>
  );
}
