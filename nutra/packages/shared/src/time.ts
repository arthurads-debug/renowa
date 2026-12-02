/** Timestamps são armazenados em UTC; exibição e "dia de negócio" usam America/Belem. */
export const BUSINESS_TZ = 'America/Belem';

export function formatDateTime(iso: string | Date, tz = BUSINESS_TZ): string {
  return new Intl.DateTimeFormat('pt-BR', { timeZone: tz, dateStyle: 'short', timeStyle: 'medium' }).format(new Date(iso));
}

/** Data (YYYY-MM-DD) do dia de negócio no fuso informado. */
export function businessDate(at: Date = new Date(), tz = BUSINESS_TZ): string {
  const parts = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(at);
  const get = (t: string) => parts.find((p) => p.type === t)!.value;
  return `${get('year')}-${get('month')}-${get('day')}`;
}
