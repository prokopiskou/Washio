import { isDepositService, isBioService } from '@/lib/deposit'
import { hadNoShow, NO_SHOW_CARD_MSG } from '@/lib/no-show-guard'
import { giftFor } from '@/lib/service-gift'
import { flattenRange } from '@/lib/range-price'
import { isReviewerEmail } from '@/lib/internal'
import { activePromotionFor, activeAddonPromotions, applyPromo } from '@/lib/promotions'
import { ipFrom, isThrottled } from '@/lib/throttle'
import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { Resend } from 'resend'
import { alertCritical } from '@/lib/alert'
import { sendPush, getLocationOwnerId } from '@/lib/push'
import { checkSlotAvailability, shouldNotifyOwnerNow } from '@/lib/availability-server'
import { insertBookingAtomic } from '@/lib/book-atomic'
import { sendOwnerBookingEmail } from '@/lib/owner-notify'
import { notifyAdminNewBooking } from '@/lib/admin-notify'
import { sendPurchaseCapi } from '@/lib/meta-capi'
import { adConsentFrom } from '@/lib/consent-server'
import { APP_ONLY_COUPON } from '@/lib/app-coupon'
import { checkinCode } from '@/lib/checkin'
import { computeRedeemable, isCreditEligible, redeemCredit } from '@/lib/referral'
import { couponBlockReason } from '@/lib/coupon-guard'
import { couponAllowedAt } from '@/lib/coupon-locations'
import { loyaltyDiscountFor } from '@/lib/loyalty'
import { platformFeeFor, addonsTotalOf } from '@/lib/commission'
import { checkinEmailBlock } from '@/lib/checkin'
import { sizeOfModel } from '@/lib/car-models'
import { guardIdentity, guardCashBooking } from '@/lib/booking-guard'
import { phoneCodeRequirement } from '@/lib/phone-verify'

// Κράτηση με ΜΕΤΡΗΤΑ στο κατάστημα — δεν περνάει από Stripe.
// Το ραντεβού δημιουργείται κατευθείαν (pay_at_venue). Το platform_fee
// καταγράφεται για ξεχωριστή είσπραξη/τιμολόγηση από το πλυντήριο.

const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)
const resend = new Resend(process.env.RESEND_API_KEY)

const BASE_URL = 'https://washio.gr'
const MONTHS_SHORT = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαϊ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']

