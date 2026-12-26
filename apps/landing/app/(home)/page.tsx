import { LandingPage } from '../components/landing/LandingPage'
import { SoftwareApplicationSchema } from '../components/landing/SchemaMarkup'
import { pageMetadata } from '../data/seo'

export const metadata = pageMetadata('/')

export default function Page() {
  return <><SoftwareApplicationSchema /><LandingPage /></>
}
