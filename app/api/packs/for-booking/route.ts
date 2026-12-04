import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { fulfillPackIntent } from '@/lib/packs'
import { ownedPacks, packMismatch, isSuv, DOW_LABEL, isoDow } from '@/lib/pack-booking'

// ============================================================
// Checkout (πλυντήρια με ραντεβού): τι πακέτα ΕΧΕΙ ο χρήστης για αυτό το ραντεβού + τι πακέτα
// μπορεί να ΑΓΟΡΑΣΕΙ (για την πρόταση). GET ?locationId&serviceId&slotDate&vehicleType[&pi]
// pi = επιστροφή από αγορά πακέτου → αυτο-ίαση αν δεν έχει έρθει ακόμα το webhook.
// ============================================================

const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  const locationId = String(sp.get('locationId') || '')
  const serviceId = String(sp.get('serviceId') || '')
  const slotDate = String(sp.get('slotDate') || '')
  const vehicleType = String(sp.get('vehicleType') || '')
  if (!/^[0-9a-f-]{36}$/i.test(locationId) || !/^[0-9a-f-]{36}$/i.test(serviceId)) return NextResponse.json({ owned: [], offers: [] })

  const { data: loc } = await admin.from('locations').select('is_tunnel').eq('id', locationId).maybeSingle()
  if (loc?.is_tunnel) return NextResponse.json({ owned: [], offers: [] }) // τα τούνελ έχουν δική τους ροή

  const suv = isSuv(vehicleType)
  const { data: packs } = await admin.from('wash_packs')
    .select('id, name, washes, price, valid_days, vehicle_class, allowed_dows, services(price, price_suv)')
    .eq('location_id', locationId).eq('service_id', serviceId).eq('is_active', true).gt('washes', 1).order('sort_order')
  const dow = /^\d{4}-\d{2}-\d{2}$/.test(slotDate) ? isoDow(slotDate) : 0
  const offers = ((packs || []) as Record<string, unknown>[])
    .filter(p => (suv ? p.vehicle_class !== 'car' : p.vehicle_class !== 'suv'))
    .map(p => {
      const s = (p.services || {}) as { price?: number; price_suv?: number | null }
      const single = Number(suv && s.price_suv != null ? s.price_suv : s.price) || 0
      const washes = Number(p.washes), price = Number(p.price)
      const dows = (p.allowed_dows as number[] | null) || null
      return {
        id: p.id, name: p.name, washes, price, validDays: p.valid_days, perWash: +(price / washes).toFixed(2), single,
        save: single > 0 ? Math.max(0, +(single * washes - price).toFixed(2)) : 0,
        days: DOW_LABEL(dows), fitsDate: !dows || !dow || dows.includes(dow), vehicleClass: p.vehicle_class,
      }
    })

  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ owned: [], offers })

  const piId = String(sp.get('pi') || '')
  if (/^pi_[A-Za-z0-9]+$/.test(piId)) {
    try {
      const pi = await stripe.paymentIntents.retrieve(piId)
      if (pi.metadata?.userId === user.id) await fulfillPackIntent(admin, pi)
    } catch { /* το webhook θα το πιάσει */ }
  }

  const owned = (await ownedPacks(admin, user.id, locationId))
    .filter(p => p.serviceId === serviceId)
    .map(p => ({ ...p, reason: /^\d{4}-\d{2}-\d{2}$/.test(slotDate) ? packMismatch(p, { locationId, serviceId, slotDate, vehicleType }) : null, days: DOW_LABEL(p.dows) }))
  return NextResponse.json({ owned, offers }, { headers: { 'Cache-Control': 'private, no-store' } })
}
