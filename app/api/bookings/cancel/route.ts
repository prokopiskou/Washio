import { DEPOSIT_REFUND_HOURS } from '@/lib/deposit'
import { NextRequest, NextResponse } from 'next/server'
import { isReviewerEmail } from '@/lib/internal'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { alertCritical } from '@/lib/alert'
import { sendPush, getLocationOwnerId } from '@/lib/push'
import { shouldNotifyOwnerNow } from '@/lib/availability-server'
import { athensEpoch } from '@/lib/time'
import { Resend } from 'resend'
import { refundCredit } from '@/lib/referral'
import { revokeReferrerReward } from '@/lib/referral-server'
import { restorePackWash } from '@/lib/packs'
import { isVivaRef, orderCodeOf, refund as vivaRefund } from '@/lib/viva'
import { getVivaOrder } from '@/lib/viva-fulfill'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)
const resend = new Resend(process.env.RESEND_API_KEY)

const MONTHS_SHORT = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαϊ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']

function cancellationEmailHtml(data: {
  bookingRef: string
  locationName: string
  service: string
  date: string
  time: string
  refundAmount: string
  isPartial: boolean
  isCash?: boolean
  depositKept?: number
}) {
  const refundBox = (data.depositKept || 0) > 0
    ? `<p style="color: #555; font-size: 12px; margin: 0; line-height: 1.6;">Η ακύρωση έγινε λιγότερο από 24 ώρες πριν το ραντεβού, οπότε η προκαταβολή <strong>€${Number(data.depositKept).toFixed(2)}</strong> δεν επιστρέφεται.</p>`
    : data.isCash
    ? `<p style="color: #555; font-size: 12px; margin: 0; line-height: 1.6;">Η κράτηση ήταν με πληρωμή στο πλυντήριο — δεν υπάρχει καμία χρέωση.</p>`
    : `<p style="color: #E53E3E; font-size: 12px; margin: 0; line-height: 1.6;">
            💳 ${data.isPartial ? 'Μερική επιστροφή' : 'Πλήρης επιστροφή'} <strong>€${data.refundAmount}</strong> εντός <strong>5-7 εργάσιμων ημερών</strong>.
          </p>`
  return `
    <div style="font-family: -apple-system, sans-serif; max-width: 480px; margin: 0 auto; background: #fff;">
      <div style="background: #10182A; padding: 32px; text-align: center; border-radius: 16px 16px 0 0;">
        <h1 style="color: white; font-size: 22px; font-weight: 600; margin: 0;">washio</h1>
      </div>
      <div style="padding: 32px; border: 1px solid #F0F0F0; border-top: none; border-radius: 0 0 16px 16px;">
        <div style="text-align: center; margin-bottom: 28px;">
          <div style="font-size: 36px; margin-bottom: 12px;">❌</div>
          <h2 style="font-size: 18px; font-weight: 600; color: #10182A; margin: 0 0 6px;">Η κράτηση ακυρώθηκε</h2>
          <p style="color: #999; font-size: 13px; margin: 0;">Κωδικός: <strong>${data.bookingRef}</strong></p>
        </div>
        <div style="background: #F7F7F7; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
          <table style="width: 100%; font-size: 13px; border-collapse: collapse;">
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Σταθμός</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.locationName}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Υπηρεσία</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.service}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Ημερομηνία</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.date}</td></tr>
            <tr><td style="color: #999; padding: 6px 0;">Ώρα</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0;">${data.time}</td></tr>
          </table>
        </div>
        <div style="background: ${data.isCash ? '#F7F7F7' : '#FFF5F5'}; border-radius: 10px; padding: 14px 16px; margin-bottom: 24px;">
          ${refundBox}
        </div>
        <a href="https://washio.gr" style="display: block; background: #10182A; color: white; text-align: center; padding: 14px; border-radius: 12px; text-decoration: none; font-size: 14px; font-weight: 500; margin-bottom: 24px;">Νέα κράτηση →</a>
        <p style="color: #CCC; font-size: 11px; text-align: center; margin: 0;">Washio · support@washio.gr</p>
      </div>
    </div>
  `
}

