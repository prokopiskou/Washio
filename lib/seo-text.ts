// Κείμενα & δομημένα στοιχεία (schema.org) για Google και AI αναζήτηση. Καθαρές συναρτήσεις, χωρίς βάση.
// ΜΟΝΟ ό,τι βλέπει ήδη ο πελάτης στη σελίδα του πλυντηρίου. Ποτέ τηλέφωνο/ΑΦΜ/IBAN (βλ. supabase/lockdown_public.sql).
import { flattenRange } from './range-price'

export const SITE = 'https://www.washio.gr'

export type SeoService = {
  name: string; price: number | null; price_suv?: number | null; is_active?: boolean | null
  is_range?: boolean | null; price_min?: number | null; price_max?: number | null
  price_min_suv?: number | null; price_max_suv?: number | null
}
export type SeoHours = {
  day_of_week: number; is_closed: boolean | null
  open_time: string | null; close_time: string | null; open_time2?: string | null; close_time2?: string | null
}
export type SeoLocation = {
  name: string; slug: string; address: string | null; city: string | null; is_active: boolean | null
  lat: number | null; lng: number | null; photos: string[] | null; updated_at?: string | null
  services: SeoService[] | null; location_hours: SeoHours[] | null; reviews: { rating: number }[] | null
}

const DAYS_EN = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const DAYS_EL = ['Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο', 'Κυριακή']
const hm = (t: string) => t.slice(0, 5)
const num = (n: number) => String(n).replace('.', ',')

export function activeServices(l: SeoLocation) {
  return (l.services || []).filter(s => s.is_active !== false).map(flattenRange).map(s => ({
    name: s.name, from: !!s.is_range, price: Number(s.is_range ? s.price_min : s.price) || 0,
  })).filter(s => s.price > 0)
}

export function rating(l: SeoLocation) {
  const r = (l.reviews || []).map(x => Number(x.rating)).filter(x => x > 0)
  return r.length ? { avg: Math.round((r.reduce((a, b) => a + b, 0) / r.length) * 10) / 10, count: r.length } : null
}

function hourRanges(h: SeoHours): [string, string][] {
  if (h.is_closed) return []
  const out: [string, string][] = []
  if (h.open_time && h.close_time) out.push([hm(h.open_time), hm(h.close_time)])
  if (h.open_time2 && h.close_time2) out.push([hm(h.open_time2), hm(h.close_time2)])
  return out
}
const sortedHours = (l: SeoLocation) =>
  [...(l.location_hours || [])].filter(h => h.day_of_week >= 1 && h.day_of_week <= 7).sort((a, b) => a.day_of_week - b.day_of_week)

export function locationTitle(l: SeoLocation) {
  return `${l.name}${l.city ? `, ${l.city}` : ''} | Πλύσιμο αυτοκινήτου · Washio`
}

export function locationDescription(l: SeoLocation) {
  const s = activeServices(l), r = rating(l)
  const place = [l.address, l.city].filter(Boolean).join(', ')
  return [
    `Πλυντήριο αυτοκινήτων ${l.name}${place ? `: ${place}` : ''}.`,
    s.length ? `Τιμές από ${num(Math.min(...s.map(x => x.price)))}€.` : '',
    r ? `Βαθμολογία ${num(r.avg)}/5 (${r.count}).` : '',
    'Δες ελεύθερες ώρες και κλείσε εύκολα και γρήγορα.',
  ].filter(Boolean).join(' ')
}

/** Γραμμές κειμένου για όσους διαβάζουν τη σελίδα χωρίς JavaScript. */
export function locationLines(l: SeoLocation) {
  return {
    services: activeServices(l).map(s => `${s.name}: ${s.from ? 'από ' : ''}${num(s.price)}€`),
    hours: sortedHours(l).map(h => {
      const r = hourRanges(h)
      return `${DAYS_EL[h.day_of_week - 1]}: ${r.length ? r.map(x => x.join('–')).join(' και ') : 'κλειστά'}`
    }),
  }
}

export function locationJsonLd(l: SeoLocation) {
  const url = `${SITE}/locations/${encodeURIComponent(l.slug)}`
  const r = rating(l), s = activeServices(l)
  const hours = sortedHours(l).flatMap(h => hourRanges(h).map(([opens, closes]) => ({
    '@type': 'OpeningHoursSpecification', dayOfWeek: `https://schema.org/${DAYS_EN[h.day_of_week - 1]}`, opens, closes,
  })))
  const images = (l.photos || []).filter(p => /^https?:\/\//.test(p)).slice(0, 5)
  return {
    '@context': 'https://schema.org', '@type': 'AutoWash', '@id': url, url, name: l.name,
    address: { '@type': 'PostalAddress', streetAddress: l.address || undefined, addressLocality: l.city || undefined, addressCountry: 'GR' },
    ...(l.lat && l.lng ? { geo: { '@type': 'GeoCoordinates', latitude: l.lat, longitude: l.lng } } : {}),
    ...(images.length ? { image: images } : {}),
    ...(hours.length ? { openingHoursSpecification: hours } : {}),
    ...(s.length ? {
      hasOfferCatalog: {
        '@type': 'OfferCatalog', name: 'Υπηρεσίες πλυσίματος',
        itemListElement: s.map(x => ({
          '@type': 'Offer', itemOffered: { '@type': 'Service', name: x.name },
          priceSpecification: { '@type': 'PriceSpecification', priceCurrency: 'EUR', ...(x.from ? { minPrice: x.price } : { price: x.price }) },
        })),
      },
    } : {}),
    ...(r ? { aggregateRating: { '@type': 'AggregateRating', ratingValue: r.avg, reviewCount: r.count, bestRating: 5, worstRating: 1 } } : {}),
    potentialAction: { '@type': 'ReserveAction', target: url, name: 'Κράτηση πλυσίματος' },
  }
}

export const siteJsonLd = {
  '@context': 'https://schema.org', '@type': 'Organization', '@id': `${SITE}/#organization`,
  name: 'Washio', url: SITE, logo: `${SITE}/washio-logo.png`,
  description: 'Πλατφόρμα κράτησης πλυσίματος αυτοκινήτου στην Ελλάδα.', areaServed: 'GR',
}

/** Ασφαλές JSON μέσα σε <script>: το «<» γίνεται < ώστε όνομα πλυντηρίου να μην μπορεί να κλείσει το script. */
export const jsonLdHtml = (o: unknown) => ({ __html: JSON.stringify(o).replace(/</g, '\\u003c') })
