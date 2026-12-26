import { pageMetadata } from '../../data/seo'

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
    <section className="seo-page">
      <div className="container">
        <div className="seo-header">
          <div className="sec-eyebrow">KLASSE</div>
          <h1 className="sec-title">Sistema de gestão escolar, financeira e fiscal em Angola</h1>
          <p className="sec-sub">A gestão completa da sua escola numa única plataforma, com informação organizada para a direcção, a secretaria, os professores e as famílias.</p>
          <div className="seo-actions">
            <a className="btn-p" href="/#onboarding">Pedir demonstração</a>
            <a className="btn-s" href="/#precos">Conhecer os planos</a>
          </div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Da matrícula ao fecho do trimestre</h2>
          <p className="seo-text">O KLASSE foi pensado para a rotina das escolas em Angola. Organize alunos, turmas, horários, matrículas e avaliações, acompanhe propinas e pagamentos e prepare a documentação escolar sem depender de folhas de cálculo dispersas.</p>
          <div className="seo-grid">
            {areas.map((area) => (
              <div key={area.href} className="seo-card">
                <h3 className="seo-card-title"><a href={area.href}>{area.title}</a></h3>
                <p className="seo-card-text">{area.text}</p>
              </div>
            ))}
          </div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Informação certa para cada equipa</h2>
          <div className="seo-grid">
            <div className="seo-card"><h3 className="seo-card-title">Direcção</h3><p className="seo-card-text">Acompanhe a situação académica e financeira, identifique pendências e tome decisões com dados da própria escola.</p></div>
            <div className="seo-card"><h3 className="seo-card-title">Secretaria e financeiro</h3><p className="seo-card-text">Trate dos processos dos alunos, documentos, propinas e recebimentos sem repetir o trabalho em vários sistemas.</p></div>
            <div className="seo-card"><h3 className="seo-card-title">Professores e famílias</h3><p className="seo-card-text">Os professores lançam notas e presenças, e os alunos e encarregados acompanham o percurso escolar nos seus portais.</p></div>
          </div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Comece com acompanhamento</h2>
          <p className="seo-text">A nossa equipa apoia a configuração, a organização dos dados e a formação inicial da escola. Consulte os planos e fale connosco sobre as necessidades da sua instituição.</p>
          <div className="seo-actions"><a className="btn-p" href="/#onboarding">Pedir demonstração</a><a className="btn-s" href="/diagnostico">Agendar diagnóstico</a></div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Guias para a sua escola</h2>
          <p className="seo-text"><a href="/ebook">Guia de matrículas</a> · <a href="/ebook/futuro">O futuro da educação em Angola</a> · <a href="/escola-moderna">Escola moderna e portal do aluno</a></p>
        </div>
      </div>
    </section>
  )
}
