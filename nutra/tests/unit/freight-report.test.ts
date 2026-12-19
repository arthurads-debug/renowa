import { describe, expect, it } from 'vitest';
import { parseFreightReport } from '@nutra/domain';

describe('relatório de frete da 123log', () => {
  const head = 'ID\tEmpresa\tCriado em\tCliente\tModalidade\tFrete\tLogística\tTermo/Boleto\tSplit\tTotal';
  it('tabela copiada da tela', () => {
    expect(parseFreightReport(`Relatórios\nTotal Frete\n${head}\nMAN1\tX\t18/12/2026\tAna\tPAC\tR$ 24,90\tR$ 3,00\t-\t-\tR$ 27,90\nMAN2\tX\t18/12/2026\tBia\tPAC\tR$ 1.030,05\t\t\t\t`))
      .toEqual([{ number: 'MAN1', cents: 2490 }, { number: 'MAN2', cents: 103005 }]);
  });
  it('CSV com ponto e vírgula e aspas', () => {
    expect(parseFreightReport('\uFEFF"ID";"Cliente";"Frete"\r\n"MAN1";"Ana; Maria";"18,5"')).toEqual([{ number: 'MAN1', cents: 1850 }]);
  });
  it('sem cabeçalho, vazio ou valor estranho: recusa em vez de adivinhar', () => {
    expect(() => parseFreightReport('MAN1\t10,00')).toThrow(/colunas/);
    expect(() => parseFreightReport(head)).toThrow(/nenhum pedido/);
    expect(() => parseFreightReport('ID;Frete\nMAN1;abc')).toThrow(/MAN1/);
  });
});
