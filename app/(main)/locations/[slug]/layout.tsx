import type { Metadata } from 'next'
import { getSeoLocation } from '@/lib/seo-data'
import { SITE, jsonLdHtml, locationDescription, locationJsonLd, locationLines, locationTitle } from '@/lib/seo-text'

// Μόνο για Google/AI: τίτλος, περιγραφή, δομημένα στοιχεία. Η οθόνη του πελάτη (page.tsx) δεν αλλάζει.
type Props = { children: React.ReactNode; params: Promise<{ slug: string }> }

const clean = (s: string) => { try { return decodeURIComponent(s) } catch { return s } }

export async function generateMetadata({ params }: Omit<Props, 'children'>): Promise<Metadata> {
  const loc = await getSeoLocation(clean((await params).slug))
  if (!loc) return {}
  const title = locationTitle(loc), description = locationDescription(loc)
  const url = `${SITE}/locations/${encodeURIComponent(loc.slug)}`
  const image = (loc.photos || []).find(p => /^https?:\/\//.test(p))
  return {
    title, description,
    alternates: { canonical: url },
    openGraph: { title, description, url, siteName: 'Washio', locale: 'el_GR', type: 'website', ...(image ? { images: [image] } : {}) },
    ...(loc.is_active === false ? { robots: { index: false } } : {}),
  }
}

export default async function LocationLayout({ children, params }: Props) {
  const loc = await getSeoLocation(clean((await params).slug))
  if (!loc || loc.is_active === false) return <>{children}</>
  const { services, hours } = locationLines(loc)
  return (
    <>
      <script type="application/ld+json" dangerouslySetInnerHTML={jsonLdHtml(locationJsonLd(loc))} />
      <noscript>
        <h1>{loc.name}</h1>
        <p>{locationDescription(loc)}</p>
        {services.length > 0 && <><h2>Υπηρεσίες και τιμές</h2><ul>{services.map((s, i) => <li key={i}>{s}</li>)}</ul></>}
        {hours.length > 0 && <><h2>Ωράριο</h2><ul>{hours.map(h => <li key={h}>{h}</li>)}</ul></>}
      </noscript>
      {children}
    </>
  )
}
