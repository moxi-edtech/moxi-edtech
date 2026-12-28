import { pageMetadata } from '../../data/seo'
import { FISCAL_PRICE_LABEL } from '../../data/fiscal-offer'
import { FeaturePage, FeatureText } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/financeiro-escolar')

export default function FinanceiroEscolarPage() {
  return (
    <FeaturePage
      scene="fecho-caixa"
      title="Gestão financeira escolar em Angola"
      lead={<><strong>O operador declara primeiro. O sistema confere depois.</strong>Cada recebimento fica ligado ao aluno, e as diferenças de caixa aparecem no próprio dia.</>}
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="Saiba o que entrou e o que falta entrar"
      rows={[
        { title: 'Fecho de caixa', text: 'O operador declara o valor de cada meio de pagamento. Só depois vê o valor do sistema e a diferença.' },
        { title: 'Gestão de propinas', href: '/gestao-de-propinas', text: 'Acompanhe mensalidades, pagamentos e pendências de cada aluno.' },
        { title: 'Recebimentos e conciliação', text: 'Organize os recebimentos e confira os movimentos bancários com menos trabalho manual.' },
        { title: 'Visão da direcção', text: 'Consulte as receitas e os valores em atraso por aluno, turma e período.' },
        { title: 'Facturação electrónica', href: '/facturacao-electronica-escolas', text: <>Módulo opcional, por {FISCAL_PRICE_LABEL}/mês. Disponibilidade sob consulta.</> },
      ]}
    >
      <FeatureText title="As finanças ligadas à vida da escola">
        <p>A gestão financeira faz parte de um <a href="/sistema-de-gestao-escolar">sistema de gestão escolar</a> que liga matrículas, turmas e avaliações aos processos financeiros da escola.</p>
      </FeatureText>
    </FeaturePage>
  )
}
