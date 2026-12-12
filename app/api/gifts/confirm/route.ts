import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { fulfillGiftIntent, giftUrl, type GiftRow } from '@/lib/gifts'

// GET ?g=<giftId> → κατάσταση δώρου για τον αποστολέα (σελίδα «Στάλθηκε»).
// Αυτο-ίαση: αν η πληρωμή πέτυχε αλλά το webhook αργεί, ολοκληρώνει εδώ (idempotent).
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET(req: NextRequest) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
  const id = String(req.nextUrl.searchParams.get('g') || '')
  const { data } = await admin.from('gifts').select('*').eq('id', id).maybeSingle()
  let g = data as GiftRow | null
  if (!g || g.sender_user_id !== user.id) return NextResponse.json({ error: 'Δεν βρέθηκε' }, { status: 404 })
  if (g.status === 'pending' && g.payment_intent_id) {
    try {
      const pi = await stripe.paymentIntents.retrieve(g.payment_intent_id)
      if (pi.status === 'succeeded') {
        await fulfillGiftIntent(admin, pi)
        const { data: again } = await admin.from('gifts').select('*').eq('id', id).maybeSingle()
        g = (again as GiftRow) || g
      }
    } catch { /* ignore */ }
  }
  const { data: loc } = g.location_id ? await admin.from('locations').select('name').eq('id', g.location_id).maybeSingle() : { data: null }
  return NextResponse.json({
    status: g.status, code: g.status === 'pending' ? null : g.code, url: g.status === 'pending' ? null : giftUrl(g.code),
    recipientName: g.recipient_name, hasPhone: !!g.recipient_phone, hasEmail: !!g.recipient_email,
    smsSent: !!g.notified_sms_at, emailSent: !!g.notified_email_at,
    serviceName: g.service_name, location: String(loc?.name || ''), price: Number(g.price),
  })
}
