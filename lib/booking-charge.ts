// ============================================================
// Τιμολόγηση κράτησης με κάρτα — ΚΟΙΝΗ για Stripe (api/payments/create-intent) και Viva
// (api/payments/viva/order). Όλα server-side: τιμή, προώθηση, πρόσθετα, κουπόνι/Club, τέλος.
// Επιστρέφει το «metadata» της πληρωμής: το ίδιο αντικείμενο που διαβάζει το fulfill (lib/fulfill-intent).
// ============================================================
import { flattenRange } from '@/lib/range-price'
import { isDepositService, depositFor } from '@/lib/deposit'
import { cardBonusFor } from '@/lib/card-bonus'
import { giftFor } from '@/lib/service-gift'
import { activePromotionFor, activeAddonPromotions, applyPromo } from '@/lib/promotions'
import type { NextRequest } from 'next/server'
import type { User } from '@supabase/supabase-js'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { checkSlotAvailability } from '@/lib/availability-server'
import { ipFrom } from '@/lib/throttle'
import { getCheckoutConfig } from '@/lib/checkout-config'
import { APP_ONLY_COUPON } from '@/lib/app-coupon'
import { computeRedeemable, isCreditEligible } from '@/lib/referral'
import { couponBlockReason } from '@/lib/coupon-guard'
import { couponAllowedAt } from '@/lib/coupon-locations'
import { loyaltyDiscountFor } from '@/lib/loyalty'
import { adConsentFrom } from '@/lib/consent-server'
import { sizeOfModel } from '@/lib/car-models'
import { guardIdentity } from '@/lib/booking-guard'

// Service-role client μόνο για server-side reads (τιμές, διαθεσιμότητα) — δεν αγγίζει input χρήστη.
const admin = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

export type ChargeMeta = Record<string, string>
export type PreparedCharge<T> = {
  ok: true
  user: User
  meta: ChargeMeta
  bookingRef: string
  amount: number          // βάση (τιμή + πρόσθετα, μετά την προώθηση)
  appliedCredit: number
  serviceFeeEur: number
  chargeAmount: number    // τι χρεώνεται στην κάρτα (€)
  serviceName: string
  extra: T
}
export type ChargeError = { ok: false; error: string; status: number }

