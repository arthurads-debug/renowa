'use client';
import { useState } from 'react';

/** Valor para colar em outro painel, com botão Copiar. */
export function CopyField({ label, value, disabled = false }: { label: string; value: string; disabled?: boolean }) {
  const [done, setDone] = useState(false);
  return (
    <div className="space-y-1">
      <p className="text-xs font-semibold text-forest-500">{label}</p>
      <div className="flex items-center gap-2">
        <code className="min-w-0 flex-1 truncate rounded-lg bg-forest-50 px-3 py-2 font-mono text-xs text-forest-800" title={value}>{value}</code>
        {!disabled && (
          <button type="button" className="btn-secondary px-3 py-1.5 text-xs"
            onClick={() => { void navigator.clipboard.writeText(value).then(() => { setDone(true); setTimeout(() => setDone(false), 1500); }); }}>
            {done ? 'Copiado' : 'Copiar'}
          </button>
        )}
      </div>
    </div>
  );
}