function cashEmailHtml(data: {
  bookingRef: string; locationName: string; service: string
  date: string; time: string; plate: string; total: string; extraInstructions?: string
  isRange?: boolean; rangeText?: string; coupon?: number; fullPrice?: string
}) {
  // Υπηρεσία εύρους (βιολογικός): ο πελάτης βλέπει εύρος, όχι σταθερό ποσό —
  // η τελική τιμή λέγεται επιτόπου μετά την εκτίμηση.
  const payableRow = data.isRange
    ? `<tr><td style="color: #10182A; font-weight: 600; padding: 8px 0 0;">Εκτιμώμενο εύρος</td><td style="color: #10182A; font-weight: 700; text-align: right; padding: 8px 0 0; font-size: 15px;">€${data.rangeText}</td></tr>`
    : `${data.coupon && data.coupon > 0 ? `<tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Τιμή</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">€${data.fullPrice}</td></tr>
       <tr><td style="color: #16A34A; font-weight: 600; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Κουπόνι Washio</td><td style="color: #16A34A; font-weight: 600; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">−€${data.coupon.toFixed(2)}</td></tr>` : ''}
       <tr><td style="color: #10182A; font-weight: 600; padding: 8px 0 0;">Πληρώνεις στο πλυντήριο</td><td style="color: #10182A; font-weight: 700; text-align: right; padding: 8px 0 0; font-size: 15px;">€${data.total}</td></tr>`
  const instructionsBlock = data.extraInstructions
    ? `<div style="background: #F0F7FF; border-radius: 10px; padding: 14px 16px; margin-bottom: 24px;">
          <p style="color: #1A6FD4; font-size: 11px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.5px; margin: 0 0 6px;">Χρήσιμες οδηγίες</p>
          <p style="color: #333; font-size: 13px; margin: 0; line-height: 1.6; white-space: pre-line;">${data.extraInstructions}</p>
        </div>`
    : ''
  return `
    <div style="font-family: -apple-system, sans-serif; max-width: 480px; margin: 0 auto; background: #fff;">
      <div style="background: #10182A; padding: 32px; text-align: center; border-radius: 16px 16px 0 0;">
        <h1 style="color: white; font-size: 22px; font-weight: 600; margin: 0; letter-spacing: -0.5px;">washio</h1>
        <p style="color: #666; font-size: 12px; margin: 6px 0 0;">Πλύσιμο αυτοκινήτου με ένα tap</p>
      </div>
      <div style="padding: 32px; border: 1px solid #F0F0F0; border-top: none; border-radius: 0 0 16px 16px;">
        <div style="text-align: center; margin-bottom: 28px;">
          <h2 style="font-size: 18px; font-weight: 600; color: #10182A; margin: 0 0 6px;">Η κράτησή σου επιβεβαιώθηκε!</h2>
          <p style="color: #999; font-size: 13px; margin: 0;">Πληρωμή με μετρητά στο κατάστημα.</p>
        </div>
        <div style="background: #F7F7F7; border-radius: 12px; padding: 20px; margin-bottom: 20px;">
          <table style="width: 100%; font-size: 13px; border-collapse: collapse;">
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Κωδικός κράτησης</td><td style="color: #10182A; font-weight: 600; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF; font-family: monospace;">${data.bookingRef}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Σταθμός</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.locationName}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Υπηρεσία</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.service}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Ημερομηνία</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.date}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Ώρα</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.time}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Πινακίδα</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.plate || '—'}</td></tr>
            ${payableRow}
          </table>
        </div>
        ${checkinEmailBlock(data.bookingRef)}
        <div style="background: #FFF7ED; border-radius: 10px; padding: 14px 16px; margin-bottom: 24px;">
          <p style="color: #B45309; font-size: 12px; margin: 0; line-height: 1.6;">
            💵 Η πληρωμή γίνεται <strong>στο πλυντήριο</strong>.${data.coupon && data.coupon > 0 ? ` Η έκπτωση του κουπονιού έχει ήδη υπολογιστεί — πες απλώς τον κωδικό σου.` : ''}${data.isRange ? '<br/>Η τελική τιμή ορίζεται μετά την εκτίμηση στο κατάστημα.' : ''}<br/>
            Κράτα τον κωδικό <strong>${data.bookingRef}</strong> για οποιαδήποτε αλλαγή.
          </p>
        </div>
        ${instructionsBlock}
        <a href="${BASE_URL}" style="display: block; background: #10182A; color: white; text-align: center; padding: 14px; border-radius: 12px; text-decoration: none; font-size: 14px; font-weight: 500;">Δες τις κρατήσεις σου →</a>
      </div>
    </div>
  `
}

export async function POST(req: NextRequest) {
  try {
    const {
      serviceId, locationId, slotId, slotDate,
      slotStartTime, carPlate: rawPlate, vehicleType: rawVehicleType, addonIds, carModel: rawModel, isTaxi: rawTaxi, fromApp: rawFromApp,
    } = await req.json()
    // −3€ μόνο από την εφαρμογή (lib/app-coupon). Το Washio Club ισχύει παντού.
    const couponChannel = !APP_ONLY_COUPON || rawFromApp === true
    // Μάρκα/μοντέλο → κατηγορία τιμής (ΙΧ/SUV) αποφασίζεται ΕΔΩ (lib/car-models) — όχι από τον client.
    const carModel = String(rawModel || '').replace(/[<>]/g, '').trim().slice(0, 60)
    const isTaxi = rawTaxi === true
    // Όχημα για το πλυντήριο: «Nissan Qashqai · ΚΒΖ-1234 · 🚕 ΤΑΞΙ»
    const vehicleLine = [carModel, String(rawPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12), isTaxi ? '🚕 ΤΑΞΙ' : ''].filter(Boolean).join(' · ')
    const modelSize = sizeOfModel(carModel)
    const vehicleType = modelSize || rawVehicleType
    // Πινακίδα: μόνο γράμματα/αριθμοί/κενό/παύλα, έως 12 χαρακτήρες (μπαίνει σε email/push).
    const carPlate = String(rawPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12)

    // 1) Auth — η ταυτότητα ΔΕΝ έρχεται από τον client.
    const supabase = await createServerClient()
    const { data: { user } } = await supabase.auth.getUser()
    if (!user) {
      return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
    }
    if (await isThrottled('cash:u:' + user.id, 10, 60 * 60 * 1000) || await isThrottled('cash:ip:' + ipFrom(req), 30, 60 * 60 * 1000)) {
      return NextResponse.json({ error: 'Πολλές κρατήσεις σε λίγο χρόνο. Δοκίμασε αργότερα.' }, { status: 429 })
    }
    // Λίστα αποκλεισμού + ύποπτα email (lib/booking-guard).
    const idGuard = await guardIdentity(admin, user, { deviceId: (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null, ip: ipFrom(req) || null })
    if (!idGuard.ok) return NextResponse.json({ error: idGuard.error }, { status: idGuard.status })

    if (!serviceId || !locationId || !slotDate || !slotStartTime) {
      return NextResponse.json({ error: 'Λείπουν στοιχεία κράτησης' }, { status: 400 })
    }

    // 2) Τιμή server-side από τη DB — ποτέ από τον client.
    // Η υπηρεσία πρέπει να ανήκει ΣΕ ΑΥΤΟ το πλυντήριο και να είναι ενεργή —
    // αλλιώς κλείνεις στο Α με την (φτηνότερη) τιμή του Β ή με απενεργοποιημένη.
    const { data: service, error: serviceErr } = await admin
      .from('services')
      .select('id, name, price, price_moto, price_suv, is_range, price_min, price_max, price_min_suv, price_max_suv, duration_minutes')
      .eq('id', serviceId)
      .eq('location_id', locationId)
      .eq('is_active', true)
      .maybeSingle()

    if (serviceErr || !service) {
      return NextResponse.json({ error: 'Άκυρη υπηρεσία' }, { status: 400 })
    }

    // Τιμή ανά τύπο οχήματος — ΠΑΝΤΑ server-side από τη DB.
    const isMoto = vehicleType === 'Μοτοσικλέτα'
    const isSuv = vehicleType === 'SUV'
    // Εύρος χωρίς διακύμανση (π.χ. 120–120) = κανονική υπηρεσία σταθερής τιμής.
    const svc = flattenRange(service as {
      name: string; price: number; price_moto: number | null; price_suv: number | null
      is_range?: boolean; price_min?: number | null; price_max?: number | null
      price_min_suv?: number | null; price_max_suv?: number | null
    })

    // Υπηρεσία ΕΥΡΟΥΣ (βιολογικός): μετρητά μόνο, εκτίμηση επιτόπου. Το total_amount
    // = μεσοσταθμικό εύρους → η προμήθεια (payout: rate × total_amount) βγαίνει σταθερή.
    // Καμία πρόσθετη υπηρεσία εδώ — η τελική τιμή ορίζεται στο κατάστημα.
    // Προώθηση πλυντηρίου για την ημέρα του ραντεβού — server-side. Σε υπηρεσία εύρους ισχύει ΜΟΝΟ
    // σταθερή τιμή («fixed», π.χ. βιολογικός μόνο 120€) → τότε η κράτηση γίνεται κανονική, με αυτή την τιμή.
    const baseForPromo = isMoto && svc.price_moto != null ? Number(svc.price_moto) : isSuv && svc.price_suv != null ? Number(svc.price_suv) : Number(svc.price) || 0
    const promoRow = await activePromotionFor(admin, serviceId, slotDate, baseForPromo)
    const promo = svc.is_range === true ? (promoRow?.discount_type === 'fixed' ? promoRow : null) : promoRow
    const isRange = svc.is_range === true && !promo
    // Βιολογικός: μόνο με προκαταβολή κάρτας (lib/deposit) — όχι «πλήρωσε εκεί».
    if (isDepositService(service as { name?: string; duration_minutes?: number })) {
      return NextResponse.json({ error: 'Για τον βιολογικό, κλείδωσε την ώρα με προκαταβολή κάρτας.', depositRequired: true }, { status: 409 })
    }
    // Δεν ήρθε σε προηγούμενο ραντεβού → μόνο κάρτα (lib/no-show-guard). Εξαίρεση: υπηρεσίες εύρους
    // (τιμή στο πλυντήριο, δεν πληρώνονται online) — εκεί θα μπει προκαταβολή.
    if (!isRange && await hadNoShow(admin, user)) return NextResponse.json({ error: NO_SHOW_CARD_MSG, cardOnly: true }, { status: 409 })
    // Κουπόνι / loyalty: ποτέ σε βιολογικό (ούτε με προσφορά) — ίδιος κανόνας με την εφαρμογή.
    // Κουπόνι/Club: ποτέ σε υπηρεσία εύρους · στον βιολογικό ΜΟΝΟ με κάρτα (2/1/2027) → εδώ (μετρητά) όχι.
    const noCredit = svc.is_range === true || isBioService(svc as { name?: string; duration_minutes?: number })
    let amount: number
    let servicePrice: number | null = null
    const addonLines: { name: string; price: number }[] = []
    let rangeText: string | undefined
    if (isRange) {
      const rmin = Number(isSuv ? svc.price_min_suv : svc.price_min) || 0
      const rmax = Number(isSuv ? svc.price_max_suv : svc.price_max) || 0
      if (!(rmin > 0 && rmax > 0 && rmax >= rmin)) {
        return NextResponse.json({ error: 'Μη έγκυρο εύρος τιμής' }, { status: 400 })
      }
      amount = (rmin + rmax) / 2
      rangeText = `${rmin.toFixed(0)}–${rmax.toFixed(0)}`
    } else {
      amount = isMoto && svc.price_moto != null ? Number(svc.price_moto)
        : isSuv && svc.price_suv != null ? Number(svc.price_suv)
        : Number(svc.price)
      if (promo) amount = applyPromo(amount, promo)
      servicePrice = amount

      const requestedAddonIds: string[] = Array.isArray(addonIds) ? addonIds : []
      if (requestedAddonIds.length > 0) {
        const { data: locAddons } = await admin
          .from('location_addons')
          .select('addon_id, price_override, addons(name, price)')
          .eq('location_id', locationId)
          .in('addon_id', requestedAddonIds)

        const addonPromos = await activeAddonPromotions(admin, locationId, slotDate)
        for (const a of locAddons || []) {
          const priceOverride = (a as { price_override: number | null }).price_override
          const ad = (a as { addons?: { price?: number; name?: string } }).addons
          const ap = addonPromos.get((a as { addon_id: string }).addon_id)
          const base = Number(priceOverride ?? ad?.price ?? 0)
          const pr = ap ? applyPromo(base, ap) : base
          amount += pr
          addonLines.push({ name: String(ad?.name || 'Πρόσθετο'), price: pr })
        }
      }
    }
    // Δώρο υπηρεσίας (lib/service-gift) → γραμμή €0 στην κράτηση, να το βλέπει το πλυντήριο.
    { const g = giftFor(serviceId); if (g) for (const l of g.lines) addonLines.push({ name: l, price: 0 }) }

    if (!(amount > 0)) {
      return NextResponse.json({ error: 'Μη έγκυρο ποσό' }, { status: 400 })
    }

    // 2b) Όριο κατάχρησης: οι cash κρατήσεις είναι δωρεάν να γίνουν → χωρίς
    //     όριο κάποιος γεμίζει όλα τα slots. Max 3 ενεργές μελλοντικές ανά χρήστη.
    {
      const { count } = await admin
        .from('bookings')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', user.id)
        .eq('stripe_payment_status', 'pay_at_venue')
        .in('status', ['confirmed', 'pending'])
        .gte('slot_date', new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Athens' }))
      if ((count || 0) >= 3) {
        return NextResponse.json(
          { error: 'Έχεις ήδη 3 ενεργές κρατήσεις με μετρητά. Ολοκλήρωσέ τες ή πλήρωσε με κάρτα.' },
          { status: 429 }
        )
      }
    }

    // 3) Re-check διαθεσιμότητας — κοινοί κανόνες (ωράριο, εξαιρέσεις,
    //    capacity μανικών, διάρκεια υπηρεσίας, lead time).
    const availability = await checkSlotAvailability(admin, {
      locationId, serviceId, slotDate, slotStartTime,
    })
    if (!availability.ok) {
      return NextResponse.json({ error: availability.error }, { status: 409 })
    }

    // 4) Δημιουργία κράτησης — ΜΕΤΡΗΤΑ (χωρίς Stripe).
    const bookingRef = 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()

    // 4a) Κουπόνι Washio ΚΑΙ στα μετρητά («Κλείσε τώρα, πλήρωσε εκεί»): ίδιοι κανόνες με την
    //     κάρτα (≥12€, έως 3€, όχι υπηρεσία εύρους). Ο πελάτης πληρώνει amount − coupon στο
    //     πλυντήριο — ΤΕΛΟΣ. Η έκπτωση ΔΕΝ επιστρέφεται στο πλυντήριο· η προμήθεια υπολογίζεται
    //     στο ποσό που όντως εισπράττει (payable).
    let couponAmount = 0
    // Συσκευή (cookie ws_dev) — για το «ένα −3€ ανά συσκευή/κινητό/πινακίδα» (lib/coupon-guard).
    const deviceId = (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null
    // Washio Club: 5ο, 10ο… πλύσιμο στο ίδιο πλυντήριο → −3€ (ΔΕΝ ξοδεύει το υπόλοιπο κουπονιών).
    const loyalty = noCredit ? 0 : await loyaltyDiscountFor(admin, { userId: user.id, locationId, amount })
    if (loyalty > 0) couponAmount = loyalty
    // Κουπόνι −3€ ΚΑΙ στα μετρητά (20/11: το «μόνο κάρτα» έριξε τις ολοκληρωμένες κρατήσεις ~25% → επαναφορά).
    const CASH_COUPON = true
    if (CASH_COUPON && couponChannel && loyalty <= 0 && !noCredit && couponAllowedAt(locationId) && isCreditEligible(amount) && !(await couponBlockReason(admin, { userId: user.id, deviceId, plate: carPlate, requirePhone: true }))) {
      const { data: prof } = await admin.from('profiles').select('referral_credit').eq('id', user.id).maybeSingle()
      couponAmount = computeRedeemable(Number(prof?.referral_credit) || 0, amount)
    }
    const payable = +(amount - couponAmount).toFixed(2)
    // Νέος λογαριασμός χωρίς πλύσιμο: έως 1 ανοιχτό ραντεβού με μετρητά (+ alert για ακριβά).
    const cashGuard = await guardCashBooking(admin, user, { amount, slot: `${slotDate} ${slotStartTime}` })
    if (!cashGuard.ok) return NextResponse.json({ error: cashGuard.error }, { status: cashGuard.status })
    // Πρώτη κράτηση με μετρητά: επιβεβαίωση κινητού με κωδικό SMS (παράθυρο στο checkout → ξαναστέλνει).
    const need = await phoneCodeRequirement(admin, user)
    if (need?.reason === 'foreign') return NextResponse.json({ error: 'Για την πρώτη σου κράτηση με ξένο κινητό, πλήρωσε με κάρτα.' }, { status: 409 })
    if (need) return NextResponse.json({ needPhoneCode: true, masked: need.masked }, { status: 428 })

    // Προμήθεια: ποσοστό του πλυντηρίου (όπως η κάρτα). Με τη συμφωνία κουπονιού (lib/commission)
    // μηδέν ΜΟΝΟ στο πλύσιμο — τα extras έχουν κανονική προμήθεια.
    const { data: locRate } = await admin.from('locations').select('commission_rate').eq('id', locationId).maybeSingle()
    const cashFee = platformFeeFor({
      // Η συμφωνία «χωρίς προμήθεια με κουπόνι» αφορά το κουπόνι καλωσορίσματος — όχι το Club.
      locationId, appliedCredit: loyalty > 0 ? 0 : couponAmount, payable,
      addonsTotal: addonsTotalOf(addonLines), ratePct: Number(locRate?.commission_rate ?? 10),
    })

    // ΑΤΟΜΙΚΟ insert: κλειδαριά ανά (πλυντήριο, μέρα) + έλεγχος πληρότητας
    // μέσα στη βάση — δύο ταυτόχρονες κρατήσεις δεν χωράνε πια στο ίδιο slot.
    const inserted = await insertBookingAtomic(admin, {
      booking_ref: bookingRef,
      user_id: user.id,
      location_id: locationId,
      service_id: serviceId,
      slot_id: slotId || null,
      slot_date: slotDate,
      slot_start_time: slotStartTime,
      duration_minutes: availability.durationMinutes,
      source: 'platform',
      car_plate: carPlate || null,
      total_amount: amount,
      service_price: servicePrice,
      addons: addonLines,
      coupon_amount: couponAmount,
      platform_fee: cashFee,
      stripe_payment_intent_id: null,
      stripe_payment_status: 'pay_at_venue',
      paid_at: null,
      status: 'confirmed',
    })

    if (!inserted.ok) {
      if (inserted.code === 'SLOT_FULL') {
        return NextResponse.json({ error: inserted.message }, { status: 409 })
      }
      console.error('Cash booking insert error:', inserted.message)
      await alertCritical(
        'Cash booking ΑΠΕΤΥΧΕ',
        `user: ${user.id}\nΠοσό: €${amount}\nΣφάλμα: ${inserted.message}`
      )
      return NextResponse.json({ error: inserted.message }, { status: 500 })
    }

    // Μοντέλο οχήματος / ταξί (για το πλυντήριο) — στήλες: supabase/vehicle_models.sql
    // Χωριστά: αν λείπει η στήλη is_taxi, το μοντέλο αποθηκεύεται κανονικά.
    if (carModel) { try { await admin.from('bookings').update({ car_model: carModel }).eq('id', inserted.id) } catch { /* ignore */ } }
    if (isTaxi) { try { await admin.from('bookings').update({ is_taxi: true }).eq('id', inserted.id) } catch { /* ignore */ } }

    // Referral: το +3€ του referrer μπαίνει όταν ολοκληρωθεί το πλύσιμο (cron processReferralRewards), όχι εδώ.
    // Εξαργύρωση κουπονιού (μετά την επιτυχή δημιουργία).
    if (couponAmount > 0 && loyalty === 0) await redeemCredit(admin, user.id, couponAmount, inserted.id)
    if (loyalty > 0) { try { await admin.from('bookings').update({ loyalty_discount: loyalty }).eq('id', inserted.id) } catch { /* στήλη: supabase/loyalty.sql */ } }

    // Συσκευή + IP στην κράτηση (για τον έλεγχο κουπονιού & το εβδομαδιαίο report). Best-effort:
    // αν δεν έχουν μπει ακόμα οι στήλες (supabase/coupon_guard.sql), απλώς αγνοείται.
    try { await admin.from('bookings').update({ device_id: deviceId, client_ip: ipFrom(req) || null }).eq('id', inserted.id) } catch { /* ignore */ }

    // Push στον πρατηριούχο: νέα κράτηση (μετρητά).
    // ΜΟΝΟ αν είναι για σήμερα ΚΑΙ το πλυντήριο είναι ανοιχτό τώρα.
    // (Μελλοντικές/εκτός ωραρίου → τις βλέπει στο πρόγραμμα, καμία push.)
    try {
      if (!isReviewerEmail(user.email) && await shouldNotifyOwnerNow(admin, locationId, slotDate)) {
        const ownerId = await getLocationOwnerId(locationId)
        const dPush = new Date(slotDate)
        await sendPush(ownerId, {
          title: '💵 Νέα κράτηση — ΜΕΤΡΗΤΑ',
          body: `${isRange ? `Εκτίμηση επιτόπου (€${rangeText})` : `Εισπράττεις €${payable.toFixed(2)} στο κατάστημα`} • ${service.name || 'Πλύσιμο'} • ${dPush.getDate()} ${MONTHS_SHORT[dPush.getMonth()]} ${(slotStartTime as string)?.slice(0, 5) || ''}${vehicleLine ? ' • ' + vehicleLine : ''}`,
          url: `/dashboard?booking=${inserted.id}`,
        })
      }
    } catch { /* best-effort */ }

    // Email στον πρατηριούχο για ΚΑΘΕ νέα κράτηση (και μελλοντικές). Best-effort,
    // μόνο εδώ (στιγμή δημιουργίας) — καμία μαζική/αναδρομική αποστολή.
    if (!isReviewerEmail(user.email)) await sendOwnerBookingEmail(admin, {
      locationId,
      bookingRef,
      serviceName: service.name,
      slotDate,
      slotStartTime: slotStartTime as string,
      carPlate: vehicleLine,
      // Στο πλυντήριο λέμε ΜΟΝΟ το τελικό ποσό που εισπράττει (τιμή − κουπόνι).
      total: payable,
      isCash: true,
      addons: addonLines,
      rangeText: isRange ? rangeText : undefined,
    })

    // Ειδοποίηση σε εσένα (admin): email + Telegram για κάθε νέα κράτηση.
    try {
      const { data: ln } = await admin.from('locations').select('name').eq('id', locationId).maybeSingle()
      const { data: pf } = await admin.from('profiles').select('phone').eq('id', user.id).maybeSingle()
      await notifyAdminNewBooking({
        bookingRef, locationName: ln?.name || '—', serviceName: service.name || 'Υπηρεσία',
        slotDate, slotTime: slotStartTime as string, total: amount, coupon: couponAmount,
        method: 'venue', customerEmail: user.email, customerPhone: pf?.phone || null,
        rangeText: isRange ? rangeText : undefined,
      })
    } catch { /* best-effort */ }

    // 5) Επιβεβαιωτικό email (best-effort).
    try {
      const { data: locationData } = await admin
        .from('locations').select('name, extra_instructions').eq('id', locationId).single()

      let userEmail = user.email || null
      if (!userEmail) {
        const { data: profileData } = await admin
          .from('profiles').select('email').eq('id', user.id).single()
        userEmail = profileData?.email || null
      }

      if (userEmail) {
        const d = new Date(slotDate)
        const formattedDate = `${d.getDate()} ${MONTHS_SHORT[d.getMonth()]}`
        await resend.emails.send({
          from: 'Washio <noreply@washio.gr>',
          to: userEmail,
          subject: `✓ Η κράτησή σου επιβεβαιώθηκε — ${bookingRef}`,
          html: cashEmailHtml({
            bookingRef,
            locationName: locationData?.name || 'Washio',
            service: service.name || 'Υπηρεσία',
            date: formattedDate,
            time: (slotStartTime as string)?.slice(0, 5) || '',
            plate: carPlate || '',
            total: payable.toFixed(2),
            fullPrice: amount.toFixed(2),
            coupon: couponAmount,
            isRange,
            rangeText,
            extraInstructions: (locationData as { extra_instructions?: string })?.extra_instructions || '',
          }),
        })
      }
    } catch (emailErr: unknown) {
      console.error('Cash email error:', emailErr instanceof Error ? emailErr.message : 'unknown')
    }

    // Meta CAPI Purchase και για ΜΕΤΡΗΤΑ — dedup με το browser Pixel (ίδιο
    // bookingRef ως event_id). Κλείνει το κενό κάλυψης CAPI (πριν έστελνε μόνο η
    // κάρτα από το webhook· οι cash κρατήσεις είχαν browser Purchase χωρίς server).
    if (adConsentFrom(req)) await sendPurchaseCapi({
      eventId: bookingRef,
      value: payable,
      email: user.email || null,
      externalId: user.id,
      fbp: req.cookies.get('_fbp')?.value || null,
      fbc: req.cookies.get('_fbc')?.value || null,
      clientIp: ipFrom(req) || null,
      clientUserAgent: (req.headers.get('user-agent') || '').slice(0, 350) || null,
    })

    // Ο κωδικός QR έρχεται μαζί → η σελίδα επιβεβαίωσης τον δείχνει αμέσως (χωρίς δεύτερο αίτημα).
    return NextResponse.json({ bookingRef, couponAmount, payable, checkin: checkinCode(bookingRef) })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Σφάλμα'
    await alertCritical('Αποτυχία create-cash', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
