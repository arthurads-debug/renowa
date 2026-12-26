import { darkVars, lightTextVars } from '@/theme-colors';
import { THEME_COOKIE } from '@/lib/theme';

const CSS = `html[data-theme=dark] .app-root{${darkVars()}}html[data-theme=dark] .app-root :is(.bg-lime-200,.bg-lime-300,.bg-lime-400,.bg-amber-300,.bg-amber-400,.on-lime){${lightTextVars()}}`;
// roda antes de a tela aparecer, para não piscar claro → escuro; "auto" acompanha o aparelho na hora
const JS = `(function(){var m=matchMedia('(prefers-color-scheme: dark)');function a(){var c=(document.cookie.match(/(?:^|; )${THEME_COOKIE}=(\\w+)/)||[])[1];document.documentElement.dataset.theme=c==='dark'||(c==='auto'&&m.matches)?'dark':'light'}a();m.addEventListener('change',a);window.addEventListener('nutra:theme',a)})()`;

/** Tema claro/escuro: valores das cores e o script que lê a escolha (cookie deste aparelho). */
export function ThemeCss() {
  return <><style dangerouslySetInnerHTML={{ __html: CSS }} /><script dangerouslySetInnerHTML={{ __html: JS }} /></>;
}
