import type { Tx } from '@nutra/database';
import {
  addressInput, orderValueInput, customerFilter, customerInput, customerPrivateInput, dealInput, kitInput, moveDealInput, orderFilter, orderCancelInput, orderFreightInput, orderInput, orderPaymentMethodInput,
  orderReceiveInput, orderTransitionInput, phoneBR, pipelineInput, productInput, quickOrderInput, stageInput, uuid,
} from '@nutra/validation';
import { requirePermission } from './access';
import { DomainError, guard } from './errors';
import { myDefaultCreative } from './marketing';

const has = async (tx: Tx, org: string, perm: string) =>
  (await tx.query<{ ok: boolean }>('select private.has_permission($1, $2) as ok', [org, perm])).rows[0]?.ok === true;
const n = (v: unknown) => (v === null || v === undefined ? 0 : Number(v));

// =====================================================================
// Clientes
// =====================================================================
export interface CustomerRow { id: string; name: string; phone: string | null; email: string | null; tags: string[]; notes: string | null; ownerUserId: string | null; createdAt: Date; ordersCount: number; totalCents: number }

export async function listCustomers(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: CustomerRow[]; total: number }> {
  const f = customerFilter.parse(raw);
  await requirePermission(tx, org, 'customers.read');
  const q = f.q ? `%${f.q.toLowerCase()}%` : null;
  const qd = f.q ? f.q.replace(/\D/g, '') : '';
  const { rows } = await tx.query(`
    select c.id, c.name, c.phone, c.email, c.tags, c.notes, c.owner_user_id, c.created_at, count(*) over() as total,
           (select count(*) from public.orders o where o.customer_id = c.id and o.commercial_status = 'confirmed') as orders_count,
           (select coalesce(sum(o.total_cents), 0) from public.orders o where o.customer_id = c.id and o.commercial_status = 'confirmed') as total_cents
      from public.customers c
     where c.organization_id = $1
       and ($2::text is null or lower(c.name) like $2 or lower(coalesce(c.email, '')) like $2 or ($3 <> '' and c.phone like '%' || $3 || '%'))
     order by c.created_at desc limit $4 offset $5`, [org, q, qd, f.limit, f.offset]);
  return {
    total: n(rows[0]?.total),
    rows: rows.map((r) => ({ id: r.id, name: r.name, phone: r.phone, email: r.email, tags: r.tags, notes: r.notes, ownerUserId: r.owner_user_id, createdAt: r.created_at, ordersCount: n(r.orders_count), totalCents: n(r.total_cents) })),
  };
}

export async function getCustomer(tx: Tx, org: string, id: string) {
  uuid.parse(id);
  await requirePermission(tx, org, 'customers.read');
  const { rows } = await tx.query('select * from public.customers where organization_id = $1 and id = $2', [org, id]);
  if (!rows[0]) throw new DomainError('not_found', 'Cliente não encontrado.');
  const canPii = await has(tx, org, 'customers.pii');
  const priv = canPii ? (await tx.query('select cpf, birth_date from public.customer_private where customer_id = $1', [id])).rows[0] ?? null : null;
  const addresses = canPii ? (await tx.query('select * from public.customer_addresses where customer_id = $1 order by is_default desc, created_at', [id])).rows : [];
  return { customer: rows[0] as { id: string; name: string; phone: string | null; email: string | null; notes: string | null; tags: string[]; created_at: Date }, private: priv as { cpf: string | null; birth_date: Date | null } | null, addresses, canPii };
}

export async function createCustomer(tx: Tx, org: string, raw: unknown): Promise<string> {
  const c = customerInput.parse(raw);
  await requirePermission(tx, org, 'customers.manage');
  const { rows } = await guard(tx.query<{ id: string }>(
    'insert into public.customers (organization_id, name, phone, email, notes, tags, owner_user_id) values ($1,$2,$3,$4,$5,$6,auth.uid()) returning id',
    [org, c.name, c.phone ?? null, c.email ?? null, c.notes ?? null, c.tags]));
  return rows[0]!.id;
}

export async function updateCustomer(tx: Tx, org: string, id: string, raw: unknown): Promise<void> {
  uuid.parse(id);
  const c = customerInput.parse(raw);
  await requirePermission(tx, org, 'customers.manage');
  const r = await guard(tx.query('update public.customers set name=$3, phone=$4, email=$5, notes=$6, tags=$7 where organization_id=$1 and id=$2',
    [org, id, c.name, c.phone ?? null, c.email ?? null, c.notes ?? null, c.tags]));
  if (!r.rowCount) throw new DomainError('not_found', 'Cliente não encontrado.');
}

