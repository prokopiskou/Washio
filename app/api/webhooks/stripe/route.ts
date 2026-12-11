import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { fulfillPaymentIntent } from '@/lib/fulfill-intent'
import { fulfillPackIntent } from '@/lib/packs'
import { fulfillGiftIntent } from '@/lib/gifts'
import { fulfillPackSubscriptionInvoice, syncPackSubscription } from '@/lib/pack-subscriptions'

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

export async function POST(req: NextRequest) {
  const body = await req.text()
  const sig = req.headers.get('stripe-signature')!

  let event: Stripe.Event
  try {
    event = stripe.webhooks.constructEvent(body, sig, process.env.STRIPE_WEBHOOK_SECRET!)
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'invalid signature'
    console.error('Stripe signature error:', msg)
    return NextResponse.json({ error: msg }, { status: 400 })
  }

  if (event.type === 'payment_intent.succeeded') {
    const pi = event.data.object as Stripe.PaymentIntent
    // Δώρο πλυσίματος (lib/gifts) — πακέτο 1 πλυσίματος + SMS/email στον φίλο. Πάντα 200.
    if (pi.metadata?.kind === 'gift') {
      const r = await fulfillGiftIntent(supabase, pi)
      if (!r.ok) console.error('Gift fulfill error:', r.error)
      return NextResponse.json({ received: true, gift: r })
    }
    // Αγορά πακέτου πλυσιμάτων (lib/packs) — όχι κράτηση.
    if (pi.metadata?.kind === 'pack') {
      const r = await fulfillPackIntent(supabase, pi)
      // Πάντα 200 (αλλιώς το Stripe ξαναδοκιμάζει για μέρες και απενεργοποιεί το endpoint).
      // Η σελίδα αγοράς κάνει αυτο-ίαση (/api/packs/confirm) αν αποτύχει εδώ.
      if (!r.ok) console.error('Pack fulfill error:', r.error)
      return NextResponse.json({ received: true, pack: r })
    }
    const r =await fulfillPaymentIntent(event.data.object as Stripe.PaymentIntent)
    return NextResponse.json(r.body, { status: r.status })
  }

  // Συνδρομές πλυσιμάτων: κάθε πληρωμένος μήνας → πλυσίματα του μήνα · αλλαγές κατάστασης → συγχρονισμός.
  if (event.type === 'invoice.paid') {
    const r = await fulfillPackSubscriptionInvoice(supabase, stripe, event.data.object as Stripe.Invoice).catch(e => ({ ok: false, error: String(e) }))
    if (!r.ok && r.error !== 'not a pack subscription' && r.error !== 'no subscription') console.error('Pack subscription fulfill error:', r.error)
    return NextResponse.json({ received: true })
  }
  if (event.type === 'customer.subscription.updated' || event.type === 'customer.subscription.deleted' || event.type === 'customer.subscription.created') {
    try { await syncPackSubscription(supabase, event.data.object as Stripe.Subscription) } catch (e) { console.error('Pack subscription sync error:', e) }
    return NextResponse.json({ received: true })
  }

  if (event.type === 'charge.refunded') {
    const charge = event.data.object as Stripe.Charge
    const paymentIntentId =
      typeof charge.payment_intent === 'string'
        ? charge.payment_intent
        : charge.payment_intent?.id

    if (paymentIntentId) {
      const refundAmount = charge.amount_refunded / 100
      const isFullRefund = charge.amount_refunded >= charge.amount
      const stripePaymentStatus = isFullRefund ? 'refunded' : 'partially_refunded'

      const { error: refundUpdateError } = await supabase
        .from('bookings')
        .update({
          stripe_payment_status: stripePaymentStatus,
          refund_amount: refundAmount,
        })
        .eq('stripe_payment_intent_id', paymentIntentId)

      if (refundUpdateError) {
        console.error('Booking refund status update error:', refundUpdateError)
        return NextResponse.json({ error: refundUpdateError.message }, { status: 500 })
      }
    }
  }

  return NextResponse.json({ received: true })
}