import { pageMetadata } from '../../data/seo'
import { FeaturePage } from '../../components/landing/FeaturePage'

export const metadata = pageMetadata('/secretaria-escolar')

export default function SecretariaEscolarPage() {
  return (
    <FeaturePage
      scene="documentos"
      title="Secretaria escolar com documentos sem filas"
      lead="Emita as declarações da turma toda em lote e deixe de escrever o mesmo nome em cada folha."
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="O dia da secretaria"
      rows={[
        { title: 'Documentos em lote', text: 'Prepare declarações e outros documentos com os dados que a escola já tem.' },
        { title: 'Processo do aluno', text: 'Matrícula, documentos e histórico escolar ficam no mesmo lugar.' },
        { title: 'Matrículas', href: '/matriculas-escolares', text: 'Acompanhe admissões, vagas e rematrículas até à turma.' },
        { title: 'Propinas', href: '/gestao-de-propinas', text: 'Veja a situação financeira do aluno enquanto o atende.' },
      ]}
    />
  )
}