export async function saveCustomerPrivate(tx: Tx, org: string, id: string, raw: unknown): Promise<void> {
  uuid.parse(id);
  const p = customerPrivateInput.parse(raw);
  await requirePermission(tx, org, 'customers.pii');
  await requirePermission(tx, org, 'customers.manage');
  await guard(tx.query(`insert into public.customer_private (customer_id, organization_id, cpf, birth_date) values ($2, $1, $3, $4)
    on conflict (customer_id) do update set cpf = excluded.cpf, birth_date = excluded.birth_date`, [org, id, p.cpf ?? null, p.birthDate ?? null]));
}

export async function addAddress(tx: Tx, org: string, customerId: string, raw: unknown): Promise<string> {
  uuid.parse(customerId);
  const a = addressInput.parse(raw);
  await requirePermission(tx, org, 'customers.pii');
  await requirePermission(tx, org, 'customers.manage');
  await guard(tx.query('update public.customer_addresses set is_default = false where organization_id = $1 and customer_id = $2', [org, customerId]));
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.customer_addresses
    (organization_id, customer_id, label, zip, street, number, complement, district, city, state, is_default)
    values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true) returning id`,
    [org, customerId, a.label, a.zip, a.street, a.number, a.complement ?? null, a.district, a.city, a.state]));
  return rows[0]!.id;
}

export async function removeAddress(tx: Tx, org: string, addressId: string): Promise<void> {
  uuid.parse(addressId);
  await requirePermission(tx, org, 'customers.manage');
  const r = await guard(tx.query('delete from public.customer_addresses where organization_id = $1 and id = $2', [org, addressId]));
  if (!r.rowCount) throw new DomainError('not_found', 'Endereço não encontrado.');
}

// =====================================================================
// Produtos e kits
// =====================================================================
export async function listProducts(tx: Tx, org: string, onlyActive = false) {
  await requirePermission(tx, org, 'products.read').catch(async (e) => { if (!(await has(tx, org, 'orders.read'))) throw e; });
  const { rows } = await tx.query(`select id, sku, name, description, price_cents, cost_cents, weight_grams, active, created_at,
      (select coalesce(sum(i.quantity), 0) from public.order_items i join public.orders o on o.id = i.order_id
        where i.product_id = p.id and o.commercial_status = 'confirmed') as sold,
      (select s.quantity from public.stock_items s where s.product_id = p.id) as stock
    from public.products p where organization_id = $1 and ($2 = false or active) order by active desc, name`, [org, onlyActive]);
  return rows.map((r) => ({ id: r.id as string, sku: r.sku as string, name: r.name as string, description: r.description as string | null, priceCents: n(r.price_cents), costCents: n(r.cost_cents), weightGrams: r.weight_grams as number | null, active: r.active as boolean, sold: n(r.sold),
    /** saldo em estoque; null = produto ainda sem contagem (não controlado) */
    stock: r.stock === null || r.stock === undefined ? null : n(r.stock) }));
}

export async function saveProduct(tx: Tx, org: string, id: string | null, raw: unknown): Promise<string> {
  const p = productInput.parse(raw);
  await requirePermission(tx, org, 'products.manage');
  if (id) {
    uuid.parse(id);
    const r = await guard(tx.query(`update public.products set sku=$3, name=$4, description=$5, price_cents=$6, cost_cents=$7, weight_grams=$8, active=$9
      where organization_id=$1 and id=$2`, [org, id, p.sku, p.name, p.description ?? null, p.priceCents, p.costCents, p.weightGrams ?? null, p.active]));
    if (!r.rowCount) throw new DomainError('not_found', 'Produto não encontrado.');
    return id;
  }
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.products (organization_id, sku, name, description, price_cents, cost_cents, weight_grams, active)
    values ($1,$2,$3,$4,$5,$6,$7,$8) returning id`, [org, p.sku, p.name, p.description ?? null, p.priceCents, p.costCents, p.weightGrams ?? null, p.active]));
  return rows[0]!.id;
}

