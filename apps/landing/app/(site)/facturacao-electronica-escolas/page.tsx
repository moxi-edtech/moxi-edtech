import { pageMetadata } from '../../data/seo'
import { FISCAL_CONTACT_HREF, FISCAL_PRICE_LABEL } from '../../data/fiscal-offer'
import { FeaturePage, FeatureText } from '../../components/landing/FeaturePage'
import { FeatureScene } from '../../components/landing/FeatureScene'
import s from '../../components/landing/FeaturePage.module.css'

export const metadata = pageMetadata('/facturacao-electronica-escolas')

export default function FacturacaoElectronicaEscolasPage() {
  return (
    <FeaturePage
      scene="propina-factura"
      title="Facturação electrónica para escolas em Angola"
      lead={<><strong>A propina entra. A factura sai.</strong>Trate da gestão fiscal da escola junto das propinas e dos pagamentos.</>}
      actions={<><a className="btn-p" href={FISCAL_CONTACT_HREF}>Falar com a equipa</a><a className="btn-s" href="/#precos">Conhecer os planos</a></>}
      rowsTitle="A propina e a factura no mesmo lugar"
      rows={[
        { title: 'Um só registo', text: 'O nome do aluno, o mês e o valor já estão no pagamento. A secretaria não os volta a escrever noutro programa.' },
        { title: 'Propinas organizadas', href: '/gestao-de-propinas', text: 'Acompanhe mensalidades, recebimentos e atrasos por aluno e turma.' },
        { title: 'Valores conferidos', href: '/financeiro-escolar', text: 'O fecho de caixa mostra o que foi declarado e o que o sistema registou.' },
      ]}
    >
      <div className={s.section}>
        <FeatureScene scene="factura">
          <h2>{FISCAL_PRICE_LABEL} por mês</h2>
          <p>É um módulo opcional, acrescido ao plano da escola. A nossa equipa confirma a disponibilidade e acompanha a adesão.</p>
          <div className={s.actions}><a className="btn-p" href={FISCAL_CONTACT_HREF}>Saber mais</a></div>
        </FeatureScene>
      </div>
      <FeatureText title="A escola já usa outro sistema de facturação?">
        <p>Mantenha a sua forma de emissão actual enquanto a nossa equipa confirma a disponibilidade e o enquadramento da escola. <a href={FISCAL_CONTACT_HREF}>Fale connosco</a> para esclarecer a adesão.</p>
      </FeatureText>
    </FeaturePage>
  )
}
