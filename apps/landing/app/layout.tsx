import type { Metadata } from 'next'
import { Manrope, Sora } from 'next/font/google'
import type { ReactNode } from 'react'

import { CampaignLinks } from './components/landing/CampaignLinks'
import { GoogleAdsConsent } from './components/landing/GoogleAdsConsent'
import { SchemaMarkup } from './components/landing/SchemaMarkup'

import { adsBootstrap, adsTagId } from './lib/google-ads'
import { SITE_URL, publicPages } from './data/seo'
import './globals.css'

const manrope = Manrope({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-manrope',
})

const sora = Sora({
  subsets: ['latin'],
  display: 'swap',
  variable: '--font-sora',
})

export const metadata: Metadata = {
  metadataBase: new URL(SITE_URL),
  title: publicPages['/'].title,
  description: publicPages['/'].description,
  robots: { index: true, follow: true },
}

const adsId = adsTagId(
  process.env.NEXT_PUBLIC_GOOGLE_ADS_ID,
  process.env.NEXT_PUBLIC_GOOGLE_ADS_DEMO_LABEL,
  process.env.NEXT_PUBLIC_GOOGLE_ADS_DIAGNOSIS_LABEL,
)

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="pt-AO">
      <head>
        <meta name="facebook-domain-verification" content="96psjcnshbx9b0pvzy8zyids0nloxd" />
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="" />
        <link rel="icon" href="/logo-klasse.png" type="image/png" />
        <link rel="icon" href="/favicon.ico" sizes="any" />
        <SchemaMarkup />
        {adsId ? <script dangerouslySetInnerHTML={{ __html: adsBootstrap(adsId) }} /> : null}
      </head>
      <body className={`${manrope.variable} ${sora.variable}`}>
        {children}
        <CampaignLinks />
        <GoogleAdsConsent />
      </body>
    </html>
  )
}