export async function POST(req: NextRequest) {
  try {
    const { bookingId, refundAmount, isPartial, reason, details } = await req.json()

    if (!bookingId) {
      return NextResponse.json({ error: 'Missing bookingId' }, { status: 400 })
    }

    // Authorization: πρέπει να είναι συνδεδεμένος, ΚΑΙ admin Ή ιδιοκτήτης της κράτησης.
    const authClient = await createServerClient()
    const { data: { user } } = await authClient.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
    }
    const admin = isAdminEmail(user.email)

    const { data: booking, error: fetchError } = await supabase
      .from('bookings')
      .select(`
        id, booking_ref, slot_date, slot_start_time, total_amount,
        stripe_payment_intent_id, user_id, location_id, service_id,
        status, refund_amount, stripe_payment_status, source, coupon_amount, deposit_amount,
        locations(name, owner_id),
        services(name)
      `)
      .eq('id', bookingId)
      .single()

    if (fetchError || !booking) {
      console.error('Booking fetch error:', fetchError)
      return NextResponse.json({ error: 'Booking not found' }, { status: 404 })
    }

    // Ποιος ακυρώνει: admin, ο πελάτης της κράτησης, ή ο ιδιοκτήτης του πλυντηρίου.
    const locOwnerId = (booking.locations as { owner_id?: string | null } | null)?.owner_id || null
    const isCustomer = booking.user_id === user.id
    const isOwner = !!locOwnerId && locOwnerId === user.id
    if (!admin && !isCustomer && !isOwner) {
      return NextResponse.json({ error: 'Δεν επιτρέπεται' }, { status: 403 })
    }

    // Κράτηση ΕΚΤΟΣ πλατφόρμας (manual, την πέρασε το πλυντήριο): δεν περνάει από
    // εμάς — κανένα refund/ακύρωση από Washio. Μόνο ο ιδιοκτήτης τη διαχειρίζεται.
    if ((booking as { source?: string | null }).source === 'manual' && !isOwner) {
      return NextResponse.json({ error: 'Κράτηση εκτός πλατφόρμας — τη διαχειρίζεται μόνο το πλυντήριο.' }, { status: 403 })
    }

    // Κράτηση Washio (πλατφόρμα): το πλυντήριο ΔΕΝ μπορεί να την ακυρώσει — μόνο «Δεν εμφανίστηκε»
    // (15' – 5 ώρες μετά την ώρα). Ο πελάτης / admin ακυρώνουν κανονικά.
    if (isOwner && !admin && !isCustomer && (booking as { source?: string | null }).source !== 'manual') {
      return NextResponse.json({ error: 'Οι κρατήσεις του Washio δεν ακυρώνονται από το πλυντήριο. Για οποιοδήποτε θέμα επικοινώνησε με το support@washio.gr.' }, { status: 403 })
    }

    // Μόνο ενεργές κρατήσεις ακυρώνονται — όχι ολοκληρωμένες / no-show / ήδη ακυρωμένες.
    if (!['confirmed', 'pending'].includes(String(booking.status))) {
      return NextResponse.json({ error: 'Η κράτηση δεν μπορεί να ακυρωθεί (έχει ολοκληρωθεί ή ακυρωθεί ήδη).' }, { status: 409 })
    }

    // Όριο πελάτη (server-side — το UI μόνο δεν φτάνει):
    //  • πληρωμή στο πλυντήριο (μετρητά) → ακύρωση οποιαδήποτε στιγμή ΠΡΙΝ την ώρα του ραντεβού
    //    (δεν υπάρχει επιστροφή χρημάτων· μετά την έναρξη ισχύει το no-show),
    //  • κάρτα → έως 2 ώρες πριν.
    if (isCustomer && !admin && !isOwner) {
      // Προκαταβολή βιολογικού: ακύρωση έως την ώρα του ραντεβού (επιστροφή μόνο ≥ 24 ώρες πριν).
      const payAtVenue = String(booking.stripe_payment_status) === 'pay_at_venue' || String(booking.stripe_payment_status) === 'deposit' || !booking.stripe_payment_intent_id
      const limitH = payAtVenue ? 0 : 2
      const slotMs = athensEpoch(String(booking.slot_date), String(booking.slot_start_time || '00:00'))
      if (slotMs - Date.now() < limitH * 60 * 60 * 1000) {
        return NextResponse.json({ error: payAtVenue
          ? 'Η ώρα του ραντεβού έχει περάσει — δεν γίνεται πλέον ακύρωση.'
          : 'Δεν γίνεται ακύρωση λιγότερο από 2 ώρες πριν το ραντεβού.' }, { status: 409 })
      }
    }

    // Πληρωμή με κάρτα μέσω Stripe; ROBUST: αρκεί να ΥΠΑΡΧΕΙ payment_intent και
    // να ΜΗΝ είναι μετρητά/εξωτερική/ήδη-επιστραμμένη. (Το προηγούμενο `=== 'paid'`
    // ήταν πολύ αυστηρό — αν το status δεν ήταν ακριβώς «paid», μια card κράτηση
    // θεωρούνταν μετρητά και ΔΕΝ γινόταν refund.)
    const ps = booking.stripe_payment_status
    const nonCard = ['pay_at_venue', 'external', 'refunded', 'partially_refunded']
    const isCardPaid = !!booking.stripe_payment_intent_id && !nonCard.includes(String(ps))

    // Ποσό επιστροφής: μόνο admin ορίζει custom/partial. Πελάτης/ιδιοκτήτης = πλήρης.
    // Προκαταβολή (lib/deposit): πληρώθηκε ΜΟΝΟ το deposit. Πελάτης: επιστροφή αν ακυρώνει ≥ 24 ώρες πριν,
    // αλλιώς κρατιέται. Admin: πλήρης επιστροφή του deposit (ή custom ποσό).
    const isDeposit = String(ps) === 'deposit'
    const depositPaid = Number((booking as { deposit_amount?: number | null }).deposit_amount) || 0
    const hoursLeft = (athensEpoch(String(booking.slot_date), String(booking.slot_start_time || '00:00')) - Date.now()) / 3600_000
    const totalAmount = isDeposit ? depositPaid : Number(booking.total_amount)
    let finalRefundAmount = isCardPaid ? totalAmount : 0
    if (isDeposit && !admin && hoursLeft < DEPOSIT_REFUND_HOURS) finalRefundAmount = 0
    const depositKept = isDeposit && finalRefundAmount === 0 ? depositPaid : 0
    if (admin && isCardPaid && refundAmount != null) {
      finalRefundAmount = Number(refundAmount)
    }
    if (!(finalRefundAmount >= 0) || finalRefundAmount > totalAmount) {
      return NextResponse.json({ error: 'Μη έγκυρο ποσό επιστροφής' }, { status: 400 })
    }

    // ΑΤΟΜΙΚΗ δέσμευση: μεταβαίνει σε cancelled ΜΟΝΟ αν είναι ακόμα ενεργή.
    // Αν δύο αιτήματα τρέξουν ταυτόχρονα, μόνο το ένα «παίρνει» τη γραμμή →
    // αδύνατο διπλό refund. Γίνεται ΠΡΙΝ το Stripe.
    const { data: claimed } = await supabase
      .from('bookings')
      .update({
        status: 'cancelled',
        cancellation_reason: reason || (admin ? 'admin_refund' : isOwner ? 'owner_cancelled' : 'customer_cancelled'),
        cancellation_details: details || (isPartial ? `Μερική επιστροφή €${finalRefundAmount}` : depositKept > 0 ? `Προκαταβολή €${depositKept} κρατήθηκε (<24 ώρες)` : isCardPaid ? 'Πλήρης επιστροφή' : 'Ακύρωση (χωρίς χρέωση)'),
        cancelled_at: new Date().toISOString(),
      })
      .eq('id', bookingId)
      .in('status', ['confirmed', 'pending'])
      .select('id')
    if (!claimed || claimed.length === 0) {
      return NextResponse.json({ error: 'Booking already cancelled' }, { status: 409 })
    }

    // Πλύσιμο από πακέτο → το πλύσιμο επιστρέφει στο πακέτο (καμία επιστροφή χρημάτων).
    try { await restorePackWash(supabase, bookingId) } catch { /* best-effort */ }

    // ΠΟΙΟΣ ακύρωσε — από τον server (όχι από το reason που στέλνει ο client):
    // πελάτης → 'customer' · ιδιοκτήτης πλυντηρίου → 'partner' · admin (π.χ. support mode) → 'admin'.
    // Ξεχωριστό update, best-effort: αν δεν έχει τρέξει ακόμα το supabase/bookings_cancelled_by.sql
    // (στήλη cancelled_by), η ακύρωση ΔΕΝ χαλάει.
    try {
      const by = isCustomer ? 'customer' : isOwner ? 'partner' : 'admin'
      await supabase.from('bookings').update({ cancelled_by: by }).eq('id', bookingId)
    } catch { /* best-effort */ }

    // Stripe refund (μόνο για κάρτα). Αν αποτύχει, ΕΠΑΝΑΦΕΡΟΥΜΕ την κράτηση.
    if (isCardPaid && finalRefundAmount > 0) {
      try {
        const payId = booking.stripe_payment_intent_id as string
        if (isVivaRef(payId)) {
          // Viva: επιστροφή στη συναλλαγή της παραγγελίας (viva_orders.transaction_id).
          const order = await getVivaOrder(orderCodeOf(payId))
          if (!order?.transaction_id) throw new Error('Viva: δεν βρέθηκε συναλλαγή για ' + payId)
          await vivaRefund(order.transaction_id, Math.round(finalRefundAmount * 100))
          console.log(`Viva refund: €${finalRefundAmount} for ${booking.booking_ref}`)
        } else {
          await stripe.refunds.create({
            payment_intent: payId,
            amount: Math.round(finalRefundAmount * 100), // σε λεπτά
            reason: 'requested_by_customer',
          })
          console.log(`Stripe refund: €${finalRefundAmount} for ${booking.booking_ref}`)
        }
      } catch (stripeErr: unknown) {
        const isAlreadyRefundedStripe =
          stripeErr instanceof Stripe.errors.StripeError &&
          stripeErr.code === 'charge_already_refunded'
        if (!isAlreadyRefundedStripe) {
          // Rollback: η κράτηση παραμένει ενεργή, ο πελάτης ΔΕΝ έχασε τα λεφτά του.
          await supabase.from('bookings')
            .update({ status: booking.status, cancellation_reason: null, cancellation_details: null, cancelled_at: null })
            .eq('id', bookingId)
          const msg = stripeErr instanceof Error ? stripeErr.message : 'unknown'
          console.error('Stripe refund error:', msg)
          await alertCritical(
            'Αποτυχία refund',
            `booking: ${booking.booking_ref}\nΠοσό: €${finalRefundAmount}\nΣφάλμα: ${msg}`
          )
          return NextResponse.json({ error: 'Refund failed: ' + msg }, { status: 500 })
        }
      }
    }

    // Καταγραφή ποσού/κατάστασης πληρωμής (μετρητά: μένει όπως ήταν, refund 0).
    // Προκαταβολή που κρατήθηκε: το status μένει 'deposit' (refund 0) → φαίνεται στην εκκαθάριση.
    if (isCardPaid && !(isDeposit && finalRefundAmount === 0)) {
      await supabase
        .from('bookings')
        .update({
          refund_amount: finalRefundAmount,
          stripe_payment_status: finalRefundAmount >= totalAmount ? 'refunded' : 'partially_refunded',
        })
        .eq('id', bookingId)
    }

    // Το κουπόνι Washio επιστρέφει στον πελάτη (δεν «καίγεται» σε ακύρωση).
    // Washio Club (σταγόνες): ΔΕΝ πάει στο wallet — το δώρο ξαναγίνεται διαθέσιμο αυτόματα (η κράτηση-δώρο ακυρώθηκε).
    const usedCoupon = Number((booking as { coupon_amount?: number }).coupon_amount) || 0
    let loyaltyDisc = 0
    try {
      const { data: lr } = await supabase.from('bookings').select('loyalty_discount').eq('id', booking.id).maybeSingle()
      loyaltyDisc = Number((lr as { loyalty_discount?: number } | null)?.loyalty_discount) || 0
    } catch { /* στήλη: supabase/loyalty.sql */ }
    if (usedCoupon > 0 && booking.user_id && loyaltyDisc === 0) {
      await refundCredit(supabase, booking.user_id, usedCoupon)
      // Μην «καεί» αμέσως: αν η λήξη του κουπονιού είναι σε <7 μέρες, δώσε 14 μέρες από σήμερα.
      try {
        const { data: au } = await supabase.auth.admin.getUserById(booking.user_id)
        const meta = (au?.user?.app_metadata || {}) as { coupon_expires_at?: string }
        const exp = meta.coupon_expires_at ? new Date(meta.coupon_expires_at).getTime() : 0
        if (exp && exp < Date.now() + 7 * 24 * 3600 * 1000) {
          await supabase.auth.admin.updateUserById(booking.user_id, { app_metadata: {
            coupon_expires_at: new Date(Date.now() + 14 * 24 * 3600 * 1000).toISOString(),
            coupon_expired_at: null, coupon_reminder_at: null,
          } })
        }
      } catch { /* best-effort */ }
    }
    // Αν ήταν η κράτηση που επιβράβευσε referrer → αφαίρεσε το +3€ (θα δοθεί στην επόμενη).
    await revokeReferrerReward(supabase, booking.id)

    // Push στον πρατηριούχο: ακύρωση → το slot άνοιξε.
    // Ίδιος κανόνας με τις νέες κρατήσεις: μόνο σημερινές, εντός ωραρίου.
    try {
      if (!isReviewerEmail(user.email) && await shouldNotifyOwnerNow(supabase, booking.location_id, booking.slot_date)) {
        const ownerId = await getLocationOwnerId(booking.location_id)
        const cd = new Date(booking.slot_date)
        await sendPush(ownerId, {
          title: 'Ακύρωση κράτησης ❌',
          body: `${booking.booking_ref} • ${cd.getDate()} ${MONTHS_SHORT[cd.getMonth()]} ${booking.slot_start_time?.slice(0, 5) || ''} — το slot άνοιξε.`,
          url: `/dashboard?booking=${booking.id}`,
        })
      }
    } catch { /* best-effort */ }

    // «Άνοιξε ώρα κοντά σου» — ειδοποίησε no_availability waitlist εντός 12km
    // (best-effort, μία φορά ανά άτομο· first-come-first-served για το slot).
    try {
      const { data: loc } = await supabase.from('locations').select('lat, lng').eq('id', booking.location_id).single()
      if (loc?.lat != null && loc?.lng != null) {
        const toRad = (d: number) => (d * Math.PI) / 180
        const km = (aLat: number, aLng: number, bLat: number, bLng: number) => {
          const dLat = toRad(bLat - aLat), dLng = toRad(bLng - aLng)
          const s = Math.sin(dLat / 2) ** 2 + Math.cos(toRad(aLat)) * Math.cos(toRad(bLat)) * Math.sin(dLng / 2) ** 2
          return 6371 * 2 * Math.atan2(Math.sqrt(s), Math.sqrt(1 - s))
        }
        const { data: waiters } = await supabase
          .from('waitlist').select('id, email, lat, lng')
          .eq('source', 'no_availability').eq('notified', false)
        for (const w of waiters || []) {
          if (w.lat == null || w.lng == null || km(loc.lat as number, loc.lng as number, w.lat as number, w.lng as number) > 12) continue
          if (w.email) {
            await resend.emails.send({
              from: 'Washio <noreply@washio.gr>',
              to: w.email,
              subject: 'Άνοιξε ώρα κοντά σου!',
              html: `<div style="font-family:-apple-system,sans-serif;max-width:480px;margin:0 auto;"><div style="background:#10182A;padding:32px;text-align:center;border-radius:16px 16px 0 0;"><h1 style="color:#fff;font-size:22px;font-weight:600;margin:0;">washio</h1></div><div style="padding:32px;border:1px solid #F0F0F0;border-top:none;border-radius:0 0 16px 16px;"><h2 style="font-size:20px;font-weight:700;color:#10182A;margin:0 0 14px;">Άνοιξε ώρα κοντά σου.</h2><p style="color:#444;font-size:14px;line-height:1.6;margin:0 0 24px;">Ελευθερώθηκε ώρα σε πλυντήριο κοντά σου. Κλείσ' την τώρα πριν την πάρει άλλος.</p><a href="https://washio.gr/map" style="display:block;background:#10182A;color:#fff;text-align:center;padding:15px;border-radius:12px;text-decoration:none;font-size:15px;font-weight:600;margin-bottom:24px;">Κλείσε πλύσιμο</a><p style="color:#999;font-size:12px;margin:0;">— Η ομάδα του Washio</p></div></div>`,
            })
          }
          await supabase.from('waitlist').update({ notified: true }).eq('id', w.id)
        }
      }
    } catch { /* best-effort */ }

    // Get user email
    let userEmail: string | null = null
    if (booking.user_id) {
      const { data: profileData } = await supabase
        .from('profiles')
        .select('email')
        .eq('id', booking.user_id)
        .single()
      userEmail = profileData?.email || null

      if (!userEmail) {
        const { data: userData } = await supabase.auth.admin.getUserById(booking.user_id)
        userEmail = userData?.user?.email || null
      }
    }

    // Send email
    if (userEmail) {
      const date = new Date(booking.slot_date)
      const formattedDate = `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`

      try {
        await resend.emails.send({
          from: 'Washio <noreply@washio.gr>',
          to: userEmail,
          subject: `Ακύρωση κράτησης — ${booking.booking_ref}`,
          html: cancellationEmailHtml({
            bookingRef: booking.booking_ref,
            locationName: (booking.locations as { name?: string } | null)?.name || 'Washio',
            service: (booking.services as { name?: string } | null)?.name || 'Υπηρεσία',
            date: formattedDate,
            time: booking.slot_start_time?.slice(0, 5) || '',
            refundAmount: finalRefundAmount.toFixed(2),
            isPartial: !!isPartial,
            isCash: !isCardPaid,
            depositKept,
          }),
        })
      } catch (emailErr: unknown) {
        console.error('Email send error:', emailErr instanceof Error ? emailErr.message : 'unknown')
      }
    }

    return NextResponse.json({ success: true, refunded: finalRefundAmount })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Σφάλμα'
    console.error('Cancel booking error:', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}