export async function listKits(tx: Tx, org: string, onlyActive = false) {
  await requirePermission(tx, org, 'products.read').catch(async (e) => { if (!(await has(tx, org, 'orders.read'))) throw e; });
  const { rows } = await tx.query(`select k.id, k.sku, k.name, k.description, k.price_cents, k.active,
      coalesce((select jsonb_agg(jsonb_build_object('productId', ki.product_id, 'name', p.name, 'quantity', ki.quantity, 'priceCents', p.price_cents) order by p.name)
        from public.kit_items ki join public.products p on p.id = ki.product_id where ki.kit_id = k.id), '[]') as items
    from public.kits k where k.organization_id = $1 and ($2 = false or k.active) order by k.active desc, k.name`, [org, onlyActive]);
  return rows.map((r) => ({ id: r.id as string, sku: r.sku as string, name: r.name as string, description: r.description as string | null, priceCents: n(r.price_cents), active: r.active as boolean,
    items: (r.items as { productId: string; name: string; quantity: number; priceCents: number }[]).map((i) => ({ ...i, priceCents: n(i.priceCents) })) }));
}

export async function saveKit(tx: Tx, org: string, id: string | null, raw: unknown): Promise<string> {
  const k = kitInput.parse(raw);
  await requirePermission(tx, org, 'products.manage');
  let kitId = id;
  if (kitId) {
    uuid.parse(kitId);
    const r = await guard(tx.query('update public.kits set sku=$3, name=$4, description=$5, price_cents=$6, active=$7 where organization_id=$1 and id=$2',
      [org, kitId, k.sku, k.name, k.description ?? null, k.priceCents, k.active]));
    if (!r.rowCount) throw new DomainError('not_found', 'Kit não encontrado.');
    await guard(tx.query('delete from public.kit_items where organization_id = $1 and kit_id = $2', [org, kitId]));
  } else {
    kitId = (await guard(tx.query<{ id: string }>('insert into public.kits (organization_id, sku, name, description, price_cents, active) values ($1,$2,$3,$4,$5,$6) returning id',
      [org, k.sku, k.name, k.description ?? null, k.priceCents, k.active]))).rows[0]!.id;
  }
  const merged = new Map<string, number>();
  for (const it of k.items) merged.set(it.productId, (merged.get(it.productId) ?? 0) + it.quantity);
  for (const [productId, quantity] of merged)
    await guard(tx.query('insert into public.kit_items (kit_id, organization_id, product_id, quantity) values ($1,$2,$3,$4)', [kitId, org, productId, quantity]));
  return kitId;
}

// =====================================================================
// Pedidos
// =====================================================================
export interface OrderRow { id: string; number: number; customerId: string; customerName: string | null; sellerName: string | null; sellerUserId: string | null; commercial: string; logistics: string; financial: string; totalCents: number; cardFeeCents: number; receivedCents: number; createdAt: Date; confirmedAt: Date | null;
  externalSource: string | null; externalCode: string | null; trackingCode: string | null; carrier: string | null; kit: string | null }

export async function listOrders(tx: Tx, org: string, raw: unknown = {}): Promise<{ rows: OrderRow[]; total: number }> {
  const f = orderFilter.parse(raw);
  await requirePermission(tx, org, 'orders.read');
  const num = f.q && /^#?\d+$/.test(f.q) ? Number(f.q.replace('#', '')) : null;
  const q = f.q && num === null ? `%${f.q.toLowerCase()}%` : null;
  const { rows } = await tx.query(`
    select o.id, o.number, o.customer_id, c.name as customer_name, coalesce(p.full_name, p.email) as seller_name, o.seller_user_id,
           o.commercial_status, o.logistics_status, o.financial_status, o.total_cents, o.card_fee_cents, o.received_cents, o.created_at, o.confirmed_at,
           o.external_source, o.external_code, o.tracking_code, o.carrier, count(*) over() as total,
           (select string_agg(i.kit_label, ' + ' order by i.total_cents desc, i.id) from public.order_items i where i.order_id = o.id) as kit
      from public.orders o left join public.customers c on c.id = o.customer_id left join public.profiles p on p.id = o.seller_user_id
     where o.organization_id = $1
       and ($2::bigint is null or o.number = $2) and ($3::text is null or lower(c.name) like $3 or lower(o.external_code) like $3 or lower(o.tracking_code) like $3)
       and ($4::text is null or o.commercial_status = $4) and ($5::text is null or o.logistics_status = $5)
       and ($6::text is null or o.financial_status = $6) and ($7 = false or o.seller_user_id = auth.uid())
       and ($10::uuid is null or o.customer_id = $10)
     order by o.created_at desc limit $8 offset $9`,
    [org, num, q, f.commercial ?? null, f.logistics ?? null, f.financial ?? null, f.mine, f.limit, f.offset, f.customerId ?? null]);
  return {
    total: n(rows[0]?.total),
    rows: rows.map((r) => ({ id: r.id, number: n(r.number), customerId: r.customer_id, customerName: r.customer_name, sellerName: r.seller_name, sellerUserId: r.seller_user_id,
      commercial: r.commercial_status, logistics: r.logistics_status, financial: r.financial_status, totalCents: n(r.total_cents), cardFeeCents: n(r.card_fee_cents), receivedCents: n(r.received_cents), createdAt: r.created_at, confirmedAt: r.confirmed_at,
      externalSource: r.external_source, externalCode: r.external_code, trackingCode: r.tracking_code, carrier: r.carrier, kit: r.kit })),
  };
}