export async function prepareBookingCharge<T = undefined>(
  req: NextRequest,
  body: Record<string, unknown>,
  parallel?: (user: User) => Promise<T>,
): Promise<PreparedCharge<T> | ChargeError> {
  const {
    serviceId, locationId, slotId, slotDate,
    slotStartTime, carPlate: rawPlate, vehicleType: rawVehicleType, addonIds, carModel: rawModel, isTaxi: rawTaxi, fromApp: rawFromApp,
  } = body as Record<string, any>
  // Προκαταβολή βιολογικού (lib/deposit): χρεώνεται ΜΟΝΟ το deposit, το υπόλοιπο στο πλυντήριο.
  const depositMode = (body as { deposit?: unknown }).deposit === true
  // −3€ μόνο από την εφαρμογή (lib/app-coupon). Το Washio Club ισχύει παντού.
  const couponChannel = !APP_ONLY_COUPON || rawFromApp === true
  // Μάρκα/μοντέλο → κατηγορία τιμής (ΙΧ/SUV) αποφασίζεται ΕΔΩ (lib/car-models) — όχι από τον client.
  const carModel = String(rawModel || '').replace(/[<>]/g, '').trim().slice(0, 60)
  const isTaxi = rawTaxi === true
  const modelSize = sizeOfModel(carModel)
  const vehicleType = modelSize || rawVehicleType
  // Πινακίδα: μόνο γράμματα/αριθμοί/κενό/παύλα, έως 12 χαρακτήρες (μπαίνει σε email/push).
  const carPlate = String(rawPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12)

  // 1) Authentication — η ταυτότητα ΔΕΝ έρχεται από τον client.
  const supabase = await createServerClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { ok: false, error: 'Απαιτείται σύνδεση', status: 401 }
  const idGuard = await guardIdentity(admin, user, { deviceId: (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null, ip: ipFrom(req) || null })
  if (!idGuard.ok) return { ok: false, error: idGuard.error, status: idGuard.status }
  if (!serviceId || !locationId || !slotDate || !slotStartTime) return { ok: false, error: 'Λείπουν στοιχεία κράτησης', status: 400 }

  // ΠΑΡΑΛΛΗΛΑ: τιμή, addons, διαθεσιμότητα (+ ό,τι χρειάζεται ο πάροχος, π.χ. Stripe customer).
  const requestedAddonIds: string[] = Array.isArray(addonIds) ? addonIds : []
  const [
    { data: serviceRaw, error: serviceErr },
    { data: locAddons },
    availability,
    extra,
  ] = await Promise.all([
    // Υπηρεσία ΤΟΥ πλυντηρίου και ενεργή — όχι id από άλλο πλυντήριο.
    admin.from('services')
      .select('id, name, price, price_moto, price_suv, is_range, price_min, price_max, price_min_suv, price_max_suv, duration_minutes')
      .eq('id', serviceId)
      .eq('location_id', locationId)
      .eq('is_active', true)
      .maybeSingle(),
    requestedAddonIds.length > 0
      ? admin.from('location_addons')
          .select('addon_id, price_override, addons(name, price)')
          .eq('location_id', locationId)
          .in('addon_id', requestedAddonIds)
      : Promise.resolve({ data: [] as any[] }),
    checkSlotAvailability(admin, { locationId, serviceId, slotDate, slotStartTime }),
    parallel ? parallel(user) : Promise.resolve(undefined as T),
  ])

  if (serviceErr || !serviceRaw) return { ok: false, error: 'Άκυρη υπηρεσία', status: 400 }
  // Εύρος χωρίς διακύμανση (π.χ. 120–120) = σταθερή τιμή → πληρώνεται κανονικά με κάρτα.
  const service = flattenRange(serviceRaw)
  if (!availability.ok) return { ok: false, error: availability.error || 'Μη διαθέσιμο', status: 409 }

  // Τιμή ανά τύπο οχήματος — ΠΑΝΤΑ server-side από τη DB.
  const isMoto = vehicleType === 'Μοτοσικλέτα'
  const isSuv = vehicleType === 'SUV'
  let amount = isMoto && service.price_moto != null ? Number(service.price_moto)
    : isSuv && service.price_suv != null ? Number(service.price_suv)
    : Number(service.price)

  // Προώθηση πλυντηρίου για την ημέρα του ραντεβού — server-side.
  // Υπηρεσία εύρους (βιολογικός): με κάρτα ΜΟΝΟ αν έχει προσφορά σταθερής τιμής («fixed»).
  const promoRow = await activePromotionFor(admin, serviceId, slotDate, amount)
  const isRangeSvc = (service as { is_range?: boolean }).is_range === true
  const promo = isRangeSvc ? (promoRow?.discount_type === 'fixed' ? promoRow : null) : promoRow
  if (depositMode && !isDepositService(serviceRaw as { name?: string; duration_minutes?: number })) {
    return { ok: false, error: 'Η προκαταβολή ισχύει μόνο στον βιολογικό καθαρισμό', status: 400 }
  }
  let rangeText = ''
  if (isRangeSvc && !promo) {
    if (!depositMode) return { ok: false, error: 'Η υπηρεσία πληρώνεται στο κατάστημα', status: 400 }
    // Εύρος τιμής + προκαταβολή: total = μέσος όρος (όπως στα μετρητά), τελική τιμή στο κατάστημα.
    const s2 = service as { price_min?: number | null; price_max?: number | null; price_min_suv?: number | null; price_max_suv?: number | null }
    const rmin = Number(isSuv ? s2.price_min_suv : s2.price_min) || 0
    const rmax = Number(isSuv ? s2.price_max_suv : s2.price_max) || 0
    if (!(rmin > 0 && rmax >= rmin)) return { ok: false, error: 'Μη έγκυρο εύρος τιμής', status: 400 }
    amount = (rmin + rmax) / 2
    rangeText = `${rmin.toFixed(0)}–${rmax.toFixed(0)}`
  }
  if (promo) amount = applyPromo(amount, promo)
  // Έκπτωση πληρωμής με κάρτα (lib/card-bonus) — ΜΟΝΟ σε πλήρη πληρωμή με κάρτα (όχι στην προκαταβολή).
  const cardBonus = depositMode ? 0 : cardBonusFor(serviceId)
  if (cardBonus > 0) amount = Math.max(0, amount - cardBonus)

  const servicePrice = amount
  // Πρόσθετα που πλήρωσε ο πελάτης (όνομα + τιμή) — αποθηκεύονται στην κράτηση.
  const addonLines: { n: string; p: number }[] = []
  const addonPromos = await activeAddonPromotions(admin, locationId, slotDate)
  for (const a of (rangeText ? [] : (locAddons || []))) {
    const priceOverride = (a as { price_override: number | null }).price_override
    const ad = (a as { addons?: { price?: number; name?: string } }).addons
    const ap = addonPromos.get((a as { addon_id: string }).addon_id)
    const base = Number(priceOverride ?? ad?.price ?? 0)
    const pr = ap ? applyPromo(base, ap) : base
    amount += pr
    addonLines.push({ n: String(ad?.name || 'Πρόσθετο').slice(0, 40), p: pr })
  }
  // Δώρο υπηρεσίας (lib/service-gift) → γραμμή €0 στην κράτηση.
  { const g = giftFor(serviceId); if (g) for (const l of g.lines) addonLines.push({ n: l.slice(0, 40), p: 0 }) }
  if (!(amount > 0)) return { ok: false, error: 'Μη έγκυρο ποσό', status: 400 }

  // Ο κωδικός κράτησης φτιάχνεται ΕΔΩ — το fulfill τον χρησιμοποιεί και η επιβεβαίωση τον δείχνει αμέσως.
  const bookingRef = 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()

  // Meta signals από τον browser του checkout → Purchase CAPI στο fulfill.
  const fbp = req.cookies.get('_fbp')?.value || ''
  const fbc = req.cookies.get('_fbc')?.value || ''
  const clientIp = ipFrom(req) || ''
  const clientUa = (req.headers.get('user-agent') || '').slice(0, 350)

  // Κουπόνι / Washio Club — αφαιρείται από το wallet στο fulfill (μετά την επιτυχία), όχι εδώ.
  let appliedCredit = 0
  const deviceId = (req.cookies.get('ws_dev')?.value || '').slice(0, 64)
  let loyalty = 0
  if (!isRangeSvc && !depositMode) try { loyalty = await loyaltyDiscountFor(admin, { userId: user.id, locationId, amount }) } catch { loyalty = 0 }
  if (loyalty > 0) appliedCredit = loyalty
  else if (!isRangeSvc && !depositMode) try {
    if (couponChannel && couponAllowedAt(locationId) && isCreditEligible(amount) && !(await couponBlockReason(admin, { userId: user.id, deviceId, plate: carPlate, requirePhone: true }))) {
      const { data: prof } = await admin.from('profiles').select('referral_credit').eq('id', user.id).maybeSingle()
      appliedCredit = computeRedeemable(Number(prof?.referral_credit) || 0, amount)
    }
  } catch { /* χωρίς credit αν αποτύχει */ }

  // Χρέωση κάρτας = (τιμή − πίστωση) + τέλος υπηρεσίας (αν είναι ενεργό από το admin).
  const serviceFeeEur = depositMode ? 0 : (await getCheckoutConfig(admin)).fee
  const deposit = depositMode ? depositFor(amount) : 0
  const chargeAmount = depositMode ? deposit : (amount - appliedCredit) + serviceFeeEur

  const meta: ChargeMeta = {
    bookingRef,
    serviceId: String(serviceId || ''),
    locationId: String(locationId || ''),
    slotId: String(slotId || ''),
    slotDate: String(slotDate || ''),
    slotStartTime: String(slotStartTime || ''),
    carPlate: carPlate || '',
    carModel, taxi: isTaxi ? '1' : '',
    userId: user.id,
    userEmail: user.email || '',
    serviceName: service.name || '', // ΜΟΝΟ από τη βάση — όχι από τον client
    amount: amount.toString(),
    serviceFee: serviceFeeEur.toString(),
    appliedCredit: appliedCredit.toString(),
    loyalty: loyalty > 0 ? '1' : '',
    servicePrice: servicePrice.toString(),
    addons: JSON.stringify(addonLines).slice(0, 490),
    fbp, fbc, clientIp, clientUa,
    mc: adConsentFrom(req) ? '1' : '0',
    deviceId,
    ...(depositMode ? { deposit: deposit.toString() } : {}),
    ...(rangeText ? { range: rangeText } : {}),
  }

  return {
    ok: true, user, meta, bookingRef, amount, appliedCredit, serviceFeeEur, chargeAmount,
    serviceName: service.name || '', extra: extra as T,
  }
}

// Καταγραφή checkout attempt — για abandoned-checkout recovery (best-effort).
export async function logCheckoutAttempt(p: { paymentId: string; userId: string; email: string | null; serviceName: string; meta: ChargeMeta; amount: number }) {
  try {
    await admin.from('checkout_attempts').insert({
      payment_intent_id: p.paymentId,
      user_id: p.userId,
      email: p.email,
      service_name: p.serviceName,
      location_id: p.meta.locationId || null,
      slot_date: p.meta.slotDate || null,
      slot_start_time: p.meta.slotStartTime || null,
      amount: p.amount,
    })
  } catch { /* μη-κρίσιμο */ }
}
