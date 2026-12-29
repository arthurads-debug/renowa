import { describe, expect, it } from 'vitest';
import { cellLayout, cellTones } from '../../apps/web/components/journey/flow-cells';

const cheio = [182, 34, 69, 120, 9, 14, 38, 6, 11]; const vazio = cheio.map(() => 0); const iguais = cheio.map(() => 500);

describe('células do fluxo ao vivo', () => {
  for (const w of [288, 322, 540, 636, 859, 860, 1056, 1600]) {
    it(`cabem na largura ${w} sem encostar uma na outra`, () => {
      for (const values of [cheio, vazio, iguais]) {
        const { cells, h } = cellLayout(w, values);
        cells.forEach((c, i) => {
          expect(c.x - c.r).toBeGreaterThanOrEqual(0); expect(c.x + c.r).toBeLessThanOrEqual(w); expect(c.y - c.r).toBeGreaterThanOrEqual(0); expect(c.y + c.r).toBeLessThanOrEqual(h);
          for (const d of cells.slice(i + 1)) expect(Math.hypot(c.x - d.x, c.y - d.y)).toBeGreaterThan(c.r + d.r);
        });
      }
    });
  }
  it('quanto mais gente, mais aceso o verde', () => { expect(cellTones(cheio)).toEqual([5, 3, 4, 5, 2, 2, 3, 1, 2]); expect(cellTones(vazio)).toEqual(vazio.map(() => 1)); });
  it('célula com mais gente é maior', () => { const { cells } = cellLayout(1056, cheio); expect(cells[0]!.r).toBeGreaterThan(cells[1]!.r); expect(cells[2]!.r).toBeGreaterThan(cells[4]!.r); });
});
