import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'

// POST { packId } → Stripe Checkout (mode=subscription) για πακέτο με recurring='month'. Τιμή ΜΟΝΟ από τη βάση.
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

  const locName = (pack.locations as { name?: string } | null)?.name || ''
  const origin = req.nextUrl.origin
  // app:'washio' → τα webhooks του WithinSuccess (κοινός λογαριασμός Stripe) αγνοούν αυτά τα events.
  const meta = { app: 'washio', kind: 'pack_sub',packId: pack.id, locationId: pack.location_id, userId: user.id, userEmail: user.email || '', price: String(pack.price) }
  const session = await stripe.checkout.sessions.create({
    mode: 'subscription',
    ...(customerId ? { customer: customerId } : { customer_email: user.email || undefined }),
    line_items: [{ quantity: 1, price_data: {
      currency: 'eur', unit_amount: Math.round(Number(pack.price) * 100), recurring: { interval: 'month' },
      product_data: { name: `${pack.name} · ${locName}`.slice(0, 200) },
    } }],
    subscription_data: { metadata: meta, description: `Washio · ${pack.name} · ${locName}`.slice(0, 200) },
    metadata: meta,
    locale: 'el',
    success_url: `${origin}/profile/packs?sub=ok`,
    cancel_url: `${origin}/packs?l=${pack.location_id}`,
  })
  return NextResponse.json({ url: session.url })
}
