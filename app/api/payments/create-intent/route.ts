import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import type { User } from '@supabase/supabase-js'
import { alertCritical } from '@/lib/alert'
import { checkinCode } from '@/lib/checkin'
import { prepareBookingCharge, logCheckoutAttempt } from '@/lib/booking-charge'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)

// Αποθηκευμένες κάρτες: get-or-create Stripe Customer για τον χρήστη.
// Αν οτιδήποτε αποτύχει, συνεχίζουμε ΧΩΡΙΣ saved-card features.
async function customerSetup(user: User): Promise<{ customerId?: string; customerSessionClientSecret?: string }> {
  try {
    let customerId: string | undefined
    if (user.email) {
      const existing = await stripe.customers.list({ email: user.email, limit: 100 })
      const match = existing.data.find((c) => c.metadata?.supabaseUserId === user.id)
      customerId = match?.id
    }
    if (!customerId) {
      const created = await stripe.customers.create({
        email: user.email || undefined,
        metadata: { supabaseUserId: user.id },
      })
      customerId = created.id
    }
    const session = await stripe.customerSessions.create({
      customer: customerId,
      components: {
        payment_element: {
          enabled: true,
          features: {
            // Ο επιστρέφων πελάτης ΒΛΕΠΕΙ τις αποθηκευμένες κάρτες του (1-tap).
            payment_method_redisplay: 'enabled',
            // Και κάρτες αποθηκευμένες μέσω setup_future_usage (allow_redisplay=unspecified).
            payment_method_allow_redisplay_filters: ['always', 'limited', 'unspecified'],
            // ΚΛΕΙΣΤΟ το save του Stripe (έφερνε Link). Έχουμε ΔΙΚΟ μας checkbox → /api/payments/save-card.
            payment_method_save: 'disabled',
            payment_method_remove: 'enabled',
          },
        },
      },
    })
    return { customerId, customerSessionClientSecret: session.client_secret }
  } catch (custErr: unknown) {
    console.error('Customer/session setup skipped:', custErr instanceof Error ? custErr.message : 'unknown')
    return {}
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json()
    // Τιμολόγηση: lib/booking-charge (κοινή με τη Viva). Stripe customer παράλληλα.
    const p = await prepareBookingCharge(req, body, customerSetup)
    if (!p.ok) return NextResponse.json({ error: p.error }, { status: p.status })
    const { customerId, customerSessionClientSecret } = p.extra

    const paymentIntent = await stripe.paymentIntents.create({
      amount: Math.round(p.chargeAmount * 100),
      currency: 'eur',
      payment_method_types: ['card'],
      ...(customerId ? { customer: customerId } : {}),
      metadata: p.meta,
      ...(p.meta.deposit ? { description: `Προκαταβολή ${p.serviceName} · ${p.bookingRef}` } : {}),
    })

    await logCheckoutAttempt({ paymentId: paymentIntent.id, userId: p.user.id, email: p.user.email || null, serviceName: p.serviceName, meta: p.meta, amount: p.amount })

    return NextResponse.json({
      clientSecret: paymentIntent.client_secret,
      customerSessionClientSecret,
      bookingRef: p.bookingRef,
      // QR check-in (HMAC του ref) — ΑΜΕΣΩΣ στη σελίδα επιβεβαίωσης, χωρίς αναμονή του webhook.
      checkin: checkinCode(p.bookingRef),
      appliedCredit: p.appliedCredit,
      serviceFee: p.serviceFeeEur,
      deposit: Number(p.meta.deposit || 0) || undefined,
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Σφάλμα'
    await alertCritical('Αποτυχία create-intent (πληρωμή)', message)
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
