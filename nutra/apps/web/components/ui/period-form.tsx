/** Filtro de período (GET) usado em desempenho, comissões e relatórios. */
export function PeriodForm({ from, to, children }: { from: string; to: string; children?: React.ReactNode }) {
  return (
    <form className="card flex flex-wrap items-end gap-3">
      <label className="label">De<input type="date" name="de" defaultValue={from} className="input mt-1" /></label>
      <label className="label">Até<input type="date" name="ate" defaultValue={to} className="input mt-1" /></label>
      {children}
      <button className="btn-secondary">Aplicar</button>
    </form>
  );
}
