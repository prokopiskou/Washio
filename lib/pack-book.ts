// Κράτηση ραντεβού «Από πακέτο» — server-only. Κοινή για:
//   • api/bookings/create-pack (έχει ήδη πακέτο → κλείνει ώρα)
//   • lib/packs fulfillPackIntent (αγόρασε πακέτο ΜΕΣΑ στο checkout → η ώρα κλείνει αυτόματα)
// Idempotent όταν δίνεται bookingRef (ίδιο ref → δεν ξαναγράφεται).
import type { SupabaseClient } from '@supabase/supabase-js'
import { isReviewerEmail } from '@/lib/internal'
import { checkSlotAvailability, shouldNotifyOwnerNow } from '@/lib/availability-server'
import { insertBookingAtomic } from '@/lib/book-atomic'
import { sendPush } from '@/lib/push'
import { sendOwnerBookingEmail } from '@/lib/owner-notify'
import { notifyAdminNewBooking } from '@/lib/admin-notify'
import { checkinCode } from '@/lib/checkin'
import { alertCritical } from '@/lib/alert'
import { ownedPacks, packMismatch, isSuv } from '@/lib/pack-booking'

const MONTHS = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']

export type PackBookInput = {
  userId: string; userEmail: string | null; purchaseId: string
  serviceId: string; locationId: string; slotDate: string; slotStartTime: string
  carPlate: string; vehicleType: string; carModel: string; isTaxi: boolean
  bookingRef?: string; deviceId?: string | null; clientIp?: string | null
}
export type PackBookResult =
  | { ok: true; id: string; ref: string; checkin: string; left: number; packName: string; existing?: boolean }
  | { ok: false; error: string; status: number; slotFull?: boolean }

