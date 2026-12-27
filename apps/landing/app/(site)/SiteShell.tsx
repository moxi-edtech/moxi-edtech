'use client'

import type { ReactNode } from 'react'
import { usePathname } from 'next/navigation'
import { useMemo, useState, useEffect } from 'react'
import { commercialHref } from '../lib/commercial-attribution'
import { FooterSection } from '../components/landing/sections/FooterSection'
import { MobileMenu } from '../components/landing/sections/MobileMenu'
import { Navbar } from '../components/landing/sections/Navbar'
import { footerLinks, navLinks } from '../data/landing'

export function SiteShell({ children }: { children: ReactNode }) {
  const [isMenuOpen, setIsMenuOpen] = useState(false)
  const pathname = usePathname()
  const [demoHref,setDemoHref]=useState('/demonstracao')
  const [diagnosisHref,setDiagnosisHref]=useState('/diagnostico')
  useEffect(()=>{setDemoHref(commercialHref('/demonstracao',window.location.search));setDiagnosisHref(commercialHref('/diagnostico',window.location.search))},[pathname])
  const isDiagnosisPage = pathname === '/diagnostico'
  const appUrl = process.env.NEXT_PUBLIC_APP_URL ?? 'https://app.klasse.ao'
  const navPrimaryCta = { label: 'Solicitar demonstração', href: demoHref }
  const navLinksWithHome = useMemo(
    () => navLinks.map((link) => ({ ...link, href: link.href === '/diagnostico' ? diagnosisHref : link.href.startsWith('#') ? `/${link.href}` : link.href })),
    [diagnosisHref]
  )

  return (
    <div className="landing-site-shell">
      <Navbar
        appUrl={appUrl}
        links={navLinksWithHome}
        primaryCta={navPrimaryCta}
        onMenuToggle={() => setIsMenuOpen((prev) => !prev)}
      />
      <MobileMenu
        isOpen={isMenuOpen}
        links={navLinksWithHome}
        primaryCta={navPrimaryCta}
        loginHref={`${appUrl}/login`}
        onClose={() => setIsMenuOpen(false)}
      />
      <main className={isDiagnosisPage ? 'diagnosis-main' : 'relative flex-1 pt-32 md:pt-40 lg:pt-48 pb-24'}>
        {children}
      </main>
      <div className="relative z-10 mt-auto">
        <FooterSection links={footerLinks} />
      </div>
    </div>
  )
}
