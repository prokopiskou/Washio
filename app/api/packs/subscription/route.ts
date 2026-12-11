import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { syncPackSubscription } from '@/lib/pack-subscriptions'

// GET → οι συνδρομές του χρήστη · POST { id, action: 'cancel' | 'resume' } → λήξη στο τέλος του μήνα / αναίρεση.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function me() {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  return user
}

export async function GET() {
  const user = await me()
  if (!user) return NextResponse.json({ subs: [] })
  const { data } = await admin.from('pack_subscriptions')
    .select('id, status, cancel_at_period_end, current_period_end, price, wash_packs(name, washes), locations(name)')
    .eq('user_id', user.id).not('status', 'in', '(canceled,incomplete,incomplete_expired)').order('created_at', { ascending: false })
  return NextResponse.json({ subs: data || [] })
}

export async function POST(req: NextRequest) {
  const user = await me()
  if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
  const { id, action } = await req.json().catch(() => ({})) as { id?: string; action?: string }
  const { data: row } = await admin.from('pack_subscriptions').select('stripe_subscription_id, user_id').eq('id', String(id || '')).maybeSingle()
  if (!row || row.user_id !== user.id) return NextResponse.json({ error: 'Δεν βρέθηκε' }, { status: 404 })
  const sub = await stripe.subscriptions.update(row.stripe_subscription_id, { cancel_at_period_end: action !== 'resume' })
  await syncPackSubscription(admin, sub)
  return NextResponse.json({ ok: true, cancelAtPeriodEnd: sub.cancel_at_period_end })
}
