import type { MetadataRoute } from 'next'
import { SITE_URL, publicPages } from './data/seo'

export default function sitemap(): MetadataRoute.Sitemap {
  // Omit lastModified unless a real content modification date is available.
  return Object.keys(publicPages).map((path) => ({ url: new URL(path, SITE_URL).href }))
}
