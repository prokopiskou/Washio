import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { fulfillPackIntent } from '@/lib/packs'

// Επιστροφή από «Πάρε το πακέτο» μέσα στο checkout: GET ?pi=pi_… → πακέτο + κράτηση της ώρας (idempotent,
// ίδια λογική με το webhook). Απάντηση: { ok, ref, checkin } · { pending } · { slotFull } (το πακέτο μένει).
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET(req: NextRequest) {
  const piId = String(req.nextUrl.searchParams.get('pi') || '')
  if (!/^pi_[A-Za-z0-9]+$/.test(piId)) return NextResponse.json({ error: 'bad' }, { status: 400 })
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'auth' }, { status: 401 })
  const pi = await stripe.paymentIntents.retrieve(piId)
  if (pi.metadata?.userId !== user.id || pi.metadata?.kind !== 'pack') return NextResponse.json({ error: 'forbidden' }, { status: 403 })
  if (pi.status !== 'succeeded') return NextResponse.json({ pending: true, status: pi.status })
  const r = await fulfillPackIntent(admin, pi)
  if (!r.ok) return NextResponse.json({ pending: true, error: r.error })
  if (r.booking?.ok) return NextResponse.json({ ok: true, ref: r.booking.ref, checkin: r.booking.checkin, pack: pi.metadata?.name || '' })
  return NextResponse.json({ ok: false, slotFull: !!r.booking?.slotFull, error: r.booking?.error || '', pack: pi.metadata?.name || '' }, { headers: { 'Cache-Control': 'no-store' } })
}
