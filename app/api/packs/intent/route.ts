import { NextRequest, NextResponse } from 'next/server'
import Stripe from 'stripe'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { alertCritical } from '@/lib/alert'
import { checkSlotAvailability } from '@/lib/availability-server'
import { sizeOfModel } from '@/lib/car-models'
import { ipFrom } from '@/lib/throttle'
import { checkinCode } from '@/lib/checkin'
import { packMismatch } from '@/lib/pack-booking'

// POST { packId } → PaymentIntent (kind=pack). Η τιμή ΜΟΝΟ από τη βάση.
const stripe = new Stripe(process.env.STRIPE_SECRET_KEY!)
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function POST(req: NextRequest) {
  try {
    const { packId, book } = await req.json().catch(() => ({})) as { packId?: string; book?: Record<string, unknown> }
    const sb = await createServerClient()
    const { data: { user } } = await sb.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })

    const { data: pack } = await admin.from('wash_packs').select('id, name, washes, price, location_id, service_id, is_active, valid_days, vehicle_class, allowed_dows, locations(name)')
      .eq('id', String(packId || '')).maybeSingle()
    if (!pack || !pack.is_active) return NextResponse.json({ error: 'Το πακέτο δεν είναι διαθέσιμο' }, { status: 404 })

    // Αγορά ΜΕΣΑ στο checkout ραντεβού: το πρώτο πλύσιμο του πακέτου κλείνει ΑΥΤΗ την ώρα (μία πληρωμή).
    // Έλεγχος ΠΡΙΝ την πληρωμή: ίδιο πλυντήριο/υπηρεσία, ΙΧ/SUV, ημέρες, ελεύθερη ώρα.
    let bookMeta: Record<string, string> = {}
    let bookRef = ''
    if (book && typeof book === 'object') {
      const carModel = String(book.carModel || '').replace(/[<>]/g, '').trim().slice(0, 60)
      const vehicleType = sizeOfModel(carModel) || String(book.vehicleType || '')
      const slotDate = String(book.slotDate || ''), slotStartTime = String(book.slotStartTime || '').slice(0, 8)
      const serviceId = String(book.serviceId || '')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(slotDate) || !slotStartTime || serviceId !== pack.service_id || String(book.locationId || '') !== pack.location_id) {
        return NextResponse.json({ error: 'Το πακέτο δεν αφορά αυτό το πλύσιμο' }, { status: 400 })
      }
      const why = packMismatch({
        vehicleClass: (['car', 'suv'].includes(String(pack.vehicle_class)) ? pack.vehicle_class : 'any') as 'car' | 'suv' | 'any',
        dows: (pack.allowed_dows as number[] | null) || null,
        expiresAt: new Date(Date.now() + (Number(pack.valid_days) || 90) * 864e5).toISOString(),
        available: Number(pack.washes), serviceId: String(pack.service_id), locationId: String(pack.location_id),
      }, { locationId: pack.location_id, serviceId, slotDate, vehicleType })
      if (why) return NextResponse.json({ error: why.replace('Το πακέτο σου', 'Αυτό το πακέτο') }, { status: 409 })
      const av = await checkSlotAvailability(admin, { locationId: pack.location_id, serviceId, slotDate, slotStartTime })
      if (!av.ok) return NextResponse.json({ error: av.error || 'Η ώρα δεν είναι πλέον διαθέσιμη' }, { status: 409 })
      bookRef = 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()
      bookMeta = {
        bRef: bookRef, bSvc: serviceId, bDate: slotDate, bTime: slotStartTime,
        bPlate: String(book.carPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12),
        bVeh: vehicleType.slice(0, 20), bModel: carModel, bTaxi: book.isTaxi === true ? '1' : '',
        bDev: (req.cookies.get('ws_dev')?.value || '').slice(0, 64), bIp: ipFrom(req) || '',
      }
    }

    // Stripe customer (για αποθηκευμένες κάρτες) — best-effort.
    let customerId: string | undefined
    try {
      if (user.email) {
        const ex = await stripe.customers.list({ email: user.email, limit: 100 })
        customerId = ex.data.find(c => c.metadata?.supabaseUserId === user.id)?.id
      }
      if (!customerId) customerId = (await stripe.customers.create({ email: user.email || undefined, metadata: { supabaseUserId: user.id } })).id
    } catch { customerId = undefined }
    // Αποθηκευμένες κάρτες (1-tap) — ίδιο με το checkout κράτησης (create-intent).
    let customerSessionClientSecret: string | undefined
    if (customerId) {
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
    }

    const price = Number(pack.price)
    const locName = (pack.locations as { name?: string } | null)?.name || ''
    const pi = await stripe.paymentIntents.create({
      amount: Math.round(price * 100),
      currency: 'eur',
      payment_method_types: ['card'],
      ...(customerId ? { customer: customerId } : {}),
      description: `Washio · ${pack.name} · ${locName}`.slice(0, 200),
      metadata: {
        kind: 'pack', packId: pack.id, locationId: '', // locationId κενό: το fulfill κρατήσεων το αγνοεί
        packLocationId: pack.location_id, userId: user.id, userEmail: user.email || '',
        price: price.toString(), washes: String(pack.washes), name: String(pack.name).slice(0, 100),
        ...bookMeta,
      },
    })
    return NextResponse.json({ clientSecret: pi.client_secret, customerSessionClientSecret, price, name: pack.name, location: locName,
      ...(bookRef ? { bookRef, checkin: checkinCode(bookRef) } : {}) })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Σφάλμα'
    await alertCritical('Αποτυχία πακέτου (intent)', msg)
    return NextResponse.json({ error: msg }, { status: 500 })
  }
}
