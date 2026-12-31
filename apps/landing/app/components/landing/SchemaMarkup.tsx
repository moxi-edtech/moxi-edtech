import { pricingPlans, socialLinks } from '../../data/landing'
import { SITE_URL, publicPages } from '../../data/seo'

const organizationId = SITE_URL + '/#organization'
const websiteId = SITE_URL + '/#website'

export function SchemaMarkup() {
  const schema = {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'Organization', '@id': organizationId,
        name: 'KLASSE', url: SITE_URL, logo: SITE_URL + '/logo-klasse.png',
        areaServed: 'AO', sameAs: socialLinks.map((link) => link.href),
      },
      {
        '@type': 'WebSite', '@id': websiteId,
        url: SITE_URL, name: 'KLASSE', inLanguage: 'pt-AO',
        publisher: { '@id': organizationId },
      },
    ],
  }
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
}

/** Render the software offer only on its product homepage, not legal or guide pages. */
export function SoftwareApplicationSchema() {
  const basePlan = pricingPlans.find((plan) => plan.slug === 'basic')!
  const schema = {
    '@context': 'https://schema.org', '@type': 'SoftwareApplication',
    '@id': SITE_URL + '/#software', name: 'KLASSE', url: SITE_URL + '/',
    applicationCategory: 'EducationalApplication', operatingSystem: 'Web',
    description: publicPages['/'].description, inLanguage: 'pt-AO',
    provider: { '@id': organizationId },
    offers: { '@type': 'Offer', name: basePlan.name, price: String(basePlan.price), priceCurrency: 'AOA',
      url: SITE_URL + '/#precos', description: 'Preço mensal do plano Essencial; facturação electrónica sob consulta.' },
  }
  return <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(schema) }} />
}
