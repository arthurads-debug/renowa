import { describe, expect, it } from 'vitest';
import { parseFreightReport } from '@nutra/domain';

describe('relatório de frete da 123log', () => {
  const head = 'ID\tEmpresa\tCriado em\tCliente\tModalidade\tFrete\tLogística\tTermo/Boleto\tSplit\tTotal';
  it('tabela copiada da tela', () => {
    expect(parseFreightReport(`Relatórios\nTotal Frete\n${head}\nMAN1\tX\t18/12/2026\tAna\tPAC\tR$ 24,90\tR$ 3,00\t-\t-\tR$ 27,90\nMAN2\tX\t18/12/2026\tBia\tPAC\tR$ 1.030,05\t\t\t\t`))
      .toEqual([{ number: 'MAN1', cents: 2490, handling: 300 }, { number: 'MAN2', cents: 103005, handling: null }]);
  });
  it('tabela real do painel (22/12/2026): a transportadora quebra a linha de cada pedido', () => {
    const real = 'ID\tEmpresa\tCriado em \tCliente\tModalidade\tFrete\tLogística\tTermo/Boleto\tSplit\tTotal\t\n'
      + 'NUTRA-1\tEMPRESA\t21/12/2026 23:02\tcliente um\t\nJ&T Express\n\t44,91\t7,00\t0,00\t0,00\t51,91\t\n\n'
      + 'MAN2\tEMPRESA\t21/12/2026 23:01\tCliente Dois\t\nJ&T Express\n\t11,54\t7,00\t0,00\t0,00\t18,54\t';
    expect(parseFreightReport(real)).toEqual([{ number: 'NUTRA-1', cents: 4491, handling: 700 }, { number: 'MAN2', cents: 1154, handling: 700 }]);
    expect(parseFreightReport(real.replace(/\n/g, '\r\n'))).toHaveLength(2);
  });
  it('seleção no navegador: os valores vêm em outra linha, sem tabulação antes', () => {
    const head2 = '\nID\tEmpresa\tCriado em \tCliente\tModalidade\tFrete\tLogística\tTermo/Boleto\tSplit\tTotal\t\n';
    const real = head2 + 'NUTRA-1\tEMPRESA\t21/12/2026 23:02\tcliente um\t\n\nJ&T Express\n44,91\t7,00\t0,00\t0,00\t51,91\t\nMAN2\tEMPRESA\t21/12/2026 23:01\tCliente Dois\t\n\nJ&T Express\n1.011,54\t7,00\t0,00\t0,00\t1.018,54\t\n';
    expect(parseFreightReport(real)).toEqual([{ number: 'NUTRA-1', cents: 4491, handling: 700 }, { number: 'MAN2', cents: 101154, handling: 700 }]);
    expect(parseFreightReport(`${real}\n25 Resultados\nAnterior`)).toHaveLength(2); // texto depois da tabela
    // pedido com célula faltando: recusa em vez de gravar a Logística como frete
    expect(() => parseFreightReport(real.replace('44,91\t', ''))).toThrow(/NUTRA-1/);
  });
  it('CSV com ponto e vírgula e aspas', () => {
    expect(parseFreightReport('\uFEFF"ID";"Cliente";"Frete"\r\n"MAN1";"Ana; Maria";"18,5"')).toEqual([{ number: 'MAN1', cents: 1850, handling: null }]);
  });
  it('sem cabeçalho, vazio ou valor estranho: recusa em vez de adivinhar', () => {
    expect(() => parseFreightReport('MAN1\t10,00')).toThrow(/colunas/);
    expect(() => parseFreightReport(head)).toThrow(/nenhum pedido/);
    expect(() => parseFreightReport('ID;Frete\nMAN1;abc')).toThrow(/MAN1/);
  });
});
