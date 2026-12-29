'use client';
import { useActionState, useEffect, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { PAYMENT_METHOD, SALE_PAYMENT_METHODS } from '@nutra/shared';
import { lookupCepAction, lookupCustomerAction, quickOrderAction } from '../actions';
import type { Creative } from '@nutra/domain';
import { CreativeOptions } from '@/components/orders/creative-options';
import type { DraftValues } from './draft';

export interface KitOption { id: string; name: string; units: number; priceCents: number; stock: number | null; items: { productId: string; quantity: number }[] }
export interface ProductOption { id: string; name: string; stock: number | null }
const money = (c: number) => (c / 100).toLocaleString('pt-BR', { minimumFractionDigits: 2 });
const CUSTOM = 'custom';

const brl = (c: number) => (c / 100).toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' });
const toCents = (s: string) => { const v = Number(s.replace(/\./g, '').replace(',', '.')); return Number.isFinite(v) && v > 0 ? Math.round(v * 100) : 0; };
const onlyDigits = (s: string) => s.replace(/\D/g, '');
const maskPhone = (s: string) => { const d = onlyDigits(s).slice(0, 11); return d.length <= 2 ? d : d.length <= 7 ? `(${d.slice(0, 2)}) ${d.slice(2)}` : `(${d.slice(0, 2)}) ${d.slice(2, d.length - 4)}-${d.slice(-4)}`; };
const maskCpf = (s: string) => onlyDigits(s).slice(0, 11).replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d)/, '$1.$2').replace(/(\d{3})(\d{1,2})$/, '$1-$2');
const maskCep = (s: string) => onlyDigits(s).slice(0, 8).replace(/(\d{5})(\d)/, '$1-$2');