export async function getOrder(tx: Tx, org: string, id: string) {
  uuid.parse(id);
  await requirePermission(tx, org, 'orders.read');
  const { rows } = await tx.query(`select o.*, c.name as customer_name, c.phone as customer_phone, coalesce(p.full_name, p.email) as seller_name,
           cp.name as campaign_name
      from public.orders o left join public.customers c on c.id = o.customer_id left join public.profiles p on p.id = o.seller_user_id
      left join public.campaigns cp on cp.id = o.campaign_id
     where o.organization_id = $1 and o.id = $2`, [org, id]);
  const o = rows[0];
  if (!o) throw new DomainError('not_found', 'Pedido não encontrado.');
  const items = (await tx.query('select id, description, quantity, unit_price_cents, total_cents, product_id, kit_id, kit_label from public.order_items where order_id = $1 order by description', [id])).rows;
  const history = (await tx.query(`select h.id, h.axis, h.from_status, h.to_status, h.amount_cents, h.note, h.occurred_at, coalesce(p.full_name, p.email) as actor
      from public.order_status_history h left join public.profiles p on p.id = h.actor_user_id where h.order_id = $1 order by h.id desc`, [id])).rows;
  const changes = (await tx.query(`select v.id, v.old_total_cents, v.new_total_cents, v.old_card_fee_cents, v.new_card_fee_cents, v.reason, v.created_at, coalesce(p.full_name, p.email) as actor
      from public.order_value_changes v left join public.profiles p on p.id = v.actor_user_id where v.organization_id = $1 and v.order_id = $2 order by v.id desc`, [org, id])).rows;
  const canPii = await has(tx, org, 'customers.pii');
  const canFinance = await has(tx, org, 'finance.read');
  const paidBy = canFinance ? (await tx.query<{ method: string; cents: string }>(`select method, sum(amount_cents) as cents from public.order_payments
      where organization_id = $1 and order_id = $2 group by method order by 2 desc`, [org, id])).rows : [];
  return {
    order: {
      id: o.id as string, number: n(o.number), customerId: o.customer_id as string, customerName: o.customer_name as string | null, customerPhone: o.customer_phone as string | null,
      sellerName: o.seller_name as string | null, commercial: o.commercial_status as string, logistics: o.logistics_status as string, financial: o.financial_status as string,
      subtotalCents: n(o.subtotal_cents), discountCents: n(o.discount_cents), shippingCents: n(o.shipping_cents), totalCents: n(o.total_cents), cardFeeCents: n(o.card_fee_cents), receivedCents: n(o.received_cents),
      shippingAddress: canPii ? (o.shipping_address as Record<string, string> | null) : null, hasAddress: o.shipping_address !== null,
      notes: o.notes as string | null, createdAt: o.created_at as Date, confirmedAt: o.confirmed_at as Date | null, deliveredAt: o.delivered_at as Date | null, receivedAt: o.received_at as Date | null,
      conversationId: o.conversation_id as string | null, campaignId: o.campaign_id as string | null, campaignName: o.campaign_name as string | null,
      attribution: o.attribution as string | null, paymentMethod: (o.payment_method as string | null) ?? null, sellerUserId: o.seller_user_id as string | null,
      paidBy: paidBy.map((p) => ({ method: p.method, cents: n(p.cents) })),
      handlingCostCents: !canFinance || o.handling_cost_cents === null || o.handling_cost_cents === undefined ? null : n(o.handling_cost_cents),
      freightCostCents: !canFinance || o.freight_cost_cents === null || o.freight_cost_cents === undefined ? null : n(o.freight_cost_cents),
    },
    items: items.map((i) => ({ id: i.id as string, description: i.description as string, quantity: i.quantity as number, unitPriceCents: n(i.unit_price_cents), totalCents: n(i.total_cents), isKit: i.kit_id !== null, productId: i.product_id as string | null, kitId: i.kit_id as string | null, kitLabel: i.kit_label as string | null })),
    valueChanges: changes.map((v) => ({ id: n(v.id), oldTotalCents: n(v.old_total_cents), newTotalCents: n(v.new_total_cents), oldCardFeeCents: n(v.old_card_fee_cents), newCardFeeCents: n(v.new_card_fee_cents),
      reason: v.reason as string, at: v.created_at as Date, actor: v.actor as string | null })),
    history: history.map((h) => ({ id: n(h.id), axis: h.axis as string, from: h.from_status as string | null, to: h.to_status as string, amountCents: h.amount_cents === null ? null : n(h.amount_cents), note: h.note as string | null, at: h.occurred_at as Date, actor: h.actor as string | null })),
  };
}

