import { pageMetadata } from '../../data/seo'
import { FeaturePage } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/gestao-de-propinas')

export default function GestaoDePropinasPage() {
  return (
    <FeaturePage
      scene="director"
      title="Gestão de propinas para escolas em Angola"
      lead="A secretaria sabe quem pagou. O financeiro sabe quem falta. A direcção vê o total sem pedir um mapa a ninguém."
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="Do pagamento ao fecho do mês"
      rows={[
        { title: 'Quem pagou e quem falta', text: 'Consulte mensalidades, pagamentos e atrasos por aluno e por turma.' },
        { title: 'Pagamentos conferidos', text: 'O histórico de cada aluno mostra o que foi pago e quando, sem folhas de cálculo paralelas.' },
        { title: 'Atrasos vistos a tempo', text: 'Acompanhe os valores em atraso e fale com a família antes de a dívida crescer.' },
        { title: 'Fecho de caixa', href: '/financeiro-escolar', text: 'O operador declara o que recebeu e o sistema confere depois.' },
      ]}
    />
  )
}
