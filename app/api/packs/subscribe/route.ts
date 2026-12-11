import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'

// POST { packId } → Stripe subscription (πληρωμή μέσα στην εφαρμογή) για πακέτο με recurring='month'. Τιμή ΜΟΝΟ από τη βάση.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function POST(req: NextRequest) {
  const { packId } = await req.json().catch(() => ({})) as { packId?: string }
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
  const { data: pack } = await admin.from('wash_packs').select('id, name, washes, price, location_id, is_active, recurring, locations(name)')
    .eq('id', String(packId || '')).maybeSingle()
  if (!pack || !pack.is_active || pack.recurring !== 'month') return NextResponse.json({ error: 'Η συνδρομή δεν είναι διαθέσιμη' }, { status: 404 })

  // Ήδη ενεργή συνδρομή στο ίδιο πλυντήριο → όχι δεύτερη.
  const { data: active } = await admin.from('pack_subscriptions').select('id').eq('user_id', user.id).eq('location_id', pack.location_id)
    .in('status', ['active', 'trialing', 'past_due']).limit(1)
  if (active && active.length) return NextResponse.json({ error: 'Έχεις ήδη ενεργή συνδρομή σε αυτό το πλυντήριο — δες «Τα πακέτα μου».' }, { status: 409 })

  let customerId: string | undefined
  try {
    if (user.email) {
      const ex = await stripe.customers.list({ email: user.email, limit: 100 })
      customerId = ex.data.find(c => c.metadata?.supabaseUserId === user.id)?.id
    }
    if (!customerId) customerId = (await stripe.customers.create({ email: user.email || undefined, metadata: { supabaseUserId: user.id } })).id
  } catch { customerId = undefined }
  if (!customerId) return NextResponse.json({ error: 'Σφάλμα. Δοκίμασε ξανά.' }, { status: 500 })

  const locName = (pack.locations as { name?: string } | null)?.name || ''
  // app:'washio' → τα webhooks του WithinSuccess (κοινός λογαριασμός Stripe) αγνοούν αυτά τα events.
  const meta = { app: 'washio', kind: 'pack_sub', packId: pack.id, locationId: pack.location_id, userId: user.id, userEmail: user.email || '', price: String(pack.price) }
  const cents = Math.round(Number(pack.price) * 100)

  try {
    // Τιμή Stripe ανά πακέτο+ποσό (lookup_key) → ένα προϊόν ανά πακέτο, όχι νέο σε κάθε αγορά.
    const lookup = `washio_pack_${pack.id}_${cents}`
    let priceId = (await stripe.prices.list({ lookup_keys: [lookup], limit: 1 })).data[0]?.id
    if (!priceId) {
      priceId = (await stripe.prices.create({
        currency: 'eur', unit_amount: cents, recurring: { interval: 'month' }, lookup_key: lookup,
        product_data: { name: `Washio · ${pack.name} · ${locName}`.slice(0, 200), metadata: { app: 'washio', packId: pack.id } },
        metadata: { app: 'washio', packId: pack.id },
      })).id
    }
    // Πληρωμή ΜΕΣΑ στην εφαρμογή (ίδια φόρμα κάρτας με τα πακέτα), όχι σελίδα Stripe Checkout:
    // η συνδρομή ξεκινά «incomplete» και ενεργοποιείται μόλις πληρωθεί το 1ο τιμολόγιο (invoice.paid → πλυσίματα).
    // Αν δεν πληρωθεί, λήγει μόνη της σε 23 ώρες (incomplete_expired).
    const sub = await stripe.subscriptions.create({
      customer: customerId,
      items: [{ price: priceId }],
      payment_behavior: 'default_incomplete',
      payment_settings: { payment_method_types: ['card'], save_default_payment_method: 'on_subscription' },
      description: `Washio · ${pack.name} · ${locName}`.slice(0, 200),
      metadata: meta,
      expand: ['latest_invoice.confirmation_secret'],
    })
    const inv = sub.latest_invoice as (Stripe.Invoice & { confirmation_secret?: { client_secret?: string } | null }) | null
    const clientSecret = inv?.confirmation_secret?.client_secret
    if (!clientSecret) return NextResponse.json({ error: 'Σφάλμα πληρωμής. Δοκίμασε ξανά.' }, { status: 500 })

    // Αποθηκευμένες κάρτες (1-tap) — ίδιο με τα πακέτα.
    let customerSessionClientSecret: string | undefined
    try {
      const cs = await stripe.customerSessions.create({
        customer: customerId,
        components: { payment_element: { enabled: true, features: {
          payment_method_redisplay: 'enabled',
          payment_method_allow_redisplay_filters: ['always', 'limited', 'unspecified'],
          payment_method_save: 'disabled', payment_method_remove: 'enabled',
        } } },
      })
      customerSessionClientSecret = cs.client_secret
    } catch { /* χωρίς αποθηκευμένες */ }

    return NextResponse.json({ clientSecret, customerSessionClientSecret, subscriptionId: sub.id, price: Number(pack.price) })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Σφάλμα' }, { status: 500 })
  }
}