/** Rascunho → valor da venda no preço do kit; o excedente é taxa do cartão ou, em avulsos somados pela tabela, só some. */
const settleValue = (tx: Tx, org: string, orderId: string, cardTotalCents: number | null, extraIsFee: boolean) =>
  guard(tx.query('select public.order_settle_value($1,$2,$3,$4)', [org, orderId, cardTotalCents, extraIsFee]));

export async function createOrder(tx: Tx, org: string, raw: unknown): Promise<string> {
  const id = await insertOrder(tx, org, raw);
  await settleValue(tx, org, id, null, false);
  return id;
}

async function insertOrder(tx: Tx, org: string, raw: unknown): Promise<string> {
  const o = orderInput.parse(raw);
  await requirePermission(tx, org, 'orders.create');
  const items = o.items.map((i) => ({ product_id: i.productId ?? null, kit_id: i.kitId ?? null, quantity: i.quantity }));
  const { rows } = await guard(tx.query<{ id: string }>('select public.create_order($1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9) as id',
    [org, o.customerId, JSON.stringify(items), o.discountCents, o.shippingCents, o.notes ?? null, o.addressId ?? null, o.dealId ?? null, o.sellerId ?? null]));
  if (o.conversationId) await guard(tx.query('select public.order_attach_conversation($1,$2,$3)', [org, rows[0]!.id, o.conversationId]));
  return rows[0]!.id;
}

export async function transitionOrder(tx: Tx, org: string, raw: unknown): Promise<void> {
  const t = orderTransitionInput.parse(raw);
  await requirePermission(tx, org, 'orders.read');
  await guard(tx.query('select public.order_transition($1,$2,$3,$4,$5)', [org, t.orderId, t.axis, t.to, t.note ?? null]));
}

export async function receiveOrder(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = orderReceiveInput.parse(raw);
  await requirePermission(tx, org, 'finance.manage');
  // data local da organização → timestamptz no banco; data futura é recusada por public.order_receive
  await guard(tx.query(`select public.order_receive($1,$2,$3,$4,$5, case when $6::text is null then null
      when length($6) = 10 and $6::date = (now() at time zone (select timezone from public.organizations where id = $1))::date then now()
      when length($6) = 10 then ($6 || 'T12:00')::timestamp at time zone (select timezone from public.organizations where id = $1)
      else $6::timestamp at time zone (select timezone from public.organizations where id = $1) end)`,
    [org, r.orderId, r.amountCents, r.note ?? null, r.method, r.paidAt ?? null]));
}

/** Cancela antes do envio (quem vendeu ou a gestão). Se já estava na 123log, o gatilho do banco pede a suspensão lá. */
export async function cancelOrder(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = orderCancelInput.parse(raw);
  await requirePermission(tx, org, 'orders.read');
  await guard(tx.query('select public.order_cancel($1,$2,$3)', [org, r.orderId, r.reason]));
}

/** Forma de pagamento combinada com o cliente (só controle). O banco confere: quem vendeu, gestão ou financeiro. */
export async function setOrderPaymentMethod(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = orderPaymentMethodInput.parse(raw);
  await requirePermission(tx, org, 'orders.read');
  await guard(tx.query('select public.order_payment_method($1,$2,$3)', [org, r.orderId, r.method ?? null]));
}

