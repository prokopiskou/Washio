import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { ipFrom, isThrottled } from '@/lib/throttle'
import { sizeOfModel } from '@/lib/car-models'
import { alertCritical } from '@/lib/alert'
import { bookWithPack } from '@/lib/pack-book'
import { guardIdentity } from '@/lib/booking-guard'

// ============================================================
// Ραντεβού «Από πακέτο» (πλυντήρια με ραντεβού, π.χ. AS Wash). Καμία πληρωμή — το πλύσιμο
// είναι προπληρωμένο. Έλεγχοι + κράτηση + ειδοποιήσεις: lib/pack-book (κοινό με την αγορά
// πακέτου μέσα στο checkout). Το πλύσιμο αφαιρείται στο σκανάρισμα ή στο «Δεν ήρθε».
// POST { purchaseId, serviceId, locationId, slotDate, slotStartTime, carPlate, vehicleType, carModel, isTaxi }
// ============================================================

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function POST(req: NextRequest) {
  try {
    const body = await req.json().catch(() => ({})) as Record<string, unknown>
    const carModel = String(body.carModel || '').replace(/[<>]/g, '').trim().slice(0, 60)
    const slotDate = String(body.slotDate || '')

    const sb = await createServerClient()
    const { data: { user } } = await sb.auth.getUser()
    if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
    if (await isThrottled('pack:u:' + user.id, 10, 60 * 60 * 1000) || await isThrottled('pack:ip:' + ipFrom(req), 30, 60 * 60 * 1000)) {
      return NextResponse.json({ error: 'Πολλές κρατήσεις σε λίγο χρόνο. Δοκίμασε αργότερα.' }, { status: 429 })
    }
    const idGuard = await guardIdentity(admin, user, { deviceId: (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null, ip: ipFrom(req) || null })
    if (!idGuard.ok) return NextResponse.json({ error: idGuard.error }, { status: idGuard.status })
    if (!body.purchaseId || !body.serviceId || !body.locationId || !/^\d{4}-\d{2}-\d{2}$/.test(slotDate) || !body.slotStartTime) {
      return NextResponse.json({ error: 'Λείπουν στοιχεία κράτησης' }, { status: 400 })
    }
    const r = await bookWithPack(admin, {
      userId: user.id, userEmail: user.email || null, purchaseId: String(body.purchaseId),
      serviceId: String(body.serviceId), locationId: String(body.locationId), slotDate, slotStartTime: String(body.slotStartTime),
      carPlate: String(body.carPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12),
      vehicleType: sizeOfModel(carModel) || String(body.vehicleType || ''), carModel, isTaxi: body.isTaxi === true,
      deviceId: (req.cookies.get('ws_dev')?.value || '').slice(0, 64) || null, clientIp: ipFrom(req) || null,
    })
    if (!r.ok) return NextResponse.json({ error: r.error }, { status: r.status })
    return NextResponse.json({ ok: true, ref: r.ref, checkin: r.checkin, left: r.left, pack: r.packName })
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : 'Σφάλμα'
    await alertCritical('Αποτυχία κράτησης από πακέτο', msg)
    return NextResponse.json({ error: 'Σφάλμα. Δοκίμασε ξανά.' }, { status: 500 })
  }
}
