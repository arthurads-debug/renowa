import Link from 'next/link';
import { LEGAL_CONTACT, LegalPage } from '@/components/legal-page';

export const metadata = { title: 'Política de Privacidade' };

export default function Page() {
  return (
    <LegalPage title="Política de Privacidade">
      <p>
        O Nutra é uma plataforma de gestão comercial operada pela Renowa, usada por empresas para organizar atendimento,
        clientes, pedidos, financeiro e o resultado dos seus anúncios. Esta política explica quais dados tratamos, para quê
        e como você pode pedir acesso, correção ou exclusão, nos termos da Lei Geral de Proteção de Dados (Lei 13.709/2018).
      </p>

      <h2>Quem é responsável</h2>
      <p>
        Cada empresa que usa o Nutra é a controladora dos dados que cadastra (seus clientes, pedidos e conversas). A Renowa
        atua como operadora, guardando e processando esses dados só para prestar o serviço. Contato para assuntos de
        privacidade: <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>.
      </p>

      <h2>Dados que tratamos</h2>
      <ul>
        <li><strong>Conta de acesso:</strong> nome, e-mail e cargo de quem usa o Nutra.</li>
        <li><strong>Dados da operação de cada empresa:</strong> clientes, pedidos, pagamentos, tarefas e conversas de atendimento cadastrados por ela ou recebidos das integrações que ela conectou (por exemplo, WhatsApp).</li>
        <li>
          <strong>Anúncios (Meta e Google):</strong> quando alguém clica em &quot;Conectar com o Facebook&quot; ou &quot;Conectar com o Google&quot;,
          recebemos o nome do perfil que autorizou, a lista de contas de anúncio a que ele tem acesso e, das contas que ele
          escolher, o nome e o identificador das campanhas e os números diários de investimento, impressões e cliques.
          Usamos só a permissão de leitura (<code>ads_read</code> na Meta). Não criamos, alteramos nem pausamos anúncios.
        </li>
        <li>
          <strong>Vendas enviadas à Meta:</strong> quando a empresa liga o envio de vendas ao Facebook para medir seus anúncios, enviamos de cada venda confirmada o valor,
          a data, um número interno do pedido e o telefone do cliente transformado em um código irreversível (SHA-256). Nome, endereço, CPF
          e os produtos comprados não são enviados.
        </li>
        <li><strong>Chave de acesso das plataformas:</strong> o token que a Meta ou o Google entrega depois do login fica guardado cifrado no cofre do banco de dados (Supabase Vault) e só é usado pelo servidor para buscar os números e enviar as vendas acima.</li>
      </ul>

      <h2>Para que usamos</h2>
      <ul>
        <li>Mostrar à empresa o investimento em anúncios ao lado das vendas, para calcular resultado e retorno (ROAS).</li>
        <li>Operar as funções que a empresa usa (atendimento, pedidos, financeiro, relatórios).</li>
        <li>Segurança, registro de auditoria e suporte.</li>
      </ul>
      <p>Não vendemos dados, não usamos os dados para anunciar e não compartilhamos dados de uma empresa com outra.</p>

      <h2>Com quem compartilhamos</h2>
      <p>
        Só com os fornecedores necessários para o serviço funcionar: Supabase (banco de dados e autenticação), Vercel
        (hospedagem) e as plataformas que a própria empresa conectar (Meta, Google, WhatsApp, entre outras), dentro do que
        cada conexão exige.
      </p>

      <h2>Por quanto tempo guardamos</h2>
      <p>
        Enquanto a empresa usar o Nutra. Ao desconectar uma conta de anúncios, o token é apagado na hora; o histórico de
        números já importados continua nos relatórios da empresa até ela pedir a exclusão. Quando a empresa encerra o uso,
        os dados são excluídos a pedido.
      </p>

      <h2>Seus direitos</h2>
      <p>
        Você pode pedir confirmação de tratamento, acesso, correção, exclusão e informação sobre compartilhamento dos seus
        dados pelo e-mail <a href={`mailto:${LEGAL_CONTACT}`}>{LEGAL_CONTACT}</a>. Respondemos em até 15 dias. Para remover os
        dados vindos do Facebook, veja a página <Link href="/exclusao-de-dados">Exclusão de dados</Link>.
      </p>

      <h2>Segurança</h2>
      <p>
        Acesso por login, permissões por cargo dentro de cada empresa, isolamento entre empresas no banco de dados,
        conexões cifradas (HTTPS) e chaves das integrações guardadas cifradas.
      </p>
    </LegalPage>
  );
}
