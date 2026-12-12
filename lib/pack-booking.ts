// ============================================================
// Πακέτα σε πλυντήρια ΜΕ ΡΑΝΤΕΒΟΥ (π.χ. AS Wash): ο πελάτης κλείνει ώρα «Από πακέτο».
// Κανόνες (όροι πακέτου):
//  • Ίδιο πλυντήριο + ίδια υπηρεσία με το πακέτο.
//  • Κατηγορία: πακέτο ΙΧ → μόνο ΙΧ · πακέτο SUV → SUV ή ΙΧ.
//  • Ημέρες: allowed_dows (ISO 1=Δευτ…7=Κυρ), π.χ. Δευτ–Πέμ.
//  • Ημερομηνία ραντεβού ≤ λήξη πακέτου.
//  • Διαθέσιμα = υπόλοιπο − ραντεβού που έχουν κλειστεί από το πακέτο και δεν έχουν γίνει ακόμα
//    (το πλύσιμο αφαιρείται στο σκανάρισμα ή στο «Δεν ήρθε»· ακύρωση → επιστρέφει).
//  • Οποιοδήποτε αυτοκίνητο του λογαριασμού (το πακέτο δεν δένεται με πινακίδα).
// ============================================================
import type { SupabaseClient } from '@supabase/supabase-js'

export type OwnedPack = {
  id: string; name: string; left: number; available: number; total: number
  vehicleClass: 'car' | 'suv' | 'any'; dows: number[] | null; expiresAt: string
  serviceId: string; locationId: string; perWash: number
  /** Ανοιχτό δώρο: αξία που καλύπτει (π.χ. 15€). Αν το πλύσιμο κοστίζει παραπάνω, τη διαφορά την πληρώνει ο πελάτης στο πλυντήριο. */
  giftValue: number | null
}

export const DOW_LABEL = (dows: number[] | null | undefined): string => {
  if (!dows || !dows.length) return ''
  const s = [...dows].sort().join(',')
  if (s === '1,2,3,4') return 'Δευτ–Πέμ'
  const n = ['', 'Δευ', 'Τρί', 'Τετ', 'Πέμ', 'Παρ', 'Σάβ', 'Κυρ']
  return dows.map(d => n[d] || '').join(', ')
}

// ISO ημέρα (1=Δευτ … 7=Κυρ) από 'YYYY-MM-DD' (ημερομηνία ραντεβού, χωρίς ζώνη ώρας).
export function isoDow(dateStr: string): number {
  const [y, m, d] = dateStr.split('-').map(Number)
  const js = new Date(Date.UTC(y, (m || 1) - 1, d || 1)).getUTCDay() // 0=Κυρ
  return js === 0 ? 7 : js
}

export const isSuv = (vehicleType?: string | null) => String(vehicleType || '') === 'SUV'

/** Γιατί ΔΕΝ ταιριάζει το πακέτο σε αυτό το ραντεβού (null = ταιριάζει). Κείμενο για τον πελάτη. */
export function packMismatch(p: Pick<OwnedPack, 'vehicleClass' | 'dows' | 'expiresAt' | 'available' | 'serviceId' | 'locationId'>,
  b: { locationId: string; serviceId: string; slotDate: string; vehicleType?: string | null }): string | null {
  if (p.locationId !== b.locationId || p.serviceId !== b.serviceId) return 'Το πακέτο σου είναι για άλλη υπηρεσία.'
  if (p.available <= 0) return 'Δεν έχουν μείνει πλυσίματα στο πακέτο (ή είναι ήδη κλεισμένα σε ραντεβού).'
  if (b.slotDate > p.expiresAt.slice(0, 10)) return 'Το πακέτο λήγει πριν από αυτή την ημέρα.'
  if (p.vehicleClass === 'car' && isSuv(b.vehicleType)) return 'Το πακέτο σου είναι για ΙΧ. Για SUV πάρε πακέτο SUV ή πλήρωσε αυτό το πλύσιμο κανονικά.'
  if (p.dows && p.dows.length && !p.dows.includes(isoDow(b.slotDate))) return `Το πακέτο σου ισχύει μόνο ${DOW_LABEL(p.dows) === "Δευτ–Πέμ" ? "Δευτέρα έως Πέμπτη" : DOW_LABEL(p.dows)}. Διάλεξε ώρα αυτές τις ημέρες ή πλήρωσε αυτό το πλύσιμο κανονικά.`
  return null
}

/** Ενεργά πακέτα του χρήστη σε ένα πλυντήριο, με «διαθέσιμα» = υπόλοιπο − ανοιχτά ραντεβού. */
export async function ownedPacks(admin: SupabaseClient, userId: string, locationId: string): Promise<OwnedPack[]> {
  const { data: pus } = await admin.from('pack_purchases')
    .select('id, name, washes_left, washes_total, price, expires_at, status, vehicle_class, allowed_dows, service_id, location_id, gift_value')
    .eq('user_id', userId).eq('location_id', locationId).eq('status', 'active')
    .gt('washes_left', 0).gt('expires_at', new Date().toISOString())
    .order('expires_at', { ascending: true })
  const list = (pus || []) as Record<string, unknown>[]
  if (!list.length) return []
  // Ανοιχτά ραντεβού από πακέτο (δεν έχουν σκαναριστεί/«δεν ήρθε») → δεσμεύουν πλύσιμο.
  const { data: reds } = await admin.from('pack_redemptions')
    .select('purchase_id, booking_id, bookings(status)')
    .in('purchase_id', list.map(p => p.id as string)).is('consumed_at', null)
  const pending = new Map<string, number>()
  for (const r of (reds || []) as { purchase_id: string; bookings: { status?: string } | null }[]) {
    const st = r.bookings?.status
    if (st && st !== 'cancelled' && st !== 'no_show') pending.set(r.purchase_id, (pending.get(r.purchase_id) || 0) + 1)
  }
  return list.map(p => {
    const left = Number(p.washes_left) || 0
    return {
      id: p.id as string, name: String(p.name), left, total: Number(p.washes_total) || 0,
      available: Math.max(0, left - (pending.get(p.id as string) || 0)),
      vehicleClass: (['car', 'suv'].includes(String(p.vehicle_class)) ? p.vehicle_class : 'any') as OwnedPack['vehicleClass'],
      dows: (p.allowed_dows as number[] | null) || null,
      expiresAt: String(p.expires_at), serviceId: String(p.service_id), locationId: String(p.location_id),
      perWash: +(Number(p.price) / Math.max(1, Number(p.washes_total))).toFixed(2),
      giftValue: Number(p.gift_value) > 0 ? Number(p.gift_value) : null,
    }
  })
}