export async function bookWithPack(admin: SupabaseClient, b: PackBookInput): Promise<PackBookResult> {
  if (b.bookingRef) {
    const { data: ex } = await admin.from('bookings').select('id, booking_ref').eq('booking_ref', b.bookingRef).maybeSingle()
    if (ex) return { ok: true, id: String(ex.id), ref: String(ex.booking_ref), checkin: checkinCode(String(ex.booking_ref)), left: 0, packName: '', existing: true }
  }
  const pack = (await ownedPacks(admin, b.userId, b.locationId)).find(p => p.id === b.purchaseId)
  if (!pack) return { ok: false, error: 'Το πακέτο δεν βρέθηκε ή δεν είναι ενεργό', status: 404 }
  const why = packMismatch(pack, { locationId: b.locationId, serviceId: b.serviceId, slotDate: b.slotDate, vehicleType: b.vehicleType })
  if (why) return { ok: false, error: why, status: 409 }

  const [{ data: svc }, availability] = await Promise.all([
    admin.from('services').select('id, name, duration_minutes, price, price_suv').eq('id', b.serviceId).eq('location_id', b.locationId).eq('is_active', true).maybeSingle(),
    checkSlotAvailability(admin, { locationId: b.locationId, serviceId: b.serviceId, slotDate: b.slotDate, slotStartTime: b.slotStartTime }),
  ])
  if (!svc) return { ok: false, error: 'Άκυρη υπηρεσία', status: 400 }
  if (!availability.ok) return { ok: false, error: availability.error || 'Η ώρα δεν είναι πλέον διαθέσιμη', status: 409, slotFull: true }

  // Ανοιχτό δώρο (lib/gifts): καλύπτει έως giftValue· διαφορά (π.χ. SUV ή ακριβότερο πλυντήριο) → πληρώνεται στο κατάστημα.
  const full = isSuv(b.vehicleType) && Number(svc.price_suv) > 0 ? Number(svc.price_suv) : Number(svc.price) || 0
  const covered = pack.giftValue ? +Math.min(full || pack.giftValue, pack.giftValue).toFixed(2) : pack.perWash
  const due = pack.giftValue ? Math.max(0, +(full - covered).toFixed(2)) : 0
  const bookTotal = pack.giftValue ? (full || covered) : pack.perWash

  const bookingRef = b.bookingRef || 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()
  const inserted = await insertBookingAtomic(admin, {
    booking_ref: bookingRef,
    duration_minutes: Math.max(30, Number(svc.duration_minutes) || 30),
    source: 'platform',
    user_id: b.userId, location_id: b.locationId, service_id: b.serviceId, slot_id: null,
    slot_date: b.slotDate, slot_start_time: b.slotStartTime,
    car_plate: b.carPlate || null,
    // coupon_amount σε κράτηση πακέτου = ό,τι καλύπτει το δώρο, ΜΟΝΟ όταν υπάρχει διαφορά προς είσπραξη (dashboard: «Εισπράττεις τη διαφορά»).
    total_amount: bookTotal, service_price: bookTotal, addons: [], coupon_amount: due > 0 ? covered : 0,
    platform_fee: 0, // η προμήθεια χρεώθηκε στην αγορά του πακέτου
    stripe_payment_intent_id: null, stripe_payment_status: 'pack',
    paid_at: new Date().toISOString(), status: 'confirmed',
  })
  if (!inserted.ok) {
    if (inserted.code === 'DUPLICATE' && b.bookingRef) {
      const { data: ex } = await admin.from('bookings').select('id').eq('booking_ref', bookingRef).maybeSingle()
      if (ex) return { ok: true, id: String(ex.id), ref: bookingRef, checkin: checkinCode(bookingRef), left: 0, packName: pack.name, existing: true }
    }
    return { ok: false, error: inserted.message, status: inserted.code === 'SLOT_FULL' ? 409 : 500, slotFull: inserted.code === 'SLOT_FULL' }
  }
  const { error: redErr } = await admin.from('pack_redemptions').insert({ purchase_id: pack.id, booking_id: inserted.id })
  if (redErr) {
    // Χωρίς σύνδεση με το πακέτο η κράτηση θα ήταν «δωρεάν» → ακυρώνεται.
    await admin.from('bookings').update({ status: 'cancelled', cancellation_reason: 'pack_link_failed' }).eq('id', inserted.id)
    await alertCritical('Πακέτο: αποτυχία σύνδεσης κράτησης', `${bookingRef} · ${redErr.message}`)
    return { ok: false, error: 'Σφάλμα. Δοκίμασε ξανά.', status: 500 }
  }
  // Ανοιχτό δώρο: το πλυντήριο πληρώνεται από το Washio ό,τι καλύπτει το δώρο (τιμή πακέτου = covered).
  if (pack.giftValue) {
    try {
      const { data: lr } = await admin.from('locations').select('commission_rate').eq('id', b.locationId).maybeSingle()
      const rate = Number(lr?.commission_rate ?? 10)
      await admin.from('pack_purchases').update({ price: covered, platform_fee: +(covered * rate / 100).toFixed(2) }).eq('id', pack.id)
    } catch { /* best-effort */ }
  }
  try {
    const extra: Record<string, unknown> = { device_id: b.deviceId || null, client_ip: b.clientIp || null }
    if (b.carModel) extra.car_model = b.carModel
    if (b.isTaxi) extra.is_taxi = true
    await admin.from('bookings').update(extra).eq('id', inserted.id)
  } catch { /* best-effort */ }

  // Ειδοποιήσεις πλυντηρίου (ίδια λογική με κάρτα/μετρητά).
  const { data: loc } = await admin.from('locations').select('name, owner_id').eq('id', b.locationId).maybeSingle()
  const vehicleLine = [b.carModel, b.carPlate, b.isTaxi ? '🚕 ΤΑΞΙ' : ''].filter(Boolean).join(' · ')
  const d = new Date(b.slotDate)
  // Δώρο πλυσίματος (lib/gifts): το πακέτο λέγεται «🎁 Δώρο · …» → το πλυντήριο το βλέπει ως ΔΩΡΟ.
  const isGift = String(pack.name || '').startsWith('🎁')
  if (!isReviewerEmail(b.userEmail)) {
    if (await shouldNotifyOwnerNow(admin, b.locationId, b.slotDate)) {
      await sendPush((loc as { owner_id?: string } | null)?.owner_id, {
        title: isGift ? '🎁 Νέα κράτηση — ΔΩΡΟ (προπληρωμένο)' : '🎟 Νέα κράτηση — ΑΠΟ ΠΑΚΕΤΟ (προπληρωμένη)',
        body: `${due > 0 ? `Εισέπραξε ΜΟΝΟ τη διαφορά €${due.toFixed(2)}` : 'Μην εισπράξεις τίποτα'} • ${svc.name} • ${d.getDate()} ${MONTHS[d.getMonth()]} ${b.slotStartTime.slice(0, 5)}${vehicleLine ? ' • ' + vehicleLine : ''}`,
        url: `/dashboard?booking=${inserted.id}`,
      })
    }
    await sendOwnerBookingEmail(admin, {
      ownerId: (loc as { owner_id?: string } | null)?.owner_id, locationId: b.locationId, locationName: loc?.name,
      bookingRef, serviceName: `${svc.name} · ${isGift ? (due > 0 ? `🎁 δώρο · εισπράττεις μόνο τη διαφορά €${due.toFixed(2)}` : '🎁 δώρο (προπληρωμένο)') : 'από πακέτο'}`, slotDate: b.slotDate, slotStartTime: b.slotStartTime, carPlate: vehicleLine,
      total: bookTotal, isCash: false, addons: [],
    })
  }
  await notifyAdminNewBooking({
    bookingRef, locationName: loc?.name || '—', serviceName: `${svc.name} (${isGift ? 'δώρο' : 'πακέτο'})`,
    slotDate: b.slotDate, slotTime: b.slotStartTime, total: bookTotal, coupon: due > 0 ? covered : 0, method: 'card', customerEmail: b.userEmail,
  }).catch(() => {})

  return { ok: true, id: inserted.id, ref: bookingRef, checkin: checkinCode(bookingRef), left: pack.available - 1, packName: pack.name }
}
