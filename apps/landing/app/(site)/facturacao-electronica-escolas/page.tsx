import { pageMetadata } from '../../data/seo'

import { FISCAL_CONTACT_HREF, FISCAL_PRICE_LABEL } from '../../data/fiscal-offer'

export const metadata = pageMetadata('/facturacao-electronica-escolas')

export default function FacturacaoElectronicaEscolasPage() {
  return (
    <section className="seo-page">
      <div className="container">
        <div className="seo-header">
          <div className="sec-eyebrow">Gestão fiscal</div>
          <h1 className="sec-title">Facturação electrónica para escolas em Angola</h1>
          <p className="sec-sub">Gestão escolar, financeira e fiscal com o KLASSE. Organize a cobrança de propinas e os recebimentos, e conheça a nossa oferta de facturação electrónica.</p>
          <div className="seo-actions">
            <a className="btn-p" href={FISCAL_CONTACT_HREF}>Falar com a equipa</a>
            <a className="btn-s" href="/#precos">Conhecer os planos</a>
          </div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Finanças e fiscalidade na mesma visão</h2>
          <p className="seo-text">Quando os pagamentos e a documentação fiscal são tratados em processos separados, a escola tem mais trabalho a conferir os valores. O KLASSE reúne a gestão académica e financeira e oferece à escola um caminho para integrar a facturação electrónica, de acordo com as suas necessidades.</p>
          <div className="seo-grid">
            <div className="seo-card"><h3 className="seo-card-title"><a href="/gestao-de-propinas">Propinas organizadas</a></h3><p className="seo-card-text">Acompanhe mensalidades, recebimentos e atrasos por aluno e turma.</p></div>
            <div className="seo-card"><h3 className="seo-card-title"><a href="/financeiro-escolar">Controlo financeiro</a></h3><p className="seo-card-text">Consulte os pagamentos registados e organize o acompanhamento das receitas da escola.</p></div>
            <div className="seo-card"><h3 className="seo-card-title">Gestão fiscal</h3><p className="seo-card-text">Converse com a nossa equipa sobre a facturação electrónica e a continuidade do processo fiscal da sua instituição.</p></div>
          </div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">Quanto custa a facturação electrónica do KLASSE?</h2>
          <p className="seo-text">{FISCAL_PRICE_LABEL} por mês, acrescidos ao plano da escola. A disponibilidade é confirmada pela nossa equipa antes da adesão.</p>
          <div className="seo-actions"><a className="btn-p" href={FISCAL_CONTACT_HREF}>Saber mais</a><a className="btn-s" href="/sistema-de-gestao-escolar">Conhecer o KLASSE</a></div>
        </div>
        <div className="seo-block">
          <h2 className="seo-title">A escola já utiliza um sistema de facturação?</h2>
          <p className="seo-text">Mantenha a sua forma de emissão actual enquanto a nossa equipa confirma a disponibilidade da facturação electrónica e o enquadramento da escola. Fale connosco para esclarecer a adesão.</p>
        </div>
      </div>
    </section>
  )
}