/** Muda o valor da venda e a taxa do cartão (desconto, kit personalizado). Confirmado: só a gestão. Fica registrado com o motivo. */
export async function changeOrderValue(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = orderValueInput.parse(raw);
  await requirePermission(tx, org, 'orders.read');
  await guard(tx.query('select public.order_change_value($1,$2,$3,$4,$5)', [org, r.orderId, r.totalCents, r.cardFeeCents, r.reason]));
}

/** Quanto a empresa paga para entregar o pedido (não é o frete cobrado do cliente). */
export async function setOrderFreightCost(tx: Tx, org: string, raw: unknown): Promise<void> {
  const r = orderFreightInput.parse(raw);
  await requirePermission(tx, org, 'finance.manage');
  await guard(tx.query('select public.order_freight_cost($1,$2,$3)', [org, r.orderId, r.freightCents]));
}

// =====================================================================
// CRM
// =====================================================================
export async function getBoard(tx: Tx, org: string, pipelineId?: string) {
  await requirePermission(tx, org, 'crm.read');
  const pipelines = (await tx.query('select id, name from public.pipelines where organization_id = $1 and not archived order by position, created_at', [org])).rows as { id: string; name: string }[];
  const current = pipelines.find((p) => p.id === pipelineId) ?? pipelines[0];
  if (!current) return { pipelines, current: null, stages: [] };
  const stages = (await tx.query('select id, name, kind, position from public.pipeline_stages where pipeline_id = $1 order by position', [current.id])).rows;
  const deals = (await tx.query(`select d.id, d.title, d.value_cents, d.stage_id, d.status, d.owner_user_id, d.created_by, d.customer_id, c.name as customer_name,
        coalesce(p.full_name, p.email) as owner_name, d.updated_at
      from public.deals d left join public.customers c on c.id = d.customer_id left join public.profiles p on p.id = d.owner_user_id
     where d.pipeline_id = $1 order by d.updated_at desc`, [current.id])).rows;
  return {
    pipelines, current,
    stages: stages.map((s) => ({ id: s.id as string, name: s.name as string, kind: s.kind as 'open' | 'won' | 'lost',
      deals: deals.filter((d) => d.stage_id === s.id).map((d) => ({ id: d.id as string, title: d.title as string, valueCents: n(d.value_cents), customerName: d.customer_name as string | null,
        ownerName: d.owner_name as string | null, ownerUserId: d.owner_user_id as string | null, createdBy: d.created_by as string | null, updatedAt: d.updated_at as Date })) })),
  };
}

export async function createPipeline(tx: Tx, org: string, raw: unknown): Promise<string> {
  const p = pipelineInput.parse(raw);
  await requirePermission(tx, org, 'crm.manage');
  const id = (await guard(tx.query<{ id: string }>('insert into public.pipelines (organization_id, name, position) values ($1, $2, (select coalesce(max(position), 0) + 1 from public.pipelines where organization_id = $1)) returning id', [org, p.name]))).rows[0]!.id;
  await guard(tx.query(`insert into public.pipeline_stages (organization_id, pipeline_id, name, position, kind) values
    ($1,$2,'Novo',1,'open'),($1,$2,'Ganho',2,'won'),($1,$2,'Perdido',3,'lost')`, [org, id]));
  return id;
}

export async function addStage(tx: Tx, org: string, raw: unknown): Promise<string> {
  const s = stageInput.parse(raw);
  await requirePermission(tx, org, 'crm.manage');
  // novas etapas abertas entram antes das etapas de fechamento
  const { rows } = await guard(tx.query<{ id: string }>(`with mx as (
      select coalesce(max(position) filter (where kind = 'open'), 0) + 1 as pos from public.pipeline_stages where pipeline_id = $2)
    , shift as (update public.pipeline_stages set position = position + 1 where pipeline_id = $2 and position >= (select pos from mx) and $4 = 'open')
    insert into public.pipeline_stages (organization_id, pipeline_id, name, position, kind)
    values ($1, $2, $3, case when $4 = 'open' then (select pos from mx) else (select coalesce(max(position), 0) + 100 from public.pipeline_stages where pipeline_id = $2) end, $4)
    returning id`, [org, s.pipelineId, s.name, s.kind]));
  return rows[0]!.id;
}

