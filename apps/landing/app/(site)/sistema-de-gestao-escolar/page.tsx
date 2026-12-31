import { pageMetadata } from '../../data/seo'
import { FeaturePage, FeatureRows, FeatureText } from '../../components/landing/FeaturePage'
import s from '../../components/landing/FeaturePage.module.css'

export const metadata = pageMetadata('/sistema-de-gestao-escolar')

const areas = [
  { title: 'Matrículas e rematrículas', href: '/matriculas-escolares', text: 'Acompanhe admissões, vagas e processos dos alunos, da secretaria à turma.' },
  { title: 'Notas e avaliações', href: '/notas-escolares', text: 'Registe notas, acompanhe avaliações e prepare pautas e boletins.' },
  { title: 'Presenças', href: '/presencas-escolares', text: 'Registe presenças e faltas, com informação acessível à equipa pedagógica.' },
  { title: 'Secretaria escolar', href: '/secretaria-escolar', text: 'Organize a documentação dos alunos e o atendimento num só lugar.' },
  { title: 'Gestão de propinas', href: '/gestao-de-propinas', text: 'Consulte pagamentos, valores em atraso e acompanhe as cobranças.' },
  { title: 'Gestão financeira', href: '/financeiro-escolar', text: 'Acompanhe receitas, recebimentos e conciliação bancária.' },
  { title: 'Facturação electrónica', href: '/facturacao-electronica-escolas', text: 'Conheça a gestão fiscal do KLASSE e consulte a disponibilidade da facturação electrónica.' },
] as const

export default function SistemaGestaoEscolarPage() {
  return (
    <FeaturePage
      scene="director"
      title="Sistema de gestão escolar, financeira e fiscal em Angola"
      lead="A mesma informação para a direcção, a secretaria, os professores e as famílias."
      actions={<><a className="btn-p" href="/demonstracao">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="Da matrícula ao fecho do trimestre"
      rows={areas}
    >
      <section className={s.section}>
        <h2>O que cada pessoa encontra</h2>
        <FeatureRows rows={[
          { title: 'Direcção', text: 'Acompanha a situação académica e financeira e decide com dados da própria escola.' },
          { title: 'Secretaria e financeiro', text: 'Trata dos processos dos alunos, documentos, propinas e recebimentos sem repetir o trabalho em vários sistemas.' },
          { title: 'Professores e famílias', text: 'Os professores lançam notas e presenças. Os alunos e encarregados acompanham o percurso escolar nos seus portais.' },
        ]} />
      </section>
      <FeatureText title="Comece com acompanhamento">
        <p>A nossa equipa apoia a configuração, a organização dos dados e a formação inicial da escola. Se não sabe por onde começar, faça o <a href="/diagnostico">diagnóstico de cinco perguntas</a>.</p>
        <p>Guias para a sua escola: <a href="/ebook">matrículas</a>, <a href="/ebook/futuro">o futuro da educação em Angola</a> e <a href="/escola-moderna">escola moderna e portal do aluno</a>.</p>
      </FeatureText>
    </FeaturePage>
  )
}
