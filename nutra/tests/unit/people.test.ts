import { describe, expect, it } from 'vitest';
import { formatPhoneBR, initials } from '@nutra/shared';

describe('pessoas', () => {
  it('iniciais: primeiro e último nome; sem nome, o e-mail', () => {
    expect(initials('Ana Souza Lima')).toBe('AL');
    expect(initials('  érica  ')).toBe('ÉR');
    expect(initials('Ana (Vendas)')).toBe('AN');
    expect(initials(null, 'joao@teste.local')).toBe('JO');
    expect(initials('🙂')).toBe('?');
    expect(initials('')).toBe('?');
  });
  it('telefone do Brasil na tela', () => {
    expect(formatPhoneBR('5511987654321')).toBe('(11) 98765-4321');
    expect(formatPhoneBR('551133334444')).toBe('(11) 3333-4444');
    expect(formatPhoneBR('351912345678')).toBe('351912345678');
    expect(formatPhoneBR(null)).toBe('');
  });
});
