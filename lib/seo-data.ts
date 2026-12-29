// Φόρτωση πλυντηρίων για SEO (server μόνο, cache 1 ώρα). Αν η βάση δεν απαντήσει, επιστρέφει κενό:
// η σελίδα ανοίγει κανονικά, απλώς χωρίς τα επιπλέον στοιχεία.
import { createClient } from '@supabase/supabase-js'
import { unstable_cache } from 'next/cache'
import type { SeoLocation } from './seo-text'

const COLS = `name, slug, address, city, is_active, lat, lng, photos, updated_at,
  services(name, price, price_suv, is_active, is_range, price_min, price_max, price_min_suv, price_max_suv),
  location_hours(day_of_week, is_closed, open_time, close_time, open_time2, close_time2), reviews(rating)`

const db = () => createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

// Σφάλμα βάσης → throw μέσα στο cache ώστε να ΜΗΝ αποθηκευτεί κενό αποτέλεσμα για 1 ώρα.
const loadOne = unstable_cache(async (slug: string) => {
  const { data, error } = await db().from('locations').select(COLS).eq('slug', slug).maybeSingle()
  if (error) throw new Error(error.message)
  return data as unknown as SeoLocation | null
}, ['seo-location-v1'], { revalidate: 3600 })

const loadAll = unstable_cache(async () => {
  const { data, error } = await db().from('locations').select('name, slug, address, city, updated_at').eq('is_active', true).order('city')
  if (error) throw new Error(error.message)
  return (data || []) as { name: string; slug: string; address: string | null; city: string | null; updated_at: string | null }[]
}, ['seo-locations-v1'], { revalidate: 3600 })

export async function getSeoLocation(slug: string): Promise<SeoLocation | null> {
  try { return await loadOne(slug) } catch (e) { console.error('[seo] location', e); return null }
}
export async function getSeoLocations() {
  try { return await loadAll() } catch (e) { console.error('[seo] locations', e); return [] }
}
