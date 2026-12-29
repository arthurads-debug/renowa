import Link from 'next/link';
import type { Attending, AttendingRow, AttendStage } from '@nutra/domain';
import { formatWa } from '@nutra/shared';
import { Icon } from '@/components/ui/icons';
import { Tone } from '@/components/ui/status-badge';
import { ago } from './live';
import { Since } from './since';

const STAGE: Record<AttendStage, { tone: 'ok' | 'bad'; label: string }> = { attending: { tone: 'ok', label: 'Em atendimento' }, waiting: { tone: 'bad', label: 'Sem atendimento' } };
/** Selo do cliente que passou pelo funil da ZiveChatz. */
export function StageBadge({ stage }: { stage: AttendStage | null }) {
  return stage && <Tone tone={STAGE[stage].tone}>{STAGE[stage].label}</Tone>;
}

const SHOWN = 8;
function Row({ r, now }: { r: AttendingRow; now: string }) {
  const wait = r.stage === 'waiting'; const late = wait || r.clientWaits; const at = (wait ? r.since : r.lastMessageAt).toISOString();
  return (
    <li><Link href={`/atendimentos/${r.id}`} className="group flex min-h-[60px] items-center gap-3 py-2.5">
      <span className={`fn-tile !h-10 !w-10 !rounded-[13px] text-[15px] font-bold is-${wait ? 'coral' : r.clientWaits ? 'amber' : 'leaf'}`}>{(r.name ?? '?').trim().charAt(0).toUpperCase()}</span>
      <span className="min-w-0 flex-1"><b className="block truncate text-[15px] font-semibold text-forest-900">{r.name ?? formatWa(r.waId)}</b>
        <span className="block truncate text-[13px] text-forest-500">{wait ? (r.replied ? 'escreveu depois do funil' : 'ainda não escreveu') : r.clientWaits ? 'o cliente falou por último' : `${r.assigneeName?.split(' ')[0] ?? 'Atendente'} respondeu ${ago(at, now)}`}</span></span>
      {late && <span className="shrink-0 text-right"><b className={`block text-[15px] font-bold ${wait ? 'lf-late' : 'text-forest-900'}`}><Since at={at} now={now} /></b><span className="block text-xs text-forest-500">esperando</span></span>}
      <span className="text-forest-400 transition group-hover:translate-x-0.5"><Icon name="next" /></span>
    </Link></li>
  );
}
function List({ id, title, text, count, tone, rows, now, href, empty }: { id: string; title: string; text: string; count: number; tone: 'coral' | 'leaf'; rows: AttendingRow[]; now: string; href: string; empty: string }) {
  return (
    <section className="card !px-[18px] !pb-2 !pt-[18px] lg:!px-[22px] lg:!pt-[22px]" aria-labelledby={id}>
      <div className="flex items-start justify-between gap-3">
        <div><h2 id={id} className="fn-h flex items-center gap-2.5">{title}<span className={`lf-count is-${count ? tone : 'none'}`}>{count.toLocaleString('pt-BR')}</span></h2><p className="mt-0.5 text-[13px] text-forest-500">{text}</p></div>
      </div>
      {rows.length === 0 ? <p className="flex items-center gap-2 py-5 text-sm text-leaf-600"><Icon name="check" />{empty}</p> : <ul className="mt-2 divide-y divide-forest-100">{rows.slice(0, SHOWN).map((r) => <Row key={r.id} r={r} now={now} />)}</ul>}
      {rows.length > SHOWN && <Link href={href} className="flex items-center justify-center gap-1.5 border-t border-forest-100 py-3 text-[13.5px] font-semibold text-leaf-600">Ver todos os {count.toLocaleString('pt-BR')} <Icon name="arrow" /></Link>}
    </section>
  );
}

/** Tempo real: quem terminou o funil, separado entre ninguém atendeu e em atendimento. */
export function AttendingPanel({ data, now }: { data: Attending; now: string }) {
  return (
    <div className="grid items-start gap-4 xl:grid-cols-2">
      <List id="sem-atendimento" title="Sem atendimento" text="Terminaram o funil e ninguém atendeu. Quem escreveu vem primeiro, depois os mais recentes." count={data.waiting} tone="coral" now={now}
        rows={data.rows.filter((r) => r.stage === 'waiting')} href="/atendimentos?caixa=waiting" empty="Ninguém esperando. Todos foram atendidos." />
      <List id="em-atendimento" title="Em atendimento" text={data.clientWaits ? `${data.clientWaits.toLocaleString('pt-BR')} ${data.clientWaits === 1 ? 'aguarda' : 'aguardam'} resposta. Saem daqui ao comprar ou após 24 h sem mensagem.` : 'Saem daqui ao comprar ou após 24 h sem mensagem.'} count={data.attending} tone="leaf" now={now}
        rows={data.rows.filter((r) => r.stage === 'attending')} href="/atendimentos?caixa=attending" empty="Ninguém em atendimento nas últimas 24 horas." />
    </div>
  );
}
