import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Db } from '@nutra/database';
import { createOrganization, dashboardSummary, executiveSummary, financeSummary } from '@nutra/domain';
import { ALL_PERMISSIONS } from '@nutra/shared';
import { asUser, createUser, hasDb, testDb, uniqueSlug, allowOrgCreation } from '../support/db';

const d = hasDb() ? describe : describe.skip;
const day = (offset: number) => new Date(Date.now() + offset * 86400000).toISOString().slice(0, 10);

d('Painéis com período escolhido (ontem, semana, mês, 3/6 meses, ano, personalizado)', () => {
  let db: Db; let org: string; let owner: { id: string; email: string };
  beforeAll(async () => {
    db = testDb();
    owner = await createUser(db, 'periodo');
    await allowOrgCreation(db, owner.id);
    org = await asUser(db, owner.id, (tx) => createOrganization(tx, { name: 'Período', slug: uniqueSlug('periodo') }));
  });
  afterAll(() => db.end());

  it('visão geral e financeiro cobrem exatamente o período; datas invertidas são corrigidas; até 401 dias', async () => {
    const p = { from: day(-89), to: day(0) };
    const s = await asUser(db, owner.id, (tx) => dashboardSummary(tx, org, p));
    expect(s.series).toHaveLength(90);
    expect(s.monthStart.slice(0, 10)).toBe(p.from);
    expect(s.periodEnd.slice(0, 10)).toBe(p.to);
    const one = await asUser(db, owner.id, (tx) => dashboardSummary(tx, org, { from: day(-1), to: day(-1) }));
    expect(one.series).toHaveLength(1);
    const inverted = await asUser(db, owner.id, (tx) => dashboardSummary(tx, org, { from: day(0), to: day(-6) }));
    expect(inverted.series).toHaveLength(7);
    const long = await asUser(db, owner.id, (tx) => dashboardSummary(tx, org, { from: day(-900), to: day(0) }));
    expect(long.series).toHaveLength(401);
    const f = await asUser(db, owner.id, (tx) => financeSummary(tx, org, p));
    expect(f.series).toHaveLength(90);
    expect(f.receivedMonthCents).toBe(0);
    // sem período: continua o mês atual com 30 dias de série
    expect((await asUser(db, owner.id, (tx) => dashboardSummary(tx, org))).series).toHaveLength(30);
    await expect(asUser(db, owner.id, (tx) => dashboardSummary(tx, org, { from: 'ontem', to: day(0) }))).rejects.toThrow();
  });

  it('página inicial: blocos "no período" seguem o período escolhido', async () => {
    const p = { from: day(-180), to: day(0) };
    const s = await asUser(db, owner.id, (tx) => executiveSummary(tx, org, new Set(ALL_PERMISSIONS), p));
    expect(s.monthStart.slice(0, 10)).toBe(p.from);
    expect(s.periodEnd.slice(0, 10)).toBe(p.to);
    expect(s.sales?.series).toHaveLength(14);
  });
});
