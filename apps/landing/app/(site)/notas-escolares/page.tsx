import { pageMetadata } from '../../data/seo'
import { FeaturePage } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/notas-escolares')

export default function NotasEscolaresPage() {
  return (
    <FeaturePage
      scene="professor"
      title="Notas, pautas e boletins escolares no mesmo sistema"
      lead="O professor lança as notas no telemóvel. A secretaria confere e prepara a pauta, sem voltar a digitar."
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="Do professor à pauta"
      rows={[
        { title: 'Lançamento por turma e disciplina', text: 'O professor regista as avaliações e vê quantos alunos ainda faltam.' },
        { title: 'Média calculada', text: 'A média do trimestre sai das notas lançadas.' },
        { title: 'Pautas e boletins', text: 'A secretaria valida as notas e prepara os documentos do período.' },
        { title: 'Consulta das famílias', href: '/escola-moderna', text: 'O aluno e o encarregado consultam as notas no portal.' },
      ]}
    />
  )
}