export async function removeStage(tx: Tx, org: string, stageId: string): Promise<void> {
  uuid.parse(stageId);
  await requirePermission(tx, org, 'crm.manage');
  const r = await guard(tx.query('delete from public.pipeline_stages where organization_id = $1 and id = $2', [org, stageId]));
  if (!r.rowCount) throw new DomainError('not_found', 'Etapa não encontrada.');
}

export async function createDeal(tx: Tx, org: string, raw: unknown): Promise<string> {
  const d = dealInput.parse(raw);
  await requirePermission(tx, org, 'crm.read');
  const { rows } = await guard(tx.query<{ id: string }>(`insert into public.deals (organization_id, pipeline_id, stage_id, title, value_cents, customer_id, owner_user_id)
    values ($1,$2,$3,$4,$5,$6,coalesce($7, auth.uid())) returning id`, [org, d.pipelineId, d.stageId, d.title, d.valueCents, d.customerId ?? null, d.ownerId ?? null]));
  return rows[0]!.id;
}

export async function moveDeal(tx: Tx, org: string, raw: unknown): Promise<void> {
  const m = moveDealInput.parse(raw);
  await requirePermission(tx, org, 'crm.read');
  const r = await guard(tx.query(`update public.deals set stage_id = $3 where organization_id = $1 and id = $2
     and exists (select 1 from public.pipeline_stages s where s.id = $3 and s.pipeline_id = deals.pipeline_id)`, [org, m.dealId, m.stageId]));
  if (!r.rowCount) throw new DomainError('forbidden', 'Você não pode mover este negócio (só o responsável ou quem configura o CRM).');
}

/** Pessoas ativas da organização (para escolher responsáveis). Sem dados de clientes. */
export async function listActiveMembers(tx: Tx, org: string): Promise<{ userId: string; name: string; role: string; photo: string | null }[]> {
  const { rows } = await tx.query(`select d.user_id, d.name, d.role_key, case when private.can_see_photo(d.user_id) then p.photo_version end as photo_version from public.member_directory($1) d
    left join public.profiles p on p.id = d.user_id order by d.name`, [org]);
  return rows.map((r) => ({ userId: r.user_id, name: r.name, role: r.role_key, photo: r.photo_version ?? null }));
}

/**
 * Lançamento rápido pela vendedora: acha o cliente pelo telefone (ou cadastra), guarda o CPF e o endereço,
 * cria o pedido em nome de quem lançou e, por padrão, já confirma (vai para "aguardando envio").
 * Tudo na mesma transação: se algo falhar, nada fica pela metade.
 */
