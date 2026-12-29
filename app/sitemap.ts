import type { MetadataRoute } from 'next'
import { getSeoLocations } from '@/lib/seo-data'
import { SITE } from '@/lib/seo-text'

// Ανανεώνεται κάθε ώρα: νέο ενεργό πλυντήριο μπαίνει μόνο του.
export const revalidate = 3600

export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const locations = await getSeoLocations()
  return [
    { url: SITE, changeFrequency: 'daily', priority: 1 },
    { url: `${SITE}/map`, changeFrequency: 'daily', priority: 0.9 },
    { url: `${SITE}/viologikos`, changeFrequency: 'weekly', priority: 0.7 },
    { url: `${SITE}/apply`, changeFrequency: 'monthly', priority: 0.5 },
    ...locations.map(l => ({
      url: `${SITE}/locations/${encodeURIComponent(l.slug)}`,
      ...(l.updated_at ? { lastModified: new Date(l.updated_at) } : {}),
      changeFrequency: 'weekly' as const, priority: 0.8,
    })),
  ]
}
