import { describe, expect, it } from 'vitest';
import { cleanApiKey } from '../../apps/web/lib/api-key';

describe('chave da Anthropic colada na Vercel', () => {
  it('tira espaços, quebras de linha, aspas e o nome da variável', () => {
    expect(cleanApiKey('  sk-ant-api03-abc\n')).toBe('sk-ant-api03-abc');
    expect(cleanApiKey('"sk-ant-api03-abc"')).toBe('sk-ant-api03-abc');
    expect(cleanApiKey('ANTHROPIC_API_KEY=sk-ant-api03-abc')).toBe('sk-ant-api03-abc');
    expect(cleanApiKey('export ANTHROPIC_API_KEY="sk-ant-api03-a\nbc"')).toBe('sk-ant-api03-abc');
    expect(cleanApiKey('   ')).toBeNull();
    expect(cleanApiKey(undefined)).toBeNull();
  });
});
