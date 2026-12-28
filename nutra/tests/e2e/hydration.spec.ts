import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { expect, test, type Page } from '@playwright/test';

// Erro React #418 ao abrir as telas: ver apps/web/react-hydration-fix.cjs
const require = createRequire(import.meta.url);
const fix = require('../../apps/web/react-hydration-fix.cjs') as (source: string) => string;
const read = (f: string) => readFileSync(require.resolve(`next/dist/compiled/${f}`), 'utf8');

/** Hidrata, com o React do Next, uma <div> cujo segundo filho chega no meio da leitura. */
async function hydrateWithLateChild(page: Page, client: string) {
  const files = {
    react: read('react/cjs/react.production.js'), scheduler: read('scheduler/cjs/scheduler.production.js'),
    'react-dom': read('react-dom/cjs/react-dom.production.js'), client,
  };
  return page.evaluate(async (sources) => {
    type Mod = Record<string, (...a: unknown[]) => unknown>;
    const cache: Record<string, Mod> = {};
    const load = (id: string): Mod => {
      const name = id.replace('next/dist/compiled/', '') as keyof typeof sources;
      if (!cache[name]) {
        const module = { exports: {} as Mod };
        new Function('module', 'exports', 'require', 'process', sources[name])(module, module.exports, load, { env: { NODE_ENV: 'production' } });
        cache[name] = module.exports;
      }
      return cache[name];
    };
    const React = load('react'); const { hydrateRoot } = load('client');
    document.body.innerHTML = '<main><div id="tela"><div>topo</div><section>conteúdo</section></div></main>';
    const original = document.getElementById('tela');
    const errors: string[] = [];
    // o React encontra o filho ainda pendente, e ele chega logo em seguida: é a janela em que o erro acontecia
    const pending = Promise.resolve(React.createElement!('section', { key: 'b' }, 'conteúdo'));
    const tree = React.createElement!('div', { id: 'tela' }, [React.createElement!('div', { key: 'a' }, 'topo'), pending]);
    React.startTransition!(() => { hydrateRoot!(document.querySelector('main'), tree, { onRecoverableError: (e: Error) => errors.push(e.message) }); });
    await new Promise((ok) => setTimeout(ok, 300));
    return { errors, sameDom: document.getElementById('tela') === original, text: document.getElementById('tela')?.textContent };
  }, files);
}

for (const kind of ['production', 'development'] as const) {
  test(`a correção se aplica ao React do Next instalado (${kind})`, () => {
    const out = fix(read(`react-dom/cjs/react-dom-client.${kind}.js`));
    expect(out).toMatch(/nextHydratableInstance = \w+\.stateNode/);
    expect(fix(out)).toBe(out);
  });
}

test('parte da tela que chega atrasada não faz o React redesenhar tudo', async ({ page }) => {
  const client = read('react-dom/cjs/react-dom-client.production.js');
  // sem a correção o defeito aparece: garante que o teste exercita o problema de verdade
  expect((await hydrateWithLateChild(page, client)).errors.join()).toContain('418');
  expect(await hydrateWithLateChild(page, fix(client))).toEqual({ errors: [], sameDom: true, text: 'topoconteúdo' });
});

test('o build publicado usa o React corrigido', async ({ page, request }) => {
  await page.goto('/nutra/aguardando-credenciais');
  const urls = await page.locator('script[src]').evaluateAll((l) => l.map((s) => (s as HTMLScriptElement).src));
  const code = (await Promise.all(urls.map(async (u) => (await request.get(u)).text()))).find((t) => t.includes('.shellSuspendCounter'));
  expect(code).toMatch(/null!=(\w+)\.stateNode&&\(\w+=\1\.stateNode\)/);
});
