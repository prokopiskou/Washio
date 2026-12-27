// Δημιουργία κράτησης από επιτυχημένη πληρωμή κάρτας (Stripe PaymentIntent ή Viva order).
// Καλείται από: webhook Stripe ΚΑΙ σελίδα επιβεβαίωσης (αυτο-ίαση αν χαθεί το webhook).
// Idempotent: αν υπάρχει ήδη κράτηση για το intent → τίποτα.
import { isReviewerEmail } from '@/lib/internal'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { alertCritical } from '@/lib/alert'
import { sendPush } from '@/lib/push'
import { sendPurchaseCapi } from '@/lib/meta-capi'
import { shouldNotifyOwnerNow } from '@/lib/availability-server'
import { insertBookingAtomic } from '@/lib/book-atomic'
import { sendOwnerBookingEmail } from '@/lib/owner-notify'
import { notifyAdminNewBooking } from '@/lib/admin-notify'
import { redeemCredit } from '@/lib/referral'
import { platformFeeFor, addonsTotalOf } from '@/lib/commission'
import { checkinEmailBlock } from '@/lib/checkin'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)
const resend = new Resend(process.env.RESEND_API_KEY)

const BASE_URL = 'https://washio.gr'
const MONTHS_SHORT = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαϊ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']

function confirmationEmailHtml(data: {
  bookingRef: string
  locationName: string
  service: string
  date: string
  time: string
  plate: string
  total: string
  extraInstructions?: string
}) {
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
          <div style="width: 48px; height: 48px; background: #10182A; border-radius: 50%; margin: 0 auto 12px auto; text-align: center; line-height: 48px;">
            <span style="color: white; font-size: 20px;">✓</span>
          </div>
          <h2 style="font-size: 18px; font-weight: 600; color: #10182A; margin: 0 0 6px;">Η κράτησή σου επιβεβαιώθηκε!</h2>
          <p style="color: #999; font-size: 13px; margin: 0;">Τα στοιχεία της κράτησής σου παρακάτω.</p>
        </div>
        <div style="background: #F7F7F7; border-radius: 12px; padding: 20px; margin-bottom: 24px;">
          <table style="width: 100%; font-size: 13px; border-collapse: collapse;">
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Κωδικός κράτησης</td><td style="color: #10182A; font-weight: 600; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF; font-family: monospace;">${data.bookingRef}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Σταθμός</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.locationName}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Υπηρεσία</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.service}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Ημερομηνία</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.date}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Ώρα</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.time}</td></tr>
            <tr><td style="color: #999; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">Πινακίδα</td><td style="color: #10182A; font-weight: 500; text-align: right; padding: 6px 0; border-bottom: 1px solid #EFEFEF;">${data.plate || '—'}</td></tr>
            <tr><td style="color: #10182A; font-weight: 600; padding: 8px 0 0;">Σύνολο</td><td style="color: #10182A; font-weight: 700; text-align: right; padding: 8px 0 0; font-size: 15px;">€${data.total}</td></tr>
          </table>
        </div>
        ${checkinEmailBlock(data.bookingRef)}
        <div style="background: #F0F7FF; border-radius: 10px; padding: 14px 16px; margin-bottom: 24px;">
          <p style="color: #1A6FD4; font-size: 12px; margin: 0; line-height: 1.6;">
            📍 Θα λάβεις υπενθύμιση <strong>1 ώρα πριν</strong> την κράτησή σου.<br/>
            Κράτα τον κωδικό <strong>${data.bookingRef}</strong> για οποιαδήποτε αλλαγή.
          </p>
        </div>
        ${instructionsBlock}
        <a href="${BASE_URL}" style="display: block; background: #10182A; color: white; text-align: center; padding: 14px; border-radius: 12px; text-decoration: none; font-size: 14px; font-weight: 500; margin-bottom: 24px;">Δες τις κρατήσεις σου →</a>
        <p style="color: #CCC; font-size: 11px; text-align: center; margin: 0;">Washio · Γλυφάδα, Αττική</p>
      </div>
    </div>
  `
}

export type FulfillResult = { status: number; body: Record<string, unknown> }

// Stripe → γενική πληρωμή.
export async function fulfillPaymentIntent(intent: Stripe.PaymentIntent): Promise<FulfillResult> {
  return fulfillBooking({
    id: intent.id,
    metadata: intent.metadata || {},
    refund: async () => { await stripe.refunds.create({ payment_intent: intent.id, reason: 'requested_by_customer' }) },
    cardFp: async () => {
      if (typeof intent.payment_method !== 'string') return null
      const pm = await stripe.paymentMethods.retrieve(intent.payment_method)
      return pm.card?.fingerprint || null
    },
    afterInsert: async () => {
      // Αποθήκευση κάρτας ΜΟΝΟ με συγκατάθεση (/api/payments/save-card → metadata.saveCard=1):
      // allow_redisplay=always ώστε να εμφανίζεται την επόμενη φορά.
      if (intent.metadata?.saveCard === '1' && intent.customer && typeof intent.payment_method === 'string') {
        try { await stripe.paymentMethods.update(intent.payment_method, { allow_redisplay: 'always' }) } catch { /* μη-κρίσιμο */ }
      }
    },
  })
}

// Γενική πληρωμή (Stripe ή Viva). id = ό,τι γράφεται στο bookings.stripe_payment_intent_id
// (Stripe: pi_… · Viva: viva_<orderCode>). Idempotent μέσω του unique index σε αυτή τη στήλη.
export type PaidPayment = {
  id: string
  metadata: Record<string, string>
  refund: () => Promise<void>              // πλήρης επιστροφή (γεμάτο slot)
  cardFp: () => Promise<string | null>     // αποτύπωμα κάρτας (έλεγχος κουπονιών)
  afterInsert?: () => Promise<void>
}

export async function fulfillBooking(intent: PaidPayment): Promise<FulfillResult> {
    const m = intent.metadata

    // Ο λογαριασμός Stripe είναι ΚΟΙΝΟΣ με το WithinSuccess: πληρωμές που ΔΕΝ είναι κράτηση
    // Washio (χωρίς locationId/serviceId/slotDate) → 200 «ignored». Πριν επέστρεφε 500 →
    // το Stripe ξαναδοκίμαζε για μέρες και τελικά ΑΠΕΝΕΡΓΟΠΟΙΗΣΕ το endpoint (χάθηκαν κρατήσεις).
    if (!m?.locationId || !m?.serviceId || !m?.slotDate || !m?.slotStartTime) {
      return { status: 200, body: { received: true, ignored: 'not a washio booking' } }
    }

    // Idempotency check — αν υπάρχει ήδη booking για αυτό το payment, skip
    const { data: existing } = await supabase
      .from('bookings')
      .select('id, booking_ref')
      .eq('stripe_payment_intent_id', intent.id)
      .maybeSingle()

    if (existing) {
      console.log('Booking already exists for payment:', intent.id, '— skipping')
      return { status: 200, body: { received: true, duplicate: true } }
    }

    // Ο κωδικός φτιάχτηκε στο create-intent και είναι στο metadata — ώστε ο
    // πελάτης να τον βλέπει ΑΜΕΣΩΣ στην επιβεβαίωση. Fallback σε τυχαίο.
    const bookingRef = (m.bookingRef && /^WS-[A-Z0-9]{4,12}$/.test(m.bookingRef))
      ? m.bookingRef
      : 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()

    // Προκαταβολή βιολογικού (lib/deposit): πληρώθηκε μόνο το deposit, το υπόλοιπο στο πλυντήριο.
    const depositAmt = parseFloat(m.deposit || '0') || 0
    const isDeposit = depositAmt > 0
    const restDue = isDeposit ? Math.max(0, parseFloat(m.amount) - depositAmt) : 0

    // Διάρκεια υπηρεσίας (snapshot) — για σωστή δέσμευση διαδοχικών slots.
    const { data: svcRow } = await supabase
      .from('services').select('duration_minutes').eq('id', m.serviceId).maybeSingle()
    const bookingDuration = Math.max(30, Number(svcRow?.duration_minutes) || 30)

    // Προμήθεια: ποσοστό του πλυντηρίου (locations.commission_rate). Με κουπόνι 3€ σε πλυντήριο
    // με συμφωνία (lib/commission): μηδέν ΜΟΝΟ στο πλύσιμο — τα extras έχουν κανονική προμήθεια.
    const { data: locRow } = await supabase
      .from('locations').select('commission_rate').eq('id', m.locationId).maybeSingle()
    const platformFee = platformFeeFor({
      locationId: m.locationId,
      // Washio Club (m.loyalty) → κανονική προμήθεια (η συμφωνία κουπονιού αφορά μόνο το καλωσόρισμα).
      appliedCredit: m.loyalty === '1' ? 0 : (parseFloat(m.appliedCredit || '0') || 0),
      // Επί του ποσού που ΠΛΗΡΩΣΕ ο πελάτης (τιμή − κουπόνι), όπως και στα μετρητά.
      payable: Math.max(0, parseFloat(m.amount) - (parseFloat(m.appliedCredit || '0') || 0)),
      addonsTotal: (() => { try { return addonsTotalOf(JSON.parse(m.addons || '[]')) } catch { return 0 } })(),
      ratePct: Number(locRow?.commission_rate ?? 10),
    })

    // ΑΤΟΜΙΚΟ insert (κλειδαριά + έλεγχος πληρότητας στη βάση). Αν το slot
    // γέμισε όσο ο πελάτης πλήρωνε (π.χ. μετρητά από άλλον), ΔΕΝ γράφουμε
    // διπλή κράτηση: επιστρέφουμε αυτόματα τα χρήματα και ειδοποιούμε.
    const inserted = await insertBookingAtomic(supabase, {
      booking_ref: bookingRef,
      duration_minutes: bookingDuration,
      source: 'platform',
      user_id: m.userId || null,
      location_id: m.locationId,
      service_id: m.serviceId,
      slot_id: m.slotId || null,
      slot_date: m.slotDate,
      slot_start_time: m.slotStartTime,
      car_plate: m.carPlate || null,
      total_amount: parseFloat(m.amount),
      service_price: m.servicePrice ? parseFloat(m.servicePrice) : null,
      addons: (() => { try { return (JSON.parse(m.addons || '[]') as { n: string; p: number }[]).map(x => ({ name: x.n, price: Number(x.p) || 0 })) } catch { return [] } })(),
      coupon_amount: parseFloat(m.appliedCredit || '0') || 0,
      platform_fee: platformFee,
      stripe_payment_intent_id: intent.id,
      stripe_payment_status: isDeposit ? 'deposit' : 'paid',
      paid_at: new Date().toISOString(),
      status: 'confirmed',
    })

    // Ποσό προκαταβολής (στήλη: supabase/deposit.sql) — χωριστά, το atomic insert δεν το ξέρει.
    if (inserted.ok && isDeposit) { try { await supabase.from('bookings').update({ deposit_amount: depositAmt }).eq('id', inserted.id) } catch { /* ignore */ } }

    if (!inserted.ok) {
      if (inserted.code === 'DUPLICATE') {
        // Ταυτόχρονο redelivery — το booking υπάρχει ήδη (unique index στο PI).
        console.log('Duplicate webhook for payment:', intent.id, '— skipping')
        return { status: 200, body: { received: true, duplicate: true } }
      }
      if (inserted.code === 'SLOT_FULL') {
        // ΠΡΩΤΑ: μήπως το «γεμάτο» slot το γέμισε η ΙΔΙΑ πληρωμή; (webhook + σελίδα επιβεβαίωσης
        // τρέχουν ταυτόχρονα → η 2η κλήση έβλεπε την κράτηση της 1ης ως πληρότητα και έκανε
        // refund σε κράτηση που υπάρχει — WS-701F624B, 4/11.) Τότε είναι απλώς διπλό → skip.
        const { data: mine } = await supabase
          .from('bookings').select('id').eq('stripe_payment_intent_id', intent.id).maybeSingle()
        if (mine) {
          console.log('SLOT_FULL from own booking (concurrent fulfill):', intent.id, '— skipping')
          return { status: 200, body: { received: true, duplicate: true } }
        }
        // Ο πελάτης πλήρωσε για ώρα που δεν χωράει πια → πλήρες refund.
        let refunded = false
        try {
          await intent.refund()
          refunded = true
        } catch (e) {
          console.error('Auto-refund failed:', e instanceof Error ? e.message : e)
        }
        await alertCritical(
          'Πληρωμή για ΓΕΜΑΤΟ slot' + (refunded ? ' — έγινε αυτόματο refund' : ' — ΤΟ REFUND ΑΠΕΤΥΧΕ'),
          `payment_intent: ${intent.id}\nΠοσό: €${m.amount}\nΠλυντήριο: ${m.locationId}\nSlot: ${m.slotDate} ${m.slotStartTime}\nΠελάτης: ${m.userEmail || m.userId || '—'}`
        )
        // 200: δεν θέλουμε retry από το Stripe — το χειριστήκαμε.
        return { status: 200, body: { received: true, slotFull: true, refunded } }
      }
      console.error('Booking insert error:', inserted.message)
      await alertCritical(
        'Πληρωμή ΟΚ αλλά booking ΑΠΕΤΥΧΕ',
        `payment_intent: ${intent.id}\nΠοσό: €${m.amount}\nΣφάλμα: ${inserted.message}`
      )
      return { status: 500, body: { error: inserted.message } }
    }

    if (intent.afterInsert) await intent.afterInsert()

    // Συσκευή / IP / αποτύπωμα κάρτας στην κράτηση — για τον έλεγχο «ένα −3€ ανά άνθρωπο»
    // και το εβδομαδιαίο report ύποπτων κουπονιών. Best-effort (στήλες: supabase/coupon_guard.sql).
    try {
      const cardFp = await intent.cardFp().catch(() => null)
      await supabase.from('bookings').update({
        device_id: (m.deviceId || '').slice(0, 64) || null,
        client_ip: m.clientIp || null,
        card_fingerprint: cardFp,
      }).eq('id', inserted.id)
    } catch { /* ignore */ }

    // Referral/wallet: αφαίρεσε την πίστωση που εξαργυρώθηκε (μετά την επιτυχία).
    // Το +3€ του referrer ΔΕΝ δίνεται εδώ — μπαίνει όταν ολοκληρωθεί το πλύσιμο (cron processReferralRewards).
    const appliedCredit = parseFloat(m.appliedCredit || '0')
    if (m.userId && appliedCredit > 0 && m.loyalty !== '1') await redeemCredit(supabase, m.userId, appliedCredit, inserted.id)
    // Μοντέλο οχήματος / ταξί (για το πλυντήριο) — στήλες: supabase/vehicle_models.sql
    // Χωριστά: αν λείπει η στήλη is_taxi, το μοντέλο αποθηκεύεται κανονικά.
    if (m.carModel) { try { await supabase.from('bookings').update({ car_model: m.carModel }).eq('id', inserted.id) } catch { /* ignore */ } }
    if (m.taxi === '1') { try { await supabase.from('bookings').update({ is_taxi: true }).eq('id', inserted.id) } catch { /* ignore */ } }
    if (m.loyalty === '1' && appliedCredit > 0) { try { await supabase.from('bookings').update({ loyalty_discount: appliedCredit }).eq('id', inserted.id) } catch { /* στήλη: supabase/loyalty.sql */ } }

    // Meta CAPI Purchase (server-side, dedup με event_id = booking_ref).
    // Μόνο με συγκατάθεση διαφήμισης (mc=1). Παλιά intents χωρίς mc → όχι.
    if (m.mc === '1') await sendPurchaseCapi({
      eventId: bookingRef,
      value: parseFloat(m.amount),
      email: m.userEmail || null,
      externalId: m.userId || null,
      fbp: m.fbp || null,
      fbc: m.fbc || null,
      clientIp: m.clientIp || null,
      clientUserAgent: m.clientUa || null,
    })

    // Fetch location
    const { data: locationData } = await supabase
      .from('locations')
      .select('name, owner_id, extra_instructions')
      .eq('id', m.locationId)
      .single()

    // Όχημα για το πλυντήριο: «Nissan Qashqai · ΚΒΖ-1234 · 🚕 ΤΑΞΙ»
    const vehicleLine = [m.carModel, m.carPlate, m.taxi === '1' ? '🚕 ΤΑΞΙ' : ''].filter(Boolean).join(' · ')
    // Push στον πρατηριούχο: νέα κράτηση (κάρτα).
    // ΜΟΝΟ αν είναι για σήμερα ΚΑΙ το πλυντήριο είναι ανοιχτό τώρα.
    // (Μελλοντικές/εκτός ωραρίου → τις βλέπει στο πρόγραμμα, καμία push.)
    if (!isReviewerEmail(m.userEmail) && await shouldNotifyOwnerNow(supabase, m.locationId, m.slotDate)) {
      if (isDeposit) await sendPush((locationData as { owner_id?: string })?.owner_id, {
        title: '🔒 Νέα κράτηση — προκαταβολή πληρωμένη',
        body: `Προκαταβολή €${depositAmt.toFixed(2)} ✓ · Εισπράττεις €${restDue.toFixed(2)}${m.range ? ' (εκτίμηση ' + m.range + '€)' : ''} • ${m.serviceName || 'Βιολογικός'} • ${new Date(m.slotDate).getDate()} ${MONTHS_SHORT[new Date(m.slotDate).getMonth()]} ${m.slotStartTime?.slice(0, 5) || ''}${vehicleLine ? ' • ' + vehicleLine : ''}`,
        url: `/dashboard?booking=${inserted.id}`,
      })
      else await sendPush((locationData as { owner_id?: string })?.owner_id, {
        title: '💳 Νέα κράτηση — ΠΛΗΡΩΜΕΝΗ με κάρτα',
        body: `Μη ζητήσεις χρήματα, €${Math.max(0, parseFloat(m.amount) - (parseFloat(m.appliedCredit || '0') || 0)).toFixed(2)} εξοφλημένα online • ${m.serviceName || 'Πλύσιμο'} • ${new Date(m.slotDate).getDate()} ${MONTHS_SHORT[new Date(m.slotDate).getMonth()]} ${m.slotStartTime?.slice(0, 5) || ''}${vehicleLine ? ' • ' + vehicleLine : ''}`,
        url: `/dashboard?booking=${inserted.id}`,
      })
    }

    // Email στον πρατηριούχο για ΚΑΘΕ νέα κράτηση (και μελλοντικές). Το push
    // πιάνει μόνο τις σημερινές — το email καλύπτει τα υπόλοιπα ώστε να μη
    // χάνεται καμία κράτηση. Best-effort, μόνο εδώ (καμία μαζική αποστολή).
    if (!isReviewerEmail(m.userEmail)) await sendOwnerBookingEmail(supabase, {
      ownerId: (locationData as { owner_id?: string })?.owner_id,
      locationId: m.locationId,
      locationName: locationData?.name,
      bookingRef,
      serviceName: m.serviceName,
      slotDate: m.slotDate,
      slotStartTime: m.slotStartTime,
      carPlate: vehicleLine,
      total: parseFloat(m.amount),
      isCash: false,
      ...(isDeposit ? { deposit: depositAmt, rangeText: m.range || undefined } : {}),
      addons: (() => { try { return (JSON.parse(m.addons || '[]') as { n: string; p: number }[]).map(x => ({ name: x.n, price: Number(x.p) || 0 })) } catch { return [] } })(),
    })

    // Ειδοποίηση σε εσένα (admin): email + Telegram για κάθε νέα κράτηση.
    await notifyAdminNewBooking({
      bookingRef, locationName: locationData?.name || '—', serviceName: m.serviceName || 'Υπηρεσία',
      slotDate: m.slotDate, slotTime: m.slotStartTime || '', total: parseFloat(m.amount),
      coupon: parseFloat(m.appliedCredit || '0') || 0, method: 'card', customerEmail: m.userEmail || null,
    }).catch(() => {})

    // Get user email
    let userEmail = m.userEmail || null
    if (!userEmail && m.userId) {
      const { data: profileData } = await supabase
        .from('profiles')
        .select('email')
        .eq('id', m.userId)
        .single()
      userEmail = profileData?.email || null
    }

    if (!userEmail) {
      console.error('No user email for booking:', bookingRef)
      return { status: 200, body: { received: true, warning: 'no_email' } }
    }

    const date = new Date(m.slotDate)
    const formattedDate = `${date.getDate()} ${MONTHS_SHORT[date.getMonth()]}`

    // Send email DIRECTLY via Resend (no internal fetch)
    try {
      await resend.emails.send({
        from: 'Washio <noreply@washio.gr>',
        to: userEmail,
        subject: `✓ Η κράτησή σου επιβεβαιώθηκε — ${bookingRef}`,
        html: confirmationEmailHtml({
          bookingRef,
          locationName: locationData?.name || 'Washio',
          service: m.serviceName || 'Υπηρεσία',
          date: formattedDate,
          time: m.slotStartTime?.slice(0, 5) || '',
          plate: m.carPlate || '',
          total: isDeposit
            ? `${m.range ? m.range : parseFloat(m.amount).toFixed(0)} · προκαταβολή €${depositAmt.toFixed(2)} πληρωμένη, υπόλοιπο στο πλυντήριο (δωρεάν ακύρωση έως 24 ώρες πριν)`
            : parseFloat(m.amount).toFixed(0),
          extraInstructions: (locationData as { extra_instructions?: string })?.extra_instructions || '',
        }),
      })
      console.log('Confirmation email sent to:', userEmail)
    } catch (emailErr: unknown) {
      console.error('Email send error:', emailErr instanceof Error ? emailErr.message : 'unknown')
    }
  return { status: 200, body: { received: true } }
}
