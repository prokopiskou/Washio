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
  const dow = /^\d{4}-\d{2}-\d{2}$/.test(slotDate) ? isoDow(slotDate) : 0
  type PackRowQ = { id: string; name: string; washes: number; price: number; valid_days: number; vehicle_class: string; allowed_dows: number[] | null; service_id: string; services: { name?: string; price?: number; price_suv?: number | null } | null }
  const { data: allPacks } = await admin.from('wash_packs')
    .select('id, name, washes, price, valid_days, vehicle_class, allowed_dows, service_id, services(name, price, price_suv)')
    .eq('location_id', locationId).eq('is_active', true).gt('washes', 1).order('sort_order')
  const rows = ((allPacks || []) as unknown as PackRowQ[]).filter(p => (suv ? p.vehicle_class !== 'car' : p.vehicle_class !== 'suv'))
  const toOffer = (p: PackRowQ, extra: Record<string, unknown> = {}) => {
    const s = p.services || {}
    const single = Number(suv && s.price_suv != null ? s.price_suv : s.price) || 0
    const washes = Number(p.washes), price = Number(p.price)
    const dows = p.allowed_dows || null
    return {
      id: p.id, name: p.name, washes, price, validDays: p.valid_days, perWash: +(price / washes).toFixed(2), single,
      save: single > 0 ? Math.max(0, +(single * washes - price).toFixed(2)) : 0,
      days: DOW_LABEL(dows), fitsDate: !dows || !dow || dows.includes(dow), vehicleClass: p.vehicle_class,
      serviceId: p.service_id, serviceName: s.name || '', ...extra,
    }
  }
  let offers = rows.filter(p => p.service_id === serviceId).map(p => toOffer(p))

  // Αναβάθμιση: διάλεξε φθηνότερη υπηρεσία (π.χ. «Έξω» 14€) και το πλυντήριο έχει πακέτα για άλλη
  // (π.χ. «Μέσα & Έξω») → «Με πακέτο, Μέσα & Έξω 15,30€ — μόνο 1,30€ παραπάνω». Το ραντεβού γίνεται αυτή η υπηρεσία.
  if (!offers.length && rows.length) {
    const { data: cur } = await admin.from('services').select('name, price, price_suv, is_range').eq('id', serviceId).eq('location_id', locationId).maybeSingle()
    const curPrice = Number(suv && cur?.price_suv != null ? cur.price_suv : cur?.price) || 0
    if (cur && !cur.is_range && curPrice > 0) {
      offers = rows.filter(p => p.service_id !== serviceId)
        .map(p => toOffer(p, { upgrade: true, fromName: cur.name, fromPrice: curPrice }))
        .filter(o => o.perWash > curPrice * 0.9 && o.perWash - curPrice <= 5) // λογική αναβάθμιση, όχι άσχετη υπηρεσία
    }
  }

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
    // Και πακέτα άλλης υπηρεσίας (αναβάθμιση: έχει πακέτο Μέσα & Έξω, διάλεξε Έξω → κλείνει Μέσα & Έξω).
    .filter(p => p.serviceId === serviceId || offers.some(o => (o as { upgrade?: boolean }).upgrade && o.serviceId === p.serviceId))
    .map(p => ({ ...p, reason: /^\d{4}-\d{2}-\d{2}$/.test(slotDate) ? packMismatch(p, { locationId, serviceId: p.serviceId, slotDate, vehicleType }) : null, days: DOW_LABEL(p.dows), upgrade: p.serviceId !== serviceId }))
  // Ανοιχτό δώρο: πόσο πληρώνει στο κατάστημα (διαφορά τιμής πάνω από την αξία του δώρου).
  const giftSvcIds = [...new Set(owned.filter(o => o.giftValue).map(o => o.serviceId))]
  if (giftSvcIds.length) {
    const { data: sv } = await admin.from('services').select('id, price, price_suv').in('id', giftSvcIds)
    const pr = new Map((sv || []).map(x => [x.id as string, suv && Number(x.price_suv) > 0 ? Number(x.price_suv) : Number(x.price) || 0]))
    for (const o of owned as (typeof owned[number] & { due?: number })[]) if (o.giftValue) o.due = Math.max(0, +((pr.get(o.serviceId) || 0) - o.giftValue).toFixed(2))
  }
  return NextResponse.json({ owned, offers }, { headers: { 'Cache-Control': 'private, no-store' } })
}
