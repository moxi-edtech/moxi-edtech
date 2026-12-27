import type { Metadata } from 'next'
import { cookies } from 'next/headers'
import { redirect } from 'next/navigation'
import { CONFIRMATION_COOKIE, validConfirmation } from '../../lib/lead-confirmation'

export const metadata: Metadata = {
  title: 'Pedido recebido | KLASSE',
  robots: { index: false, follow: false },
}
export const dynamic = 'force-dynamic'

export default async function DiagnosticConfirmation() {
  const receipt = (await cookies()).get(CONFIRMATION_COOKIE)?.value
  if (!await validConfirmation(receipt, process.env.KLASSE_LEAD_CONFIRMATION_SECRET)) {
    redirect('/diagnostico')
  }

  const whatsapp = 'https://wa.me/244933349106?text=' + encodeURIComponent('Olá! Já enviei o diagnóstico de gestão escolar e gostaria de conversar com a equipa KLASSE.')
  return (
    <main className="ebook-thanks-page">
      <header className="ebook-capture-header">
        <a className="ebook-brand" href="/" aria-label="KLASSE, voltar ao início">
          <img src="/logo-klasse.png" alt="" />
          <span>KLASSE</span>
        </a>
      </header>
      <section className="ebook-thanks-content" aria-labelledby="diagnosis-confirmation-title">
        <h1 id="diagnosis-confirmation-title">Pedido <em>recebido.</em></h1>
        <p className="ebook-thanks-lead">Os dados da sua escola foram registados. Fale com a nossa equipa para agendar o diagnóstico.</p>
        <div className="ebook-thanks-actions">
          <a className="ebook-submit ebook-thanks-primary" href={whatsapp}>Continuar no WhatsApp <b aria-hidden="true">→</b></a>
        </div>
        <a href="/">Voltar ao início</a>
      </section>
    </main>
  )
}
