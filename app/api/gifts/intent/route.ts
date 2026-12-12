import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { greekMobile } from '@/lib/phone'
import { guardIdentity } from '@/lib/booking-guard'
import { ipFrom } from '@/lib/throttle'
import { cleanMsg, cleanText, giftPriceOf, newGiftCode, GIFT_VALID_DAYS, OPEN_GIFT_NAME, OPEN_GIFT_PRICE } from '@/lib/gifts'

// POST { locationId, serviceId, vehicleClass, senderName, recipientName, recipientPhone, recipientEmail, message }
// → δώρο 'pending' + PaymentIntent (kind=gift). Η τιμή ΜΟΝΟ από τη βάση.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/

export async function POST(req: NextRequest) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
  const idGuard = await guardIdentity(admin, user, { deviceId: (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null, ip: ipFrom(req) || null })
  if (!idGuard.ok) return NextResponse.json({ error: idGuard.error }, { status: idGuard.status })
  const b = await req.json().catch(() => ({})) as Record<string, unknown>

  const vclass: 'car' | 'suv' = b.vehicleClass === 'suv' ? 'suv' : 'car'
  const senderName = cleanText(b.senderName, 60)
  const recipientName = cleanText(b.recipientName, 60)
  const phoneRaw = cleanText(b.recipientPhone, 30)
  const phone = phoneRaw ? greekMobile(phoneRaw) : null
  const email = cleanText(b.recipientEmail, 120).toLowerCase()
  const message = cleanMsg(b.message)
  if (!senderName) return NextResponse.json({ error: 'Γράψε το όνομά σου' }, { status: 400 })
  if (!recipientName) return NextResponse.json({ error: 'Γράψε το όνομα του φίλου σου' }, { status: 400 })
  if (phoneRaw && !phone) return NextResponse.json({ error: 'Το κινητό του φίλου σου δεν είναι σωστό (69…)' }, { status: 400 })
  if (email && !EMAIL_RE.test(email)) return NextResponse.json({ error: 'Το email του φίλου σου δεν είναι σωστό' }, { status: 400 })
  if (!phone && !email) return NextResponse.json({ error: 'Βάλε κινητό ή email του φίλου σου, για να του στείλουμε το δώρο' }, { status: 400 })

  // Ανοιχτό δώρο: Μέσα & Έξω €15, ο φίλος διαλέγει πλυντήριο στην παραλαβή.
  const open = b.open === true
  let svc: { id: string; name: string; location_id: string } | null = null
  let loc: { name?: string } | null = null
  let price: number
  if (open) {
    price = OPEN_GIFT_PRICE
  } else {
    const { data } = await admin.from('services')
      .select('id, name, price, price_suv, is_range, is_active, location_id, locations(name, is_active)')
      .eq('id', String(b.serviceId || '')).eq('location_id', String(b.locationId || '')).maybeSingle()
    const l = (data?.locations as { name?: string; is_active?: boolean } | null) || null
    if (!data || !data.is_active || !l?.is_active) return NextResponse.json({ error: 'Η υπηρεσία δεν είναι διαθέσιμη' }, { status: 404 })
    const p = giftPriceOf(data as { price: number; price_suv: number | null; is_range: boolean }, vclass)
    if (!p) return NextResponse.json({ error: 'Αυτή η υπηρεσία δεν έχει σταθερή τιμή — διάλεξε άλλη για δώρο' }, { status: 400 })
    svc = data as { id: string; name: string; location_id: string }; loc = l; price = p
  }

  let customerId: string | undefined
  try {
    if (user.email) {
      const ex = await stripe.customers.list({ email: user.email, limit: 100 })
      customerId = ex.data.find(c => c.metadata?.supabaseUserId === user.id)?.id
    }
    if (!customerId) customerId = (await stripe.customers.create({ email: user.email || undefined, metadata: { supabaseUserId: user.id } })).id
  } catch { customerId = undefined }

  let code = newGiftCode()
  for (let i = 0; i < 3; i++) {
    const { data: ex } = await admin.from('gifts').select('id').eq('code', code).maybeSingle()
    if (!ex) break
    code = newGiftCode()
  }
  const serviceName = svc ? String(svc.name) : OPEN_GIFT_NAME
  const { data: gift, error } = await admin.from('gifts').insert({
    code, sender_user_id: user.id, sender_name: senderName, recipient_name: recipientName,
    recipient_phone: phone, recipient_email: email || null, message: message || null,
    location_id: svc?.location_id ?? null, service_id: svc?.id ?? null, service_name: serviceName, vehicle_class: open ? 'car' : vclass, price, kind: open ? 'open' : 'service',
    status: 'pending', expires_at: new Date(Date.now() + GIFT_VALID_DAYS * 864e5).toISOString(),
  }).select('id').single()
  if (error || !gift) return NextResponse.json({ error: 'Σφάλμα. Δοκίμασε ξανά.' }, { status: 500 })

  let customerSessionClientSecret: string | undefined
  if (customerId) {
    try {
      const cs = await stripe.customerSessions.create({
        customer: customerId,
        components: { payment_element: { enabled: true, features: {
          payment_method_redisplay: 'enabled', payment_method_allow_redisplay_filters: ['always', 'limited', 'unspecified'],
          payment_method_save: 'disabled', payment_method_remove: 'enabled',
        } } },
      })
      customerSessionClientSecret = cs.client_secret
    } catch { /* χωρίς αποθηκευμένες */ }
  }

  const pi = await stripe.paymentIntents.create({
    amount: Math.round(price * 100), currency: 'eur', payment_method_types: ['card'],
    ...(customerId ? { customer: customerId } : {}),
    description: `Washio · Δώρο ${serviceName} · ${loc?.name || 'όποιο πλυντήριο'}`.slice(0, 200),
    // locationId κενό: το fulfill κρατήσεων το αγνοεί · app=washio: τα webhooks του WithinSuccess το αγνοούν.
    metadata: { app: 'washio', kind: 'gift', giftId: gift.id, locationId: '', giftLocationId: svc?.location_id || 'open', userId: user.id, price: String(price) },
  })
  await admin.from('gifts').update({ payment_intent_id: pi.id }).eq('id', gift.id)
  return NextResponse.json({ clientSecret: pi.client_secret, customerSessionClientSecret, giftId: gift.id, price, serviceName, location: loc?.name || '' })
}