export async function quickOrder(tx: Tx, org: string, raw: unknown): Promise<string> {
  const q = quickOrderInput.parse(raw);
  await requirePermission(tx, org, 'orders.create');
  await requirePermission(tx, org, 'customers.manage');
  await requirePermission(tx, org, 'customers.pii');
  const found = await tx.query<{ id: string }>('select id from public.customers where organization_id = $1 and phone = $2', [org, q.phone]);
  let customerId = found.rows[0]?.id;
  if (!customerId) {
    const { rows } = await guard(tx.query<{ id: string }>(
      'insert into public.customers (organization_id, name, phone, owner_user_id) values ($1,$2,$3,auth.uid()) returning id', [org, q.name, q.phone]));
    customerId = rows[0]!.id;
  } else if (q.orderId) {
    // editando: corrige o nome só do cliente que já era o deste rascunho
    await guard(tx.query(`update public.customers set name = $3 where organization_id = $1 and id = $2 and name is distinct from $3
      and exists (select 1 from public.orders where organization_id = $1 and id = $4 and customer_id = $2 and commercial_status = 'draft')`, [org, customerId, q.name, q.orderId]));
  }
  if (q.cpf) {
    await guard(tx.query(`insert into public.customer_private (customer_id, organization_id, cpf) values ($2, $1, $3)
      on conflict (customer_id) do update set cpf = excluded.cpf`, [org, customerId, q.cpf]));
  }
  const same = await tx.query<{ id: string }>(`select id from public.customer_addresses where organization_id = $1 and customer_id = $2
      and zip = $3 and lower(trim(street)) = lower($4) and lower(trim(number)) = lower($5) and coalesce(lower(trim(complement)), '') = lower($6) limit 1`,
    [org, customerId, q.zip, q.street, q.number, q.complement ?? '']);
  let addressId = same.rows[0]?.id;
  if (addressId) {
    await guard(tx.query('update public.customer_addresses set is_default = (id = $3) where organization_id = $1 and customer_id = $2', [org, customerId, addressId]));
  } else {
    addressId = await addAddress(tx, org, customerId, { label: 'Entrega', zip: q.zip, street: q.street, number: q.number, complement: q.complement,
      district: q.district, city: q.city, state: q.state });
  }
  let { discountCents, shippingCents } = q; let reprice = false;
  if (q.agreedCents !== undefined) {
    if (q.agreedCents <= 0) throw new DomainError('invalid', 'Informe o valor combinado com o cliente.');
    const table = n((await tx.query(`select coalesce(sum(x.q * coalesce(p.price_cents, k.price_cents)), 0) as s
        from jsonb_to_recordset($2::jsonb) as x(p uuid, k uuid, q int)
        left join public.products p on p.id = x.p and p.organization_id = $1 left join public.kits k on k.id = x.k and k.organization_id = $1`,
      [org, JSON.stringify(q.items.map((i) => ({ p: i.productId ?? null, k: i.kitId ?? null, q: i.quantity })))])).rows[0]!.s);
    // kit abaixo da tabela: desconto de verdade. Quantidade avulsa ou valor acima da tabela: o combinado é o próprio preço
    reprice = q.agreedCents > table || q.items.every((i) => i.productId);
    discountCents = reprice ? 0 : table - q.agreedCents; shippingCents = 0;
  }
  let orderId = q.orderId;
  if (orderId) {
    await guard(tx.query('select public.order_draft_update($1,$2,$3,$4::jsonb,$5,$6,$7,$8)', [org, orderId, customerId,
      JSON.stringify(q.items.map((i) => ({ product_id: i.productId ?? null, kit_id: i.kitId ?? null, quantity: i.quantity }))), discountCents, shippingCents, q.notes ?? null, addressId]));
  } else orderId = await insertOrder(tx, org, { customerId, addressId, items: q.items, discountCents, shippingCents, notes: q.notes });
  if (reprice) await guard(tx.query('select public.order_set_agreed($1,$2,$3)', [org, orderId, q.agreedCents]));
  if (q.paymentMethod || q.orderId) await setOrderPaymentMethod(tx, org, { orderId, method: q.paymentMethod });
  // campo enviado (mesmo vazio) é escolha de quem lançou; sem o campo, vale o criativo único da vendedora
  const chose = typeof raw === 'object' && raw !== null && 'creative' in raw;
  const creative = q.creative ?? (chose || q.orderId ? null : await myDefaultCreative(tx, org));
  if (creative || q.orderId) await guard(tx.query('select public.order_set_creative($1,$2,$3)', [org, orderId, creative]));
  // 4 e 6 frascos valem sempre o preço do kit: o que passar disso é taxa do parcelamento, fora da conta
  await settleValue(tx, org, orderId, q.cardTotalCents || null, q.agreedCents !== undefined);
  if (q.confirm) await transitionOrder(tx, org, { orderId, axis: 'commercial', to: 'confirmed', note: 'Lançado pela vendedora' });
  return orderId;
}

/** Cliente pelo telefone, para o lançamento rápido preencher nome, CPF e último endereço. Sem permissão de dados pessoais, só o nome. */
export async function findCustomerByPhone(tx: Tx, org: string, rawPhone: string) {
  await requirePermission(tx, org, 'customers.read');
  const parsed = phoneBR.safeParse(rawPhone);
  if (!parsed.success) return null;
  const { rows } = await tx.query<{ id: string; name: string }>('select id, name from public.customers where organization_id = $1 and phone = $2', [org, parsed.data]);
  const c = rows[0];
  if (!c) return null;
  const pii = await has(tx, org, 'customers.pii');
  if (!pii) return { id: c.id, name: c.name, cpf: null, address: null };
  const cpf = (await tx.query<{ cpf: string | null }>('select cpf from public.customer_private where customer_id = $1', [c.id])).rows[0]?.cpf ?? null;
  const a = (await tx.query(`select zip, street, number, complement, district, city, state from public.customer_addresses
      where organization_id = $1 and customer_id = $2 order by is_default desc, updated_at desc limit 1`, [org, c.id])).rows[0] ?? null;
  return { id: c.id, name: c.name, cpf, address: a as { zip: string; street: string; number: string; complement: string | null; district: string; city: string; state: string } | null };
}
