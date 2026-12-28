import { pageMetadata } from '../../data/seo'
import { FeaturePage } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/matriculas-escolares')

export default function MatriculasEscolaresPage() {
  return (
    <FeaturePage
      scene="documentos"
      title="Matrículas e rematrículas escolares sem repetir trabalho"
      lead="Os dados do aluno entram uma vez e servem para a turma, para as propinas e para a declaração de matrícula."
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="Da inscrição à turma"
      rows={[
        { title: 'Admissões e vagas', text: 'Acompanhe cada pedido, da inscrição até à turma, e veja o que ainda está pendente.' },
        { title: 'Rematrículas', text: 'Renove a matrícula com os dados que a escola já tem do aluno.' },
        { title: 'Documentos do aluno', text: 'Confirme os documentos entregues e guarde-os junto do processo.' },
        { title: 'Declarações', href: '/secretaria-escolar', text: 'Emita as declarações da turma em lote, em vez de uma a uma.' },
      ]}
    />
  )
}
