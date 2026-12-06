import Link from 'next/link';
import { LEGAL_CONTACT, LegalPage } from '@/components/legal-page';

export const metadata = { title: 'Exclusão de dados' };

export default function Page() {
  return (
    <LegalPage title="Exclusão de dados">
      <p>
        Se você conectou sua conta do Facebook ou do Google ao Nutra e quer remover os dados que recebemos delas, há três
        caminhos. Nenhum tem custo.
      </p>

      <h2>1. Desconectar dentro do Nutra (na hora)</h2>
      <p>
        Em <strong>Marketing › Conexões</strong>, clique em <strong>Desconectar</strong> ao lado do perfil conectado. O token
        de acesso é apagado imediatamente e o Nutra para de buscar números dessa conta.
      </p>

      <h2>2. Remover o app no Facebook</h2>
      <p>
        No Facebook, abra <strong>Configurações e privacidade › Configurações › Apps e sites</strong>, encontre o app do
        Nutra (RENOWA IMOB) e clique em <strong>Remover</strong>. A partir daí o app perde o acesso à sua conta.
      </p>

      <h2>3. Pedir a exclusão completa</h2>
      <p>
        Para apagar também o histórico já importado (nomes de campanhas e números de investimento, impressões e cliques) e
        os demais dados ligados a você, envie um e-mail para <a href={`mailto:${LEGAL_CONTACT}?subject=Exclus%C3%A3o%20de%20dados%20-%20Nutra`}>{LEGAL_CONTACT}</a> com
        o assunto &quot;Exclusão de dados&quot;, informando o nome do perfil do Facebook ou do Google e a empresa em que ele foi
        conectado. Confirmamos o pedido e concluímos a exclusão em até 15 dias.
      </p>

      <p>Mais detalhes na <Link href="/privacidade">Política de Privacidade</Link>.</p>
    </LegalPage>
  );
}
