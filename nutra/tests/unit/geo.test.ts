import { describe, expect, it } from 'vitest';
import { geo } from '@nutra/integrations';

const reply = (status: number, body: unknown) => (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
const addr = { street: 'Av. Nazaré', number: '100', city: 'Belém', state: 'PA', ref: { lat: -1.45, lng: -48.48 } };

describe('Nominatim: endereço → ponto na rua', () => {
  it('imóvel = endereço; rua = rua; bairro ou cidade não serve', async () => {
    expect(await geo.nominatimAddress(addr, reply(200, [{ lat: '-1.4523', lon: '-48.4811', category: 'building', addresstype: 'building' }])))
      .toEqual({ lat: -1.4523, lng: -48.4811, precision: 'address' });
    expect(await geo.nominatimAddress(addr, reply(200, [{ lat: '-1.4523', lon: '-48.4811', category: 'place', type: 'house', addresstype: 'place' }])))
      .toMatchObject({ precision: 'address' });
    expect(await geo.nominatimAddress(addr, reply(200, [{ lat: '-1.45', lon: '-48.48', category: 'highway', type: 'primary', addresstype: 'primary' }]))).toMatchObject({ precision: 'street' });
    expect(await geo.nominatimAddress(addr, reply(200, [{ lat: '-1.45', lon: '-48.48', category: 'boundary', addresstype: 'suburb' }]))).toBeNull();
    expect(await geo.nominatimAddress(addr, reply(200, []))).toBeNull();
  });
  it('descarta ponto fora do Brasil ou longe do CEP', async () => {
    expect(await geo.nominatimAddress(addr, reply(200, [{ lat: '38.7', lon: '-9.1', addresstype: 'building' }]))).toBeNull();
    expect(await geo.nominatimAddress(addr, reply(200, [{ lat: '-3.1', lon: '-60.0', addresstype: 'building' }]))).toBeNull();
  });
  it('identifica o aplicativo e pede para parar quando o serviço limita', async () => {
    let seen: { url: string; ua: string | null } | null = null;
    const f = (async (u: string, init?: RequestInit) => { seen = { url: u, ua: new Headers(init?.headers).get('User-Agent') }; return new Response('[]', { status: 200 }); }) as unknown as typeof fetch;
    await geo.nominatimAddress(addr, f, 'https://nominatim.example');
    const q = new URL(seen!.url).searchParams;
    expect(q.get('street')).toBe('100 Av. Nazaré'); expect(q.get('state')).toBe('Pará'); expect(q.get('countrycodes')).toBe('br'); expect(q.get('format')).toBe('jsonv2');
    expect(seen!.ua).toMatch(/RenowaNutra/);
    await expect(geo.nominatimAddress(addr, reply(429, {}))).rejects.toBeInstanceOf(geo.GeocoderBusy);
    await expect(geo.nominatimAddress(addr, reply(200, []), 'off')).rejects.toBeInstanceOf(geo.GeocoderBusy);
  });
});
