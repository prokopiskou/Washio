import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { alertCritical } from '@/lib/alert'
import { checkinCode } from '@/lib/checkin'
import { prepareBookingCharge, logCheckoutAttempt } from '@/lib/booking-charge'
import { createOrder, checkoutUrl, vivaConfigured, VIVA_PREFIX } from '@/lib/viva'
import { getCheckoutConfig } from '@/lib/checkout-config'
import { isAdminEmail } from '@/lib/admins'

// ============================================================
// Viva: δημιουργία παραγγελίας για κράτηση με κάρτα → URL του Smart Checkout.
// Ίδια τιμολόγηση με τη Stripe (lib/booking-charge). Τα στοιχεία της κράτησης μένουν στη βάση
// (viva_orders.meta) — η Viva παίρνει μόνο ποσό + περιγραφή. Επιστροφή: /pay/viva/ok?s=<orderCode>&t=<tx>.
// ============================================================

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const MONTHS = ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαΐ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ']

export async function POST(req: NextRequest) {
  try {
    if (!vivaConfigured()) return NextResponse.json({ error: 'Η πληρωμή με Viva δεν είναι ενεργή' }, { status: 503 })
    const body = await req.json()
    const p = await prepareBookingCharge(req, body)
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: p.status })
    // Διακόπτης admin: stripe → κανείς · viva_test → μόνο admin · viva → όλοι.
    const prov = (await getCheckoutConfig(db)).provider
    if (prov === 'stripe' || (prov === 'viva_test' && !isAdminEmail(p.user.email))) {
      return NextResponse.json({ error: 'Η πληρωμή με Viva δεν είναι ενεργή' }, { status: 403 })
    }

    const amountCents = Math.round(p.chargeAmount * 100)
    if (amountCents < 30) return NextResponse.json({ error: 'Μη έγκυρο ποσό' }, { status: 400 })

    const [{ data: prof }, { data: loc }] = await Promise.all([
      db.from('profiles').select('full_name, phone').eq('id', p.user.id).maybeSingle(),
      db.from('locations').select('name').eq('id', p.meta.locationId).maybeSingle(),
    ])
    const d = new Date(p.meta.slotDate)
    const when = `${d.getDate()} ${MONTHS[d.getMonth()]} ${p.meta.slotStartTime.slice(0, 5)}`

    const orderCode = await createOrder({
      amountCents,
      customerTrns: `${p.serviceName} · ${loc?.name || 'Washio'} · ${when}`,
      merchantTrns: p.bookingRef,
      email: p.user.email,
      fullName: (prof?.full_name as string) || null,
      phone: (prof?.phone as string) || null,
      tags: ['booking'],
    })

    // Παράμετροι εμφάνισης για τη σελίδα επιβεβαίωσης (ίδιες με το return_url της Stripe).
    // Μόνο κείμενο εμφάνισης — η κράτηση γράφεται ΜΟΝΟ από το meta (server) μετά την επαλήθευση.
    const rp = new URLSearchParams(String(body.ret || '').slice(0, 1500))
    rp.delete('ref'); rp.delete('payment_intent')
    rp.set('total', String(Math.round(p.chargeAmount * 100) / 100)) // πραγματική χρέωση (server)
    rp.set('cc', checkinCode(p.bookingRef))
    const ret = rp.toString()

    const { error } = await db.from('viva_orders').insert({
      order_code: orderCode,
      kind: 'booking',
      user_id: p.user.id,
      booking_ref: p.bookingRef,
      amount_cents: amountCents,
      meta: p.meta,
      ret,
    })
    if (error) throw new Error('viva_orders: ' + error.message)

    await logCheckoutAttempt({ paymentId: VIVA_PREFIX + orderCode, userId: p.user.id, email: p.user.email || null, serviceName: p.serviceName, meta: p.meta, amount: p.amount })

    return NextResponse.json({
      checkoutUrl: checkoutUrl(orderCode),
      orderCode,
      bookingRef: p.bookingRef,
      checkin: checkinCode(p.bookingRef),
      appliedCredit: p.appliedCredit,
      serviceFee: p.serviceFeeEur,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Σφάλμα'
    await alertCritical('Αποτυχία Viva order (πληρωμή)', message)
    return NextResponse.json({ error: 'Δεν ξεκίνησε η πληρωμή. Δοκίμασε ξανά.' }, { status: 500 })
  }
}
