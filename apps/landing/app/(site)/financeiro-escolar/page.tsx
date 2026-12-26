import { pageMetadata } from '../../data/seo'
import { FISCAL_PRICE_LABEL } from '../../data/fiscal-offer'

export const metadata = pageMetadata('/financeiro-escolar')

export default function FinanceiroEscolarPage() {
  return (
    <section className="seo-page">
      <div className="container">
        <div className="seo-header">
          <div className="sec-eyebrow">Gestão financeira</div>
          <h1 className="sec-title">Gestão financeira escolar e fiscal em Angola</h1>
          <p className="sec-sub">Controle propinas, recebimentos, cobranças e pendências num sistema ligado aos dados académicos dos alunos.</p>
          <div className="seo-actions"><a className="btn-p" href="/#onboarding">Pedir demonstração</a><a className="btn-s" href="/#precos">Conhecer os planos</a></div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Saiba o que a escola recebeu e o que falta receber</h2>
          <p className="seo-text">Organize as cobranças de propinas, consulte os pagamentos registados e acompanhe os atrasos por aluno, turma e período. A direcção e o financeiro trabalham com informação partilhada, em vez de manter mapas isolados.</p>
        </div>
        <div className="seo-grid">
          <div className="seo-card"><h3 className="seo-card-title"><a href="/gestao-de-propinas">Gestão de propinas</a></h3><p className="seo-card-text">Acompanhe mensalidades, pagamentos e pendências de cada aluno.</p></div>
          <div className="seo-card"><h3 className="seo-card-title">Recebimentos e conciliação</h3><p className="seo-card-text">Organize recebimentos e confira os movimentos financeiros com menos esforço manual.</p></div>
          <div className="seo-card"><h3 className="seo-card-title">Visão da direcção</h3><p className="seo-card-text">Identifique valores em atraso e acompanhe as receitas da instituição.</p></div>
          <div className="seo-card"><h3 className="seo-card-title"><a href="/facturacao-electronica-escolas">Facturação electrónica</a></h3><p className="seo-card-text">Conheça a oferta de gestão fiscal do KLASSE, por {FISCAL_PRICE_LABEL}/mês. Disponibilidade sob consulta.</p></div>
        </div>
        <div className="seo-block">
          <p className="seo-text">A gestão financeira faz parte de um <a href="/sistema-de-gestao-escolar">sistema de gestão escolar</a> que liga matrículas, turmas e avaliações aos processos financeiros da escola.</p>
        </div>
      </div>
    </section>
  )
}
