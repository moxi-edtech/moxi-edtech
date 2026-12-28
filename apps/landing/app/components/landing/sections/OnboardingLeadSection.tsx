import { FadeIn } from '../FadeIn'

interface OnboardingLeadSectionProps {
  scheduleUrl: string
  demoHref: string
}

// O pedido é feito em /demonstracao, o único formulário que grava no CRM.
export function OnboardingLeadSection({ scheduleUrl, demoHref }: OnboardingLeadSectionProps) {
  return (
    <section className="onboarding-lead z section-accent" id="onboarding">
      <div className="container">
        <FadeIn className="onboarding-lead__cta">
          <h2 className="sec-title">Comece com a sua escola</h2>
          <p className="sec-sub">
            Peça uma demonstração. A nossa equipa configura o KLASSE consigo e forma a sua equipa.
          </p>
          <div className="onboarding-lead__actions">
            <a className="btn-p" href={demoHref}>Pedir demonstração</a>
            <a className="btn-s" href={scheduleUrl} target="_blank" rel="noopener noreferrer">Falar no WhatsApp</a>
          </div>
        </FadeIn>
      </div>
    </section>
  )
}
