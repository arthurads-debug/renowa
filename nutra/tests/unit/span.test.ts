import { expect, it } from 'vitest';
import { span } from '../../apps/web/lib/span';
it('tempo de espera sem arredondar para cima', () => {
  expect([0, 59, 60, 119, 3599, 3600, 5400, 49_080, 172_800].map((s) => span(s))).toEqual(['0 s', '59 s', '1 min', '1 min', '59 min', '1 h', '1 h 30 min', '13 h 38 min', '2 dias']);
  expect([728, 3600].map((s) => span(s, true))).toEqual(['12 min 08 s', '1 h 00 min']); expect(span(-5)).toBe('0 s');
});
