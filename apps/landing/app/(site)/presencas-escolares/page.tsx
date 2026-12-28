import { pageMetadata } from '../../data/seo'
import { FeaturePage } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/presencas-escolares')

export default function PresencasEscolaresPage() {
  return (
    <FeaturePage
      scene="aluno"
      title="Presenças e faltas dos alunos no mesmo lugar"
      lead="O professor regista a falta. A direcção acompanha e o encarregado consulta no portal."
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="Da sala de aula à família"
      rows={[
        { title: 'Registo pelo professor', text: 'As presenças e as faltas ficam registadas por turma, sem folhas soltas.' },
        { title: 'Histórico do aluno', text: 'A secretaria e a direcção consultam a frequência de cada aluno e de cada turma.' },
        { title: 'Consulta no portal', href: '/escola-moderna', text: 'O encarregado vê as presenças sem precisar de ir à escola.' },
      ]}
    />
  )
}