// GET ?l=<locationId>&s=<serviceId>&v=car|suv → προεπισκόπηση (όνομα, τιμή) για τη σελίδα δώρου.
export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  if (sp.get('open') === '1') {
    return NextResponse.json({ serviceName: OPEN_GIFT_NAME, price: OPEN_GIFT_PRICE, location: 'Σε όποιο πλυντήριο θέλει', address: '', photo: null, vehicleClass: 'car', validDays: GIFT_VALID_DAYS, open: true })
  }
  const vclass: 'car' | 'suv' = sp.get('v') === 'suv' ? 'suv' : 'car'
  const { data: svc } = await admin.from('services')
    .select('id, name, price, price_suv, is_range, is_active, location_id, locations(name, address, is_active, photos)')
    .eq('id', String(sp.get('s') || '')).eq('location_id', String(sp.get('l') || '')).maybeSingle()
  const loc = (svc?.locations as { name?: string; address?: string; is_active?: boolean; photos?: string[] } | null) || null
  if (!svc || !svc.is_active || !loc?.is_active) return NextResponse.json({ error: 'Η υπηρεσία δεν είναι διαθέσιμη' }, { status: 404 })
  const price = giftPriceOf(svc as { price: number; price_suv: number | null; is_range: boolean }, vclass)
  if (!price) return NextResponse.json({ error: 'Αυτή η υπηρεσία δεν έχει σταθερή τιμή — διάλεξε άλλη για δώρο' }, { status: 400 })
  return NextResponse.json({ serviceName: svc.name, price, location: loc.name || '', address: loc.address || '', photo: (loc.photos || [])[0] || null, vehicleClass: vclass, validDays: GIFT_VALID_DAYS })
}
