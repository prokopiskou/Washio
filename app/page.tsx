import type { Metadata } from 'next'
import HomePage from './HomePage'
import { getSeoLocations } from '@/lib/seo-data'
import { SITE, jsonLdHtml, siteJsonLd } from '@/lib/seo-text'

// Η οθόνη είναι όλη στο HomePage.tsx. Εδώ μόνο ό,τι διαβάζουν Google και AI χωρίς JavaScript.
export const revalidate = 3600
export const metadata: Metadata = { alternates: { canonical: SITE } }

export default async function Page() {
  const locations = await getSeoLocations()
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(siteJsonLd)} />
      <noscript>
        <h1>Washio: κράτηση πλυσίματος αυτοκινήτου</h1>
        <p>Βρες πλυντήριο αυτοκινήτων κοντά σου, δες τιμές και ελεύθερες ώρες και κλείσε εύκολα και γρήγορα.</p>
        {locations.length > 0 && (
          <>
            <h2>Πλυντήρια</h2>
            <ul>{locations.map(l => (
              <li key={l.slug}><a href={`/locations/${encodeURIComponent(l.slug)}`}>{[l.name, l.address, l.city].filter(Boolean).join(', ')}</a></li>
            ))}</ul>
          </>
        )}
      </noscript>
      <HomePage />
    </>
  )
}