export function QuickOrderForm({ creatives, mine, kits, products, ship, edit, closed }: { creatives: Creative[]; mine?: string | null; kits: KitOption[]; products: ProductOption[]; ship: 'off' | 'ask' | 'auto'; edit?: DraftValues; closed?: boolean }) {
  const [state, run, pending] = useActionState(quickOrderAction, null);
  const [f, setF] = useState(() => ({ name: edit?.name ?? '', phone: maskPhone((edit?.phone ?? '').replace(/^\+55/, '')), cpf: maskCpf(edit?.cpf ?? ''), zip: maskCep(edit?.zip ?? ''), street: edit?.street ?? '',
    number: edit?.number_ ?? '', complement: edit?.complement ?? '', district: edit?.district ?? '', city: edit?.city ?? '', state: edit?.state ?? '', notes: edit?.notes ?? '' }));
  const [qty, setQty] = useState<Record<string, number>>(edit?.qty ?? {});
  const [choice, setChoice] = useState<string | null>(edit?.kitId ?? (edit && Object.keys(edit.qty).length ? CUSTOM : kits.length ? null : CUSTOM));
  const [value, setValue] = useState(edit && edit.totalCents > 0 ? money(edit.totalCents) : '');
  const [method, setMethod] = useState<string | null>(edit?.method ?? null);
  const [creative, setCreative] = useState(edit ? edit.creative?.key ?? '' : mine ?? '');
  const [card, setCard] = useState(edit && edit.cardFeeCents > 0 ? money(edit.totalCents + edit.cardFeeCents) : ''); // quanto o cliente paga no cartão
  const [known, setKnown] = useState<string | null>(null);
  const [cepMsg, setCepMsg] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [send123, setSend123] = useState(true);
  const [draft, setDraft] = useState(false); // qual dos dois botões foi usado
  const [, start] = useTransition();
  const numberRef = useRef<HTMLInputElement>(null);
  const filledCep = useRef(onlyDigits(edit?.zip ?? '')); // endereço que já veio pronto: não buscar de novo por cima
  const set = (k: keyof typeof f) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) => setF((x) => ({ ...x, [k]: e.target.value }));

  // CEP completo → endereço preenchido; o cursor vai para o número
  useEffect(() => {
    const cep = onlyDigits(f.zip);
    if (cep.length !== 8 || cep === filledCep.current) { setCepMsg(null); return; }
    filledCep.current = '';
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
      if (c.address && !onlyDigits(f.zip)) filledCep.current = onlyDigits(c.address.zip);
      setF((x) => ({
        ...x, name: x.name || c.name, cpf: x.cpf || (c.cpf ? maskCpf(c.cpf) : ''),
        ...(c.address && !onlyDigits(x.zip) ? { zip: maskCep(c.address.zip), street: c.address.street, number: c.address.number, complement: c.address.complement ?? '',
          district: c.address.district, city: c.address.city, state: c.address.state } : {}),
      }));
    });
  };

  const kit = kits.find((k) => k.id === choice) ?? null;
  const lines = kit ? [{ key: kit.id, qty: 1, name: kit.name }]
    : choice === CUSTOM ? products.filter((p) => (qty[p.id] ?? 0) > 0).map((p) => ({ key: p.id, qty: qty[p.id]!, name: p.name })) : [];
  const typed = toCents(value);
  // 4 e 6 frascos (kit ou avulsos) têm preço fixo: o que passar dele é taxa do parcelamento. O servidor aplica a mesma regra.
  const same = kit ?? kits.find((k) => k.priceCents > 0 && k.items.length === lines.length && k.items.every((i) => qty[i.productId] === i.quantity)) ?? null;
  const fixed = same && same.priceCents > 0 && typed > same.priceCents ? same.priceCents : null;
  const total = fixed ?? typed;
  const onCard = method === 'card' ? toCents(card) : 0;
  const charged = Math.max(typed, onCard);
  const fee = charged - total;
  const items = kit ? [{ kitId: kit.id, quantity: 1 }] : lines.map((l) => ({ productId: l.key, quantity: l.qty }));
  const noSale = lines.length === 0 ? (choice === CUSTOM ? 'Escolha a quantidade.' : 'Escolha um kit ou o personalizado.') : total <= 0 ? 'Informe o valor da venda.'
    : fixed && method && method !== 'card' ? `Esse kit vale ${brl(fixed)}. Valor maior só no cartão, como taxa do parcelamento.`
    : onCard > 0 && onCard < typed ? 'O total no cartão não pode ser menor que o valor da venda.' : null;
  const missing = noSale ?? (!method ? 'Escolha a forma de pagamento.' : null); // o rascunho aceita sem a forma de pagamento
  const pick = (id: string) => { setChoice(id); const k = kits.find((x) => x.id === id); setValue(k && k.priceCents > 0 ? money(k.priceCents) : ''); };
  const setQ = (k: string, v: number) => setQty((q) => ({ ...q, [k]: Math.max(0, Math.min(999, Math.floor(v) || 0)) }));

  const summary = [
    `*Pedido* — ${f.name || 'cliente'}`,
    ...lines.map((l) => `• ${l.qty}× ${l.name}`),
    `*Total: ${brl(charged)}* (${fee > 0 ? 'já com a taxa do parcelamento, ' : ''}pagamento na entrega${method ? `, por ${PAYMENT_METHOD[method]}` : ''})`,
    f.street ? `Entrega: ${f.street}, ${f.number}${f.complement ? ` (${f.complement})` : ''} — ${f.district}, ${f.city}/${f.state} — CEP ${f.zip}` : '',
  ].filter(Boolean).join('\n');

  if (state?.ok) {
    return (
      <div className="card mx-auto max-w-xl text-center">
        <span className={`mx-auto grid h-14 w-14 place-items-center rounded-full text-2xl ${draft ? 'bg-forest-50 text-forest-600' : 'bg-leaf-500/15 text-leaf-600'}`}>{draft ? '✎' : '✓'}</span>
        <h2 className="mt-3 text-xl font-bold text-forest-900">{draft ? 'Salvo como rascunho' : 'Pedido lançado!'}</h2>
        <p className="mt-1 text-sm text-forest-500">Venda {brl(total)}{fee > 0 && ` · cliente paga ${brl(charged)} no cartão`}</p>
        <p role="status" className={`mt-2 text-sm font-semibold ${draft ? 'text-forest-700' : state.message.startsWith('Não foi') ? 'text-red-600' : 'text-leaf-700'}`}>{state.message}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" className="btn-secondary" onClick={() => navigator.clipboard.writeText(summary).then(() => setCopied(true))}>{copied ? 'Resumo copiado ✓' : 'Copiar resumo para o WhatsApp'}</button>
          {state.id && <Link href={`/pedidos/${state.id}`} className="btn-secondary">{draft ? 'Abrir o rascunho' : 'Ver pedido'}</Link>}
          <button type="button" className="btn" onClick={() => { window.location.href = window.location.pathname; }}>Lançar outro</button>
        </div>
      </div>
    );
  }

  if (closed) {
    return (
      <div className="card mx-auto max-w-xl text-center">
        <h2 className="text-xl font-bold text-forest-900">Este pedido não pode mais ser editado</h2>
        <p className="mt-1 text-sm text-forest-500">Só dá para editar enquanto ele é rascunho.</p>
        <div className="mt-5 flex justify-center gap-2">{edit && <Link href={`/pedidos/${edit.id}`} className="btn">Ver pedido</Link>}</div>
      </div>
    );
  }

  return (
    <form action={run} className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      {edit && <input type="hidden" name="orderId" value={edit.id} />}
      <input type="hidden" name="items" value={JSON.stringify(items)} />
      <input type="hidden" name="discountCents" value="0" />
      <input type="hidden" name="shippingCents" value="0" />
      <input type="hidden" name="agreedCents" value={typed > 0 && typed !== kit?.priceCents ? value : ''} />
      <input type="hidden" name="cardTotalCents" value={onCard > 0 ? card : ''} />
      <input type="hidden" name="paymentMethod" value={method ?? ''} />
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
          <h2 className="flex items-center gap-2 font-bold text-forest-900"><span className="grid h-6 w-6 place-items-center rounded-full bg-forest-900 text-xs text-white">3</span> Kit</h2>
          {edit?.note && <p role="status" className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">{edit.note}</p>}
          <div className="grid gap-3 sm:grid-cols-3" role="radiogroup" aria-label="Kit">
            {kits.map((k) => <Option key={k.id} on={choice === k.id} pick={() => pick(k.id)} title={k.name} big={k.priceCents > 0 ? brl(k.priceCents) : 'Valor a combinar'}
              small={k.stock === null ? `${k.units} un.` : k.stock <= 0 ? 'sem estoque' : `${k.stock} kit(s) em estoque`} warn={k.stock !== null && k.stock <= 0} />)}
            {products.length > 0 && <Option on={choice === CUSTOM} pick={() => pick(CUSTOM)} title="Personalizado" big="Você define" small="quantidade e valor" />}
          </div>
          {choice === CUSTOM && (
            <ul className="space-y-2">{products.map((p) => {
              const q = qty[p.id] ?? 0;
              return (
                <li key={p.id} className="flex items-center gap-3 rounded-2xl border border-forest-100 p-3">
                  <div className="min-w-0 flex-1">
                    <p className="line-clamp-2 break-words text-sm font-semibold text-forest-900">{p.name}</p>
                    {p.stock !== null && <p className={`text-xs ${q > p.stock ? 'text-red-600' : 'text-forest-400'}`}>{p.stock} em estoque</p>}
                  </div>
                  <button type="button" onClick={() => setQ(p.id, q - 1)} disabled={q === 0} className="grid h-9 w-9 place-items-center rounded-full border border-forest-100 text-forest-600 disabled:opacity-30" aria-label={`Menos ${p.name}`}>−</button>
                  <input value={q || ''} onChange={(e) => setQ(p.id, Number(onlyDigits(e.target.value)))} inputMode="numeric" placeholder="0" className="input !w-16 text-center font-semibold tabular-nums" aria-label={`Quantidade de ${p.name}`} />
                  <button type="button" onClick={() => setQ(p.id, q + 1)} className="grid h-9 w-9 place-items-center rounded-full bg-forest-900 text-white" aria-label={`Mais ${p.name}`}>+</button>
                </li>);
            })}</ul>
          )}
          {choice && <label className="label block max-w-xs">Valor da venda (R$)<input value={value} onChange={(e) => setValue(e.target.value)} inputMode="decimal" placeholder="0,00" className="input mt-1 text-lg font-bold" />
            {fixed ? <span role="status" className="mt-1 block text-xs font-normal text-amber-700">Esse kit vale {brl(fixed)}. Os {brl(typed - fixed)} a mais entram como taxa do cartão, fora da conta.</span>
              : kit && <span className="mt-1 block text-xs font-normal text-forest-400">Preço do kit, sem a taxa do cartão. Mude só se deu desconto.</span>}</label>}
        </section>

        <section className="card space-y-4">
          <h2 className="flex items-center gap-2 font-bold text-forest-900"><span className="grid h-6 w-6 place-items-center rounded-full bg-forest-900 text-xs text-white">4</span> Forma de pagamento</h2>
          <div className="grid grid-cols-3 gap-3" role="radiogroup" aria-label="Forma de pagamento">
            {SALE_PAYMENT_METHODS.map((m) => (
              <button key={m} type="button" role="radio" aria-checked={method === m} onClick={() => setMethod(m)}
                className={`rounded-2xl border px-3 py-3 text-sm font-semibold transition ${method === m ? 'border-leaf-500 bg-lime-300/20 text-forest-900' : 'border-forest-100 text-forest-600 hover:border-forest-200'}`}>{PAYMENT_METHOD[m]}</button>))}
          </div>
          {method === 'card' && <label className="label block max-w-xs">Total que o cliente paga no cartão (R$) <span className="font-normal text-forest-400">(se parcelou com taxa)</span>
            <input value={card} onChange={(e) => setCard(e.target.value)} inputMode="decimal" placeholder={typed > 0 ? money(charged) : '0,00'} className="input mt-1" />
            <span className="mt-1 block text-xs font-normal text-forest-400">A taxa do parcelamento fica anotada no pedido e não entra na meta nem na comissão.</span></label>}
          <p className="text-xs text-forest-400">Só para controle. Se o cliente pagar de outro jeito, dá para mudar ao registrar o recebimento.</p>
          {(creatives.length > 0 || edit?.creative) && <label className="label block">Anúncio que trouxe o cliente <span className="font-normal text-forest-400">(opcional)</span>
            <select name="creative" value={creative} onChange={(e) => setCreative(e.target.value)} className="input mt-1"><CreativeOptions list={creatives} current={edit?.creative} /></select>
            {!edit && mine && creative === mine && <span className="mt-1 block text-xs font-normal text-forest-400">Já vem com o seu anúncio. Se o cliente não veio dele, escolha “Não sei / não veio de anúncio”.</span>}</label>}
          <label className="label">Observações para a entrega <span className="font-normal text-forest-400">(opcional)</span><textarea name="notes" rows={2} maxLength={4000} value={f.notes} onChange={set('notes')} className="input mt-1" /></label>
        </section>
      </div>

      <aside className="card h-fit space-y-3 lg:sticky lg:top-6">
        <h2 className="font-bold text-forest-900">Resumo</h2>
        {lines.length === 0 ? <p className="text-sm text-forest-400">Nada escolhido ainda.</p> : (
          <ul className="space-y-1 text-sm">{lines.map((l) => <li key={l.key}>{l.qty}× {l.name}</li>)}</ul>
        )}
        {method && <p className="flex justify-between text-sm"><span className="text-forest-500">Pagamento</span><span>{PAYMENT_METHOD[method]}</span></p>}
        <div className="flex items-baseline justify-between border-t border-forest-100 pt-3"><span className="text-forest-500">Valor da venda</span><span className="text-2xl font-extrabold tabular-nums text-forest-900">{brl(total)}</span></div>
        {fee > 0 && <div className="space-y-1 text-sm"><p className="flex justify-between"><span className="text-forest-500">Taxa do cartão</span><span className="tabular-nums">+ {brl(fee)}</span></p>
          <p className="flex justify-between"><span className="text-forest-500">Cliente paga</span><span className="tabular-nums">{brl(charged)}</span></p></div>}
        {ship === 'ask' && <label className="flex items-center gap-2 text-sm text-forest-600"><input type="checkbox" checked={send123} onChange={(e) => setSend123(e.target.checked)} /> Enviar já para a 123log separar e postar</label>}
        {ship === 'ask' && <input type="hidden" name="send123" value={send123 ? '1' : '0'} />}
        {ship === 'auto' && <p className="text-xs text-forest-500">O pedido entra confirmado e vai sozinho para a 123log.</p>}
        {/* "confirm" vem do botão usado: lançar confirma; rascunho não conta nas metas nem vai para a 123log */}
        <button name="confirm" value="1" onClick={() => setDraft(false)} className="btn w-full justify-center" disabled={pending || missing !== null}>
          {pending && !draft && <span className="h-3.5 w-3.5 animate-spin rounded-full border-2 border-current border-t-transparent" />} Lançar pedido
        </button>
        {missing && <p className="text-center text-xs text-forest-400">{missing}</p>}
        <button name="confirm" value="0" onClick={() => setDraft(true)} className="btn-secondary w-full justify-center" disabled={pending || noSale !== null}>{pending && draft ? 'Salvando…' : edit ? 'Salvar rascunho' : 'Salvar como rascunho'}</button>
        <p className="text-center text-xs text-forest-400">Rascunho não conta na meta e não é enviado até você confirmar.</p>
        <button type="button" disabled={missing !== null} onClick={() => navigator.clipboard.writeText(summary).then(() => setCopied(true))} className="btn-secondary w-full justify-center">{copied ? 'Resumo copiado ✓' : 'Copiar resumo para o WhatsApp'}</button>
        {state && !state.ok && <p role="status" className="text-sm text-red-600">{state.message}</p>}
      </aside>
    </form>
  );
}

function Option({ on, pick, title, big, small, warn }: { on: boolean; pick: () => void; title: string; big: string; small: string; warn?: boolean }) {
  return (
    <button type="button" role="radio" aria-checked={on} onClick={pick}
      className={`rounded-2xl border p-4 text-left transition ${on ? 'border-leaf-500 bg-lime-300/20' : 'border-forest-100 hover:border-forest-200'}`}>
      <span className="block text-sm font-semibold text-forest-900">{title}</span>
      <span className="mt-1 block text-lg font-extrabold tabular-nums text-forest-900">{big}</span>
      <span className={`block text-xs ${warn ? 'text-red-600' : 'text-forest-400'}`}>{small}</span>
    </button>
  );
}
