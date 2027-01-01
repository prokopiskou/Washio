import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { checkSlotAvailability, shouldNotifyOwnerNow } from '@/lib/availability-server'
import { athensEpoch } from '@/lib/time'
import { sendPush, getLocationOwnerId } from '@/lib/push'
import { isoDow, DOW_LABEL } from '@/lib/pack-booking'

// ============================================================
// Αλλαγή ώρας κράτησης — ΜΟΝΟ μέσω server.
// Πριν, η σελίδα έγραφε slot_date/slot_start_time απευθείας: χωρίς έλεγχο
// ωραρίου/μανικών/διάρκειας, χωρίς να κοιτά αν το update απέτυχε.
// ============================================================

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

const TWO_HOURS = 2 * 60 * 60 * 1000
const ONE_HOUR = 60 * 60 * 1000

export async function POST(req: NextRequest) {
  try {
    const { bookingId, slotDate, slotStartTime } = await req.json()
    if (!bookingId || !slotDate || !slotStartTime) {
      return NextResponse.json({ error: 'Λείπουν στοιχεία' }, { status: 400 })
    }
    const hhmm = String(slotStartTime).slice(0, 5)

    const authClient = await createServerClient()
    const { data: { user } } = await authClient.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
    const isAdmin = isAdminEmail(user.email)

    const { data: booking } = await admin
      .from('bookings')
      .select('id, user_id, location_id, service_id, slot_date, slot_start_time, status, booking_ref, stripe_payment_status, checked_in_at, locations(name)')
      .eq('id', bookingId)
      .maybeSingle()
    if (!booking) return NextResponse.json({ error: 'Η κράτηση δεν βρέθηκε' }, { status: 404 })
    if (!isAdmin && booking.user_id !== user.id) {
      return NextResponse.json({ error: 'Δεν επιτρέπεται' }, { status: 403 })
    }
    if (!['confirmed', 'pending'].includes(String(booking.status)) || booking.checked_in_at) {
      return NextResponse.json({ error: 'Η κράτηση δεν μπορεί να αλλάξει.' }, { status: 409 })
    }
    // Από πακέτο: η νέα μέρα πρέπει να ισχύει για το πακέτο (π.χ. Δευτ–Πέμ, λήξη).
    if (booking.stripe_payment_status === 'pack' && /^\d{4}-\d{2}-\d{2}$/.test(String(slotDate))) {
      const { data: red } = await admin.from('pack_redemptions').select('pack_purchases(allowed_dows, expires_at)').eq('booking_id', booking.id).maybeSingle()
      const pu = (red as { pack_purchases?: { allowed_dows?: number[] | null; expires_at?: string } | null } | null)?.pack_purchases
      if (pu?.allowed_dows?.length && !pu.allowed_dows.includes(isoDow(String(slotDate)))) {
        return NextResponse.json({ error: `Το πακέτο σου ισχύει μόνο ${DOW_LABEL(pu.allowed_dows) === 'Δευτ–Πέμ' ? 'Δευτέρα έως Πέμπτη' : DOW_LABEL(pu.allowed_dows)}. Διάλεξε μία από αυτές τις μέρες.` }, { status: 409 })
      }
      if (pu?.expires_at && String(slotDate) > pu.expires_at.slice(0, 10)) {
        return NextResponse.json({ error: 'Το πακέτο λήγει πριν από αυτή τη μέρα.' }, { status: 409 })
      }
    }

    // Κανόνας πελάτη. Κάρτα: ≥2 ώρες πριν στο παλιό ΚΑΙ στο νέο ραντεβού.
    // Πληρωμή στο πλυντήριο (1/1/2027): αλλαγή μέχρι την ώρα του ραντεβού (όπως η ακύρωση) — καλύτερα
    // να μεταφερθεί παρά να ακυρωθεί την τελευταία ώρα· νέα ώρα ≥ 1 ώρα μπροστά.
    if (!isAdmin) {
      const now = Date.now()
      const venue = ['pay_at_venue', 'deposit', 'pack'].includes(String(booking.stripe_payment_status || 'pay_at_venue'))
      const oldLimit = venue ? 0 : TWO_HOURS
      const newLimit = venue ? ONE_HOUR : TWO_HOURS
      if (athensEpoch(String(booking.slot_date), String(booking.slot_start_time)) - now <= oldLimit) {
        return NextResponse.json({ error: venue ? 'Η ώρα του ραντεβού έχει περάσει.' : 'Δεν γίνεται αλλαγή λιγότερο από 2 ώρες πριν το ραντεβού.' }, { status: 409 })
      }
      if (athensEpoch(String(slotDate), hhmm) - now < newLimit) {
        return NextResponse.json({ error: venue ? 'Διάλεξε ώρα τουλάχιστον 1 ώρα μπροστά.' : 'Διάλεξε ώρα τουλάχιστον 2 ώρες μπροστά.' }, { status: 409 })
      }
    }

    // Ωράριο / εξαιρέσεις / μάνικες / διάρκεια — κοινοί κανόνες, εξαιρώντας την ίδια.
    const availability = await checkSlotAvailability(admin, {
      locationId: booking.location_id,
      serviceId: booking.service_id,
      slotDate: String(slotDate),
      slotStartTime: hhmm,
      excludeBookingId: booking.id,
    })
    if (!availability.ok) {
      return NextResponse.json({ error: availability.error }, { status: 409 })
    }

    // Ατομική μεταφορά (κλειδαριά + επανέλεγχος πληρότητας στη βάση).
    const { error: rpcErr } = await admin.rpc('move_booking_atomic', {
      p_booking_id: booking.id, p_slot_date: slotDate, p_slot_start: hhmm,
    })
    if (rpcErr) {
      const msg = String(rpcErr.message || '')
      const code = (rpcErr as { code?: string }).code
      if (msg.includes('SLOT_FULL')) {
        return NextResponse.json({ error: 'Η ώρα δεν είναι πλέον διαθέσιμη. Διάλεξε άλλη.' }, { status: 409 })
      }
      if (msg.includes('BOOKING_NOT_ACTIVE')) {
        return NextResponse.json({ error: 'Η κράτηση δεν μπορεί να αλλάξει.' }, { status: 409 })
      }
      if (code === 'PGRST202' || code === '42883' || /could not find the function|does not exist/i.test(msg)) {
        // Η function δεν έχει τρέξει ακόμα (supabase/atomic_booking.sql) → απλό update.
        console.warn('move_booking_atomic missing — falling back to plain update. Run supabase/atomic_booking.sql!')
        const { error: updErr } = await admin.from('bookings')
          .update({ slot_date: slotDate, slot_start_time: hhmm + ':00', reminder_sent: false })
          .eq('id', booking.id)
        if (updErr) return NextResponse.json({ error: updErr.message }, { status: 500 })
      } else {
        return NextResponse.json({ error: msg }, { status: 500 })
      }
    }

    // Ενημέρωση πλυντηρίου: αν η ΠΑΛΙΑ ή η ΝΕΑ ώρα είναι σήμερα (και είναι ανοιχτό) — αλλιώς περιμένει
    // στις 17:00 έναν πελάτη που μετέφερε για αύριο. Από → προς, ώστε να μη χρειάζεται να ψάξει.
    try {
      const oldDate = String(booking.slot_date), oldTime = String(booking.slot_start_time).slice(0, 5)
      const MON = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']
      const lbl = (d: string, t: string) => { const x = new Date(d + 'T12:00:00'); return `${x.getDate()} ${MON[x.getMonth()]} ${t}` }
      if (await shouldNotifyOwnerNow(admin, booking.location_id, String(slotDate)) || await shouldNotifyOwnerNow(admin, booking.location_id, oldDate)) {
        const ownerId = await getLocationOwnerId(booking.location_id)
        await sendPush(ownerId, {
          title: 'Αλλαγή ώρας κράτησης 🔄',
          body: `${booking.booking_ref}: ${lbl(oldDate, oldTime)} → ${lbl(String(slotDate), hhmm)}`,
          url: `/dashboard?booking=${booking.id}`,
        })
      }
    } catch { /* best-effort */ }

    return NextResponse.json({ success: true, slotDate, slotStartTime: hhmm })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Σφάλμα'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
