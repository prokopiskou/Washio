import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isReviewerEmail } from '@/lib/internal'
import { ipFrom, isThrottled } from '@/lib/throttle'
import { checkSlotAvailability, shouldNotifyOwnerNow } from '@/lib/availability-server'
import { insertBookingAtomic } from '@/lib/book-atomic'
import { sendPush } from '@/lib/push'
import { sendOwnerBookingEmail } from '@/lib/owner-notify'
import { notifyAdminNewBooking } from '@/lib/admin-notify'
import { checkinCode } from '@/lib/checkin'
import { sizeOfModel } from '@/lib/car-models'
import { alertCritical } from '@/lib/alert'
import { ownedPacks, packMismatch } from '@/lib/pack-booking'

// ============================================================
// Ραντεβού «Από πακέτο» (πλυντήρια με ραντεβού, π.χ. AS Wash). Καμία πληρωμή — το πλύσιμο
// είναι προπληρωμένο. Το πακέτο ελέγχεται ΕΔΩ (lib/pack-booking): πλυντήριο/υπηρεσία,
// ΙΧ/SUV, ημέρες, λήξη, διαθέσιμα. Το πλύσιμο αφαιρείται στο σκανάρισμα ή στο «Δεν ήρθε».
// POST { purchaseId, serviceId, locationId, slotDate, slotStartTime, carPlate, vehicleType, carModel, isTaxi }
// ============================================================

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const MONTHS = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const purchaseId = String(body.purchaseId || '')
    const serviceId = String(body.serviceId || '')
    const locationId = String(body.locationId || '')
    const slotDate = String(body.slotDate || '')
    const slotStartTime = String(body.slotStartTime || '')
    const carModel = String(body.carModel || '').replace(/[<>]/g, '').trim().slice(0, 60)
    const isTaxi = body.isTaxi === true
    const vehicleType = sizeOfModel(carModel) || String(body.vehicleType || '')
    const carPlate = String(body.carPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12)

    const sb = await createServerClient()
    const { data: { user } } = await sb.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
    if (await isThrottled('pack:u:' + user.id, 10, 60 * 60 * 1000) || await isThrottled('pack:ip:' + ipFrom(req), 30, 60 * 60 * 1000)) {
      return NextResponse.json({ error: 'Πολλές κρατήσεις σε λίγο χρόνο. Δοκίμασε αργότερα.' }, { status: 429 })
    }
    if (!purchaseId || !serviceId || !locationId || !/^\d{4}-\d{2}-\d{2}$/.test(slotDate) || !slotStartTime) {
      return NextResponse.json({ error: 'Λείπουν στοιχεία κράτησης' }, { status: 400 })
    }

    const pack = (await ownedPacks(admin, user.id, locationId)).find(p => p.id === purchaseId)
    if (!pack) return NextResponse.json({ error: 'Το πακέτο δεν βρέθηκε ή δεν είναι ενεργό' }, { status: 404 })
    const why = packMismatch(pack, { locationId, serviceId, slotDate, vehicleType })
    if (why) return NextResponse.json({ error: why }, { status: 409 })

    const [{ data: svc }, availability] = await Promise.all([
      admin.from('services').select('id, name, duration_minutes').eq('id', serviceId).eq('location_id', locationId).eq('is_active', true).maybeSingle(),
      checkSlotAvailability(admin, { locationId, serviceId, slotDate, slotStartTime }),
    ])
    if (!svc) return NextResponse.json({ error: 'Άκυρη υπηρεσία' }, { status: 400 })
    if (!availability.ok) return NextResponse.json({ error: availability.error || 'Η ώρα δεν είναι διαθέσιμη' }, { status: 409 })

    const bookingRef = 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()
    const inserted = await insertBookingAtomic(admin, {
      booking_ref: bookingRef,
      duration_minutes: Math.max(30, Number(svc.duration_minutes) || 30),
      source: 'platform',
      user_id: user.id, location_id: locationId, service_id: serviceId, slot_id: null,
      slot_date: slotDate, slot_start_time: slotStartTime,
      car_plate: carPlate || null,
      total_amount: pack.perWash, service_price: pack.perWash, addons: [], coupon_amount: 0,
      platform_fee: 0, // η προμήθεια χρεώθηκε στην αγορά του πακέτου
      stripe_payment_intent_id: null, stripe_payment_status: 'pack',
      paid_at: new Date().toISOString(), status: 'confirmed',
    })
    if (!inserted.ok) {
      const status = inserted.code === 'SLOT_FULL' ? 409 : 500
      return NextResponse.json({ error: inserted.message }, { status })
    }
    const { error: redErr } = await admin.from('pack_redemptions').insert({ purchase_id: pack.id, booking_id: inserted.id })
    if (redErr) {
      // Χωρίς σύνδεση με το πακέτο η κράτηση θα ήταν «δωρεάν» → ακυρώνεται.
      await admin.from('bookings').update({ status: 'cancelled', cancellation_reason: 'pack_link_failed' }).eq('id', inserted.id)
      await alertCritical('Πακέτο: αποτυχία σύνδεσης κράτησης', `${bookingRef} · ${redErr.message}`)
      return NextResponse.json({ error: 'Σφάλμα. Δοκίμασε ξανά.' }, { status: 500 })
    }
    try {
      const extra: Record<string, unknown> = { device_id: (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null, client_ip: ipFrom(req) || null }
      if (carModel) extra.car_model = carModel
      if (isTaxi) extra.is_taxi = true
      await admin.from('bookings').update(extra).eq('id', inserted.id)
    } catch { /* best-effort */ }

    // Ειδοποιήσεις πλυντηρίου (ίδια λογική με κάρτα/μετρητά).
    const { data: loc } = await admin.from('locations').select('name, owner_id').eq('id', locationId).maybeSingle()
    const vehicleLine = [carModel, carPlate, isTaxi ? '🚕 ΤΑΞΙ' : ''].filter(Boolean).join(' · ')
    const d = new Date(slotDate)
    if (!isReviewerEmail(user.email)) {
      if (await shouldNotifyOwnerNow(admin, locationId, slotDate)) {
        await sendPush((loc as { owner_id?: string } | null)?.owner_id, {
          title: '🎟 Νέα κράτηση — ΑΠΟ ΠΑΚΕΤΟ (προπληρωμένη)',
          body: `Μην εισπράξεις τίποτα • ${svc.name} • ${d.getDate()} ${MONTHS[d.getMonth()]} ${slotStartTime.slice(0, 5)}${vehicleLine ? ' • ' + vehicleLine : ''}`,
          url: `/dashboard?booking=${inserted.id}`,
        })
      }
      await sendOwnerBookingEmail(admin, {
        ownerId: (loc as { owner_id?: string } | null)?.owner_id, locationId, locationName: loc?.name,
        bookingRef, serviceName: `${svc.name} · από πακέτο`, slotDate, slotStartTime, carPlate: vehicleLine,
        total: pack.perWash, isCash: false, addons: [],
      })
    }
    await notifyAdminNewBooking({
      bookingRef, locationName: loc?.name || '—', serviceName: `${svc.name} (πακέτο)`,
      slotDate, slotTime: slotStartTime, total: pack.perWash, coupon: 0, method: 'card', customerEmail: user.email || null,
    }).catch(() => {})

    return NextResponse.json({ ok: true, ref: bookingRef, checkin: checkinCode(bookingRef), left: pack.available - 1, pack: pack.name })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Σφάλμα'
    await alertCritical('Αποτυχία κράτησης από πακέτο', msg)
    return NextResponse.json({ error: 'Σφάλμα. Δοκίμασε ξανά.' }, { status: 500 })
  }
}
