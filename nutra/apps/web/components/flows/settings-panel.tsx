'use client';
import { DISTRIBUTION_MODES, MESSAGE_KINDS, REENTRY, type FlowSettings } from '@nutra/validation';
import type { EditorOptions } from './model';

const KIND_LABEL: Record<string, string> = {
  text: 'Texto', image: 'Imagem', audio: 'Áudio', video: 'Vídeo', document: 'Documento', button: 'Botão de modelo', interactive: 'Botão/lista', sticker: 'Figurinha',
  location: 'Localização', contacts: 'Contato', reaction: 'Reação', other: 'Outros',
};
const sm = 'input !rounded-lg !px-2.5 !py-1.5 !text-[13px]';
const list = (s: string) => s.split(',').map((x) => x.trim()).filter(Boolean);

function Sec({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className="grid gap-2.5 border-b border-forest-100/80 pb-4"><h4 className="text-[11px] font-bold uppercase tracking-wider text-forest-400">{title}</h4>{children}</section>;
}
function L({ label, help, children }: { label: string; help?: string; children: React.ReactNode }) {
  return <label className="grid gap-1"><span className="text-[12px] font-semibold text-forest-700">{label}</span>{children}{help && <span className="text-[11.5px] text-forest-400">{help}</span>}</label>;
}

export function SettingsPanel({ s, onChange, opts, readOnly }: { s: FlowSettings; onChange: (s: FlowSettings) => void; opts: EditorOptions; readOnly: boolean }) {
  const set = (p: Partial<FlowSettings>) => onChange({ ...s, ...p });
  return (
    <fieldset disabled={readOnly} className="grid gap-4">
      <Sec title="Entrada">
        <L label="Canal"><select className={sm} value={s.channel} onChange={(e) => set({ channel: e.target.value as FlowSettings['channel'] })}>
          <option value="whatsapp">WhatsApp</option><option value="internal">Só interno (sem mensagens)</option></select></L>
        <L label="Prioridade (0–100)" help="Quando dois fluxos casam com a mesma mensagem, vale o de maior prioridade.">
          <input type="number" min={0} max={100} className={sm} value={s.priority} onChange={(e) => set({ priority: Number(e.target.value) || 0 })} /></L>
        <L label="Só contatos com uma destas etiquetas" help="Vazio = todos."><input className={sm} defaultValue={s.filters.tagsAny.join(', ')} list="flow-tags" onBlur={(e) => set({ filters: { ...s.filters, tagsAny: list(e.target.value) } })} /></L>
        <L label="Ignorar contatos com estas etiquetas"><input className={sm} defaultValue={s.filters.excludeTags.join(', ')} onBlur={(e) => set({ filters: { ...s.filters, excludeTags: list(e.target.value) } })} /></L>
        <label className="flex items-center gap-2 text-[13px] text-forest-700"><input type="checkbox" className="accent-leaf-600" checked={s.filters.onlyWithoutAssignee} onChange={(e) => set({ filters: { ...s.filters, onlyWithoutAssignee: e.target.checked } })} /> Só conversas sem atendente</label>
        <L label="Repetição" help="O que acontece se o gatilho disparar de novo para o mesmo contato.">
          <select className={sm} value={s.reentry} onChange={(e) => set({ reentry: e.target.value as FlowSettings['reentry'] })}>{Object.entries(REENTRY).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></L>
        {s.reentry === 'cooldown' && <L label="Intervalo mínimo (minutos)"><input type="number" min={1} className={sm} value={s.cooldownMinutes} onChange={(e) => set({ cooldownMinutes: Number(e.target.value) || 1 })} /></L>}
        <L label="Ignorar gatilho repetido em (minutos)" help="Evita começar duas vezes pela mesma mensagem duplicada."><input type="number" min={0} max={1440} className={sm} value={s.dedupMinutes} onChange={(e) => set({ dedupMinutes: Number(e.target.value) || 0 })} /></L>
        <L label="Fuso horário"><input className={sm} value={s.timezone} onChange={(e) => set({ timezone: e.target.value })} /></L>
      </Sec>
      <Sec title="Respostas do contato">
        <div className="grid gap-1"><span className="text-[12px] font-semibold text-forest-700">Tipos aceitos</span>
          <div className="flex flex-wrap gap-1">{MESSAGE_KINDS.map((k) => { const on = s.acceptedKinds.includes(k); return (
            <button key={k} type="button" onClick={() => set({ acceptedKinds: on ? (s.acceptedKinds.length > 1 ? s.acceptedKinds.filter((x) => x !== k) : s.acceptedKinds) : [...s.acceptedKinds, k] })}
              className={`rounded-lg px-2 py-1 text-[11.5px] font-semibold ${on ? 'bg-leaf-600 text-white' : 'bg-forest-50 text-forest-500'}`}>{KIND_LABEL[k] ?? k}</button>); })}</div></div>
        <L label="Respostas inválidas antes de desistir"><input type="number" min={1} max={10} className={sm} value={s.invalidLimit} onChange={(e) => set({ invalidLimit: Number(e.target.value) || 1 })} /></L>
        <L label="Mensagem para resposta inválida"><textarea className={sm} rows={2} value={s.messages.invalid} onChange={(e) => set({ messages: { ...s.messages, invalid: e.target.value } })} /></L>
        <L label="Encerrar por inatividade depois de" help="Desmarque para esperar sem limite (até o tempo máximo do fluxo).">
          <div className="flex items-center gap-1.5">
            <input type="checkbox" className="accent-leaf-600" checked={!!s.inactivity} onChange={(e) => set({ inactivity: e.target.checked ? { amount: 30, unit: 'm' } : null })} />
            {s.inactivity && <><input type="number" min={1} className={`${sm} w-20`} value={s.inactivity.amount} onChange={(e) => set({ inactivity: { ...s.inactivity!, amount: Math.max(1, Number(e.target.value) || 1) } })} />
              <select className={sm} value={s.inactivity.unit} onChange={(e) => set({ inactivity: { ...s.inactivity!, unit: e.target.value as 'm' } })}><option value="m">minutos</option><option value="h">horas</option><option value="d">dias</option></select></>}
          </div></L>
        <L label="Mensagem ao encerrar por inatividade" help="Vazio = encerra sem avisar."><textarea className={sm} rows={2} value={s.messages.inactivity} onChange={(e) => set({ messages: { ...s.messages, inactivity: e.target.value } })} /></L>
        <L label="Palavras que encerram o fluxo"><input className={sm} defaultValue={s.closeWords.join(', ')} onBlur={(e) => set({ closeWords: list(e.target.value) })} /></L>
        <L label="Mensagem ao encerrar por palavra"><textarea className={sm} rows={2} value={s.messages.closing} onChange={(e) => set({ messages: { ...s.messages, closing: e.target.value } })} /></L>
      </Sec>
      <Sec title="Falhas e limites">
        <label className="flex items-center gap-2 text-[13px] text-forest-700"><input type="checkbox" className="accent-leaf-600" checked={s.failure.transfer} onChange={(e) => set({ failure: { ...s.failure, transfer: e.target.checked } })} /> Em falha sem saída de erro, passar para a equipe</label>
        {s.failure.transfer && <>
          <L label="Setor"><select className={sm} value={s.failure.departmentId ?? ''} onChange={(e) => set({ failure: { ...s.failure, departmentId: e.target.value || null } })}>
            <option value="">Equipe (distribuição padrão)</option>{opts.departments.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></L>
          <L label="Distribuição"><select className={sm} value={s.failure.mode} onChange={(e) => set({ failure: { ...s.failure, mode: e.target.value as FlowSettings['failure']['mode'] } })}>
            {Object.entries(DISTRIBUTION_MODES).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</select></L>
        </>}
        <L label="Máximo de mensagens por execução"><input type="number" min={1} max={200} className={sm} value={s.maxMessages} onChange={(e) => set({ maxMessages: Number(e.target.value) || 1 })} /></L>
        <L label="Duração máxima (horas)"><input type="number" min={1} max={720} className={sm} value={s.maxDurationHours} onChange={(e) => set({ maxDurationHours: Number(e.target.value) || 1 })} /></L>
        <label className="flex items-center gap-2 text-[13px] text-forest-700"><input type="checkbox" className="accent-leaf-600" checked={s.allowOrderCreation} onChange={(e) => set({ allowOrderCreation: e.target.checked })} /> Permitir que este fluxo crie pedidos</label>
        <p className="text-[11.5px] text-forest-400">O fluxo para sozinho quando alguém da equipe responde na conversa.</p>
      </Sec>
      <datalist id="flow-tags">{opts.tags.map((t) => <option key={t} value={t} />)}</datalist>
    </fieldset>
  );
}
