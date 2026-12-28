'use client'

import { useState, useEffect } from 'react'
import { commercialHref } from '../../lib/commercial-attribution'

import { footerLinks, hero, navLinks, pricingNote, pricingIntro, schools } from '../../data/landing'

import { AudienceSection } from './sections/AudienceSection'
import { FooterSection } from './sections/FooterSection'
import { HeroSection } from './sections/HeroSection'
import { MobileMenu } from './sections/MobileMenu'
import { Navbar } from './sections/Navbar'
import { OnboardingLeadSection } from './sections/OnboardingLeadSection'
import { PortalsSection } from './sections/PortalsSection'
import { ProductSection } from './sections/ProductSection'
import { PricingSection } from './sections/PricingSection'
import { SchoolsSection } from './sections/SchoolsSection'
import { WaveDivider } from './sections/WaveDivider'

export function LandingPage() {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const [demoHref, setDemoHref] = useState('/demonstracao')
  const [diagnosisHref, setDiagnosisHref] = useState('/diagnostico')
  useEffect(() => {setDemoHref(commercialHref('/demonstracao',window.location.search));setDiagnosisHref(commercialHref('/diagnostico',window.location.search))}, [])
  const links = navLinks.map(link => link.href === '/diagnostico' ? {...link,href:diagnosisHref} : link)

  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.klasse.ao'
  const scheduleUrl =
    process.env.NEXT_PUBLIC_SCHEDULE_URL ?? 'https://wa.me/244933349106?text=Quero%20saber%20mais%20sobre%20o%20KLASSE'

  const heroPrimaryCta = { label: hero.primaryCta, href: demoHref }
  const navPrimaryCta = { label: 'Começar', href: demoHref }
  const mobilePrimaryCta = { label: 'Começar agora', href: demoHref }

  return (
    <>
      <Navbar
        appUrl={appUrl}
        links={links}
        primaryCta={navPrimaryCta}
        onMenuToggle={() => setIsMenuOpen((prev) => !prev)}
      />
      <MobileMenu
        isOpen={isMenuOpen}
        links={links}
        primaryCta={mobilePrimaryCta}
        loginHref={`${appUrl}/login`}
        onClose={() => setIsMenuOpen(false)}
      />
      <main className="panel-stack landing-page">
        <div className="panel panel--hero">
          <HeroSection
            titleLines={hero.titleLines}
            subtitle={hero.subtitle}
            primaryCta={heroPrimaryCta}
            note={hero.note}
          />
        </div>
        <div className="panel">
          <WaveDivider />
          <ProductSection />
        </div>
        <div className="panel">
          <AudienceSection />
        </div>
        <div className="panel">
          <PortalsSection />
        </div>
        {schools.length > 0 && (
          <div className="panel">
            <SchoolsSection schools={schools} />
          </div>
        )}
        <div className="panel panel--pricing-interactive">
          <PricingSection intro={pricingIntro} note={pricingNote} appUrl={appUrl} />
        </div>
        <div className="panel panel--onboarding">
          <OnboardingLeadSection scheduleUrl={scheduleUrl} demoHref={demoHref} />
          <div className="panel-footer">
            <FooterSection links={footerLinks} />
          </div>
        </div>
      </main>
    </>
  )
}
