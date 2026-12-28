/**
 * Loader do webpack: traz para o React que vem dentro do Next 15 uma correção que só saiu no Next 16.
 *
 * Defeito: ao abrir a tela, se um pedaço dela (filho de uma <div>) ainda está chegando pela rede, o React
 * espera e refaz essa <div>, mas sem voltar o ponteiro de leitura do HTML. A leitura desalinha, dá o erro
 * #418 e a tela inteira é redesenhada no navegador (as animações de entrada repetem).
 * O trecho inserido é o mesmo de `replaySuspendedUnitOfWork` (`replayBeginWork` no modo dev) no React 19.3 (conferido no Next 16.5.3).
 *
 * Ao atualizar para o Next 16: apagar este arquivo, a regra em next.config.ts e tests/e2e/hydration.spec.ts.
 */
const BUG = /(function replay(?:SuspendedUnitOf|Begin)Work\((?:(?!\nfunction |\n {4}function )[\s\S])*?case 5:\s*resetHooksOnUnwind\((\w+)\);)(\s*default:\s*unwindInterruptedWork\()/;
const FIXED = /function replay(?:SuspendedUnitOf|Begin)Work\((?:(?!\nfunction |\n {4}function )[\s\S])*?popToNextHostParent\(/;

module.exports = function reactHydrationFix(source) {
  if (FIXED.test(source)) return source;
  // versão desconhecida do React: parar o build é melhor do que publicar sem a correção
  if (!BUG.test(source)) throw new Error('react-hydration-fix: o React do Next mudou; rever apps/web/react-hydration-fix.cjs');
  return source.replace(BUG, (_all, before, fiber, after) => `${before}
      if (${fiber} === hydrationParentFiber) {
        if (isHydrating) {
          popToNextHostParent(${fiber});
          if (${fiber}.stateNode != null) nextHydratableInstance = ${fiber}.stateNode;
        } else {
          popToNextHostParent(${fiber});
          isHydrating = true;
        }
      }${after}`);
};
