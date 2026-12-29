import { describe, expect, it } from 'vitest';
import brasil from '../../apps/web/components/map/brasil.json';
import paises from '../../apps/web/components/map/paises.json';
import { UFS, countryOf, inside, isAbroad, type Country, type Shape } from '../../apps/web/lib/geo-shape';

const outline = brasil.outline as Shape; const list = paises.features as unknown as Country[];
describe('Mapa: em que lugar cai a venda', () => {
  it('os 27 estados estão no desenho, cada um com a sua capital dentro', () => {
    expect(new Set(brasil.states.features.map((f) => f.properties.uf))).toEqual(UFS);
    const at = (p: [number, number]) => brasil.states.features.filter((f) => inside(p, f.geometry as Shape)).map((f) => f.properties.uf);
    expect(at([-46.63, -23.55])).toEqual(['SP']); expect(at([-47.88, -15.79])).toEqual(['DF']); expect(at([-60.02, -3.1])).toEqual(['AM']); expect(at([-49.27, -16.68])).toEqual(['GO']);
  });
  it('venda em outro país acende o país certo, inclusive no litoral', () => {
    expect(countryOf([-9.14, 38.72], list)).toBe('Portugal'); expect(countryOf([-57.58, -25.28], list)).toBe('Paraguay'); expect(countryOf([-80.19, 25.76], list)).toBe('United States of America');
    expect(countryOf([139.69, 35.68], list)).toBe('Japan'); expect(countryOf([-30, 0], list)).toBeNull(); expect(list.some((c) => c.properties.name === 'Brazil')).toBe(false);
  });
  it('venda no Brasil nunca acende o vizinho, nem na fronteira', () => {
    expect(isAbroad({ state: 'PR', lat: -25.52, lng: -54.62 }, outline)).toBe(false); // Foz do Iguaçu
    expect(isAbroad({ state: '—', lat: -23.55, lng: -46.63 }, outline)).toBe(false);
    expect(isAbroad({ state: '—', lat: 38.72, lng: -9.14 }, outline)).toBe(true);
  });
});
