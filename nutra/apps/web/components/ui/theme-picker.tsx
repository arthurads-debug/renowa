'use client';
import { useState } from 'react';
import { THEME_COOKIE, THEMES, type Theme } from '@/lib/theme';
import { Icon } from './icons';

const save = (t: Theme) => {
  document.cookie = `${THEME_COOKIE}=${t}; path=/nutra; max-age=31536000; samesite=lax${location.protocol === 'https:' ? '; secure' : ''}`;
  window.dispatchEvent(new Event('nutra:theme'));
};

/** Claro, Escuro ou Automático (segue o aparelho). Vale para este aparelho. */
export function ThemePicker({ initial }: { initial: Theme }) {
  const [theme, setTheme] = useState(initial);
  return (
    <div className="m-seg bg-forest-50" role="radiogroup" aria-label="Aparência">
      {(Object.keys(THEMES) as Theme[]).map((t) => (
        <button key={t} type="button" role="radio" aria-checked={theme === t} onClick={() => { setTheme(t); save(t); }}>{THEMES[t]}</button>
      ))}
    </div>
  );
}

/** Botão pequeno do menu lateral (computador): alterna entre claro e escuro. */
export function ThemeToggle() {
  return (
    <button type="button" title="Tema claro ou escuro" aria-label="Alternar tema claro ou escuro" onClick={() => save(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark')}
      className="grid h-8 w-8 place-items-center rounded-lg text-white/50 transition hover:bg-white/10 hover:text-white"><Icon name="moon" /></button>
  );
}
