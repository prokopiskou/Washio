// Πακέτα πλυσιμάτων (τούνελ, χωρίς ραντεβού) — server-only. Πίνακες: supabase/tunnel_packs.sql
// Αγορά: PaymentIntent με metadata.kind='pack' → fulfillPackIntent (webhook + αυτο-ίαση από τη σελίδα).
// Χρήση: redeemPackWash → κράτηση για ΤΩΡΑ με κανονικό QR (stripe_payment_status='pack').
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { athensToday } from '@/lib/time'
import { checkinCode } from '@/lib/checkin'
import { DOW_LABEL } from '@/lib/pack-booking'
import { bookWithPack } from '@/lib/pack-book'
import { alertCritical } from '@/lib/alert'

export type PackRow = {
  id: string; location_id: string; service_id: string; name: string
  washes: number; price: number; valid_days: number; is_active: boolean; sort_order: number
}

export function athensHHMM(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', minute: '2-digit', hour12: false }).format(d)
}

export type PackFulfill = { ok: boolean; purchaseId?: string; error?: string; booking?: { ok: boolean; ref?: string; checkin?: string; error?: string; slotFull?: boolean } }

/** Αγορά πακέτου + (αν αγοράστηκε ΜΕΣΑ στο checkout ραντεβού: metadata.bRef…) αυτόματη κράτηση της ώρας από το πακέτο. */
export async function fulfillPackIntent(admin: SupabaseClient, intent: Stripe.PaymentIntent): Promise<PackFulfill> {
  const r: PackFulfill = await fulfillPackPurchase(admin, intent)
  const m = intent.metadata || {}
  if (!r.ok || !r.purchaseId || !m.bRef) return r
  const b = await bookWithPack(admin, {
    userId: m.userId, userEmail: m.userEmail || null, purchaseId: r.purchaseId,
    serviceId: m.bSvc || '', locationId: m.packLocationId || '', slotDate: m.bDate || '', slotStartTime: m.bTime || '',
    carPlate: m.bPlate || '', vehicleType: m.bVeh || '', carModel: m.bModel || '', isTaxi: m.bTaxi === '1',
    bookingRef: m.bRef, deviceId: m.bDev || null, clientIp: m.bIp || null,
  })
  r.booking = b.ok ? { ok: true, ref: b.ref, checkin: b.checkin } : { ok: false, error: b.error, slotFull: !!b.slotFull }
  if (!b.ok && !b.slotFull) await alertCritical('Πακέτο από checkout: η ώρα δεν κλείστηκε', `${m.bRef} · ${b.error}`)
  return r
}

/** Δημιουργεί την αγορά από επιτυχημένο intent. Idempotent (unique payment_intent_id). */
async function fulfillPackPurchase(admin: SupabaseClient, intent: Stripe.PaymentIntent): Promise<PackFulfill> {
  const m = intent.metadata || {}
  if (m.kind !== 'pack') return { ok: false, error: 'not a pack' }
  if (intent.status !== 'succeeded') return { ok: false, error: 'not paid' }
  const { data: existing } = await admin.from('pack_purchases').select('id').eq('payment_intent_id', intent.id).maybeSingle()
  if (existing) return { ok: true, purchaseId: existing.id as string }

  const { data: pack } = await admin.from('wash_packs').select('*').eq('id', m.packId).maybeSingle()
  if (!pack) return { ok: false, error: 'pack missing' }
  const p = pack as PackRow
  const price = Number(m.price) || Number(p.price)
  const { data: loc } = await admin.from('locations').select('commission_rate').eq('id', p.location_id).maybeSingle()
  const rate = Number(loc?.commission_rate ?? 10)
  const expires = new Date(Date.now() + (Number(p.valid_days) || 180) * 864e5).toISOString()

  const { data: ins, error } = await admin.from('pack_purchases').insert({
    user_id: m.userId, pack_id: p.id, location_id: p.location_id, service_id: p.service_id,
    name: p.name, washes_total: p.washes, washes_left: p.washes, price,
    platform_fee: +(price * rate / 100).toFixed(2), expires_at: expires,
    payment_intent_id: intent.id, status: 'active',
    // Πλυντήρια με ραντεβού: κατηγορία οχήματος (ΙΧ/SUV) + επιτρεπτές ημέρες (π.χ. Δευτ–Πέμ).
    vehicle_class: (p as PackRow & { vehicle_class?: string }).vehicle_class || 'any',
    allowed_dows: (p as PackRow & { allowed_dows?: number[] | null }).allowed_dows ?? null,
  }).select('id').single()
  if (error) {
    if ((error as { code?: string }).code === '23505') {
      const { data: again } = await admin.from('pack_purchases').select('id').eq('payment_intent_id', intent.id).maybeSingle()
      return { ok: true, purchaseId: again?.id as string }
    }
    return { ok: false, error: error.message }
  }
  // Email επιβεβαίωσης αγοράς (μόνο στη ΝΕΑ αγορά — idempotent από το unique insert). Best-effort.
  try { await sendPackEmail(admin, { userEmail: m.userEmail || null, pack: p, price, expires, locationId: p.location_id }) } catch { /* ignore */ }
  return { ok: true, purchaseId: ins.id as string }
}

async function sendPackEmail(admin: SupabaseClient, a: { userEmail: string | null; pack: PackRow & { vehicle_class?: string; allowed_dows?: number[] | null }; price: number; expires: string; locationId: string }) {
  if (!a.userEmail || !process.env.RESEND_API_KEY) return
  const { data: loc } = await admin.from('locations').select('name, is_tunnel').eq('id', a.locationId).maybeSingle()
  const suv = a.pack.vehicle_class === 'suv'
  const days = a.pack.allowed_dows && a.pack.allowed_dows.length ? DOW_LABEL(a.pack.allowed_dows) : ''
  const until = new Intl.DateTimeFormat('el-GR', { timeZone: 'Europe/Athens', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(a.expires))
  const how = loc?.is_tunnel
    ? 'Έλα όποτε θες: «Τα πακέτα μου» → «Χρησιμοποίησε» → δείξε το QR στην είσοδο.'
    : 'Κλείσε ώρα από την εφαρμογή όπως πάντα και στην πληρωμή διάλεξε «Από το πακέτο». Στο πλυντήριο δεν πληρώνεις τίποτα.'
  const rows = [
    ['Πλυντήριο', loc?.name || ''], ['Πακέτο', a.pack.name], ['Πλυσίματα', String(a.pack.washes)],
    ['Όχημα', suv ? 'SUV (καλύπτει και ΙΧ)' : a.pack.vehicle_class === 'car' ? 'ΙΧ' : 'Όλα'],
    ...(days ? [['Ημέρες', days]] : []), ['Ισχύει έως', until], ['Πληρώθηκε', `${a.price.toFixed(2).replace('.', ',')}€`],
  ].map(([k, v]) => `<tr><td style="color:#999;padding:6px 0;border-bottom:1px solid #EFEFEF">${k}</td><td style="color:#10182A;font-weight:600;text-align:right;padding:6px 0;border-bottom:1px solid #EFEFEF">${v}</td></tr>`).join('')
  const { Resend } = await import('resend')
  await new Resend(process.env.RESEND_API_KEY).emails.send({
    from: 'Washio <noreply@washio.gr>', to: a.userEmail,
    subject: `✓ Το πακέτο σου είναι ενεργό — ${a.pack.name}`,
    html: `<div style="font-family:-apple-system,sans-serif;max-width:480px;margin:0 auto">
      <div style="background:#10182A;padding:28px;text-align:center;border-radius:16px 16px 0 0"><h1 style="color:#fff;font-size:22px;margin:0">washio</h1></div>
      <div style="padding:28px;border:1px solid #F0F0F0;border-top:none;border-radius:0 0 16px 16px">
        <h2 style="font-size:18px;color:#10182A;margin:0 0 16px">Το πακέτο σου είναι ενεργό${suv ? ' (SUV)' : ''}</h2>
        <table style="width:100%;font-size:13px;border-collapse:collapse;margin-bottom:18px">${rows}</table>
        <p style="font-size:13px;color:#333;line-height:1.6;margin:0 0 18px">${how}</p>
        <a href="https://washio.gr/profile/packs" style="display:block;background:#10182A;color:#fff;text-align:center;padding:14px;border-radius:12px;text-decoration:none;font-size:14px">Τα πακέτα μου →</a>
      </div></div>`,
  })
}

type Redeemed = { ok: true; bookingId: string; ref: string; checkin: string; left: number; reused: boolean } | { ok: false; error: string; status: number }

/** 1 πλύσιμο από πακέτο → κράτηση για σήμερα/τώρα. Αν υπάρχει ήδη ανοιχτή (μη σκαναρισμένη) σημερινή → την ξαναδίνει. */
export async function redeemPackWash(admin: SupabaseClient, userId: string, purchaseId: string, carPlate?: string): Promise<Redeemed> {
  const { data: pu } = await admin.from('pack_purchases').select('*').eq('id', purchaseId).eq('user_id', userId).maybeSingle()
  if (!pu) return { ok: false, error: 'Το πακέτο δεν βρέθηκε', status: 404 }
  if (pu.status !== 'active') return { ok: false, error: 'Το πακέτο δεν είναι ενεργό', status: 409 }
  if (Date.parse(pu.expires_at) < Date.now()) return { ok: false, error: 'Το πακέτο έληξε', status: 409 }
  // «Χρησιμοποίησε τώρα» μόνο σε τούνελ. Πλυντήρια με ραντεβού → κράτηση «Από πακέτο» (api/bookings/create-pack).
  const { data: tl } = await admin.from('locations').select('is_tunnel').eq('id', pu.location_id).maybeSingle()
  if (tl && tl.is_tunnel === false) return { ok: false, error: 'Σε αυτό το πλυντήριο κλείνεις ραντεβού από την εφαρμογή.', status: 409 }

  const today = athensToday()
  // Ήδη πάτησε «Χρησιμοποίησε» σήμερα και δεν σκαναρίστηκε ακόμα → ίδιο QR, χωρίς νέα χρέωση πλυσίματος.
  const { data: reds } = await admin.from('pack_redemptions').select('booking_id').eq('purchase_id', purchaseId).order('created_at', { ascending: false }).limit(3)
  const ids = (reds || []).map(r => r.booking_id).filter(Boolean)
  if (ids.length) {
    const { data: open } = await admin.from('bookings').select('id, booking_ref, checked_in_at, status, slot_date')
      .in('id', ids).eq('slot_date', today).is('checked_in_at', null).neq('status', 'cancelled').limit(1)
    const o = open?.[0]
    if (o) return { ok: true, bookingId: o.id, ref: o.booking_ref, checkin: checkinCode(o.booking_ref), left: pu.washes_left, reused: true }
  }

  if (pu.washes_left <= 0) return { ok: false, error: 'Δεν έχουν μείνει πλυσίματα στο πακέτο', status: 409 }
  // ΔΕΝ αφαιρείται πλύσιμο εδώ — μόνο όταν το πλυντήριο σκανάρει το QR (consumePackWash στο check-in).

  const perWash = +(Number(pu.price) / Number(pu.washes_total)).toFixed(2)
  const bookingRef = 'WS-' + Math.random().toString(16).slice(2, 10).toUpperCase()
  const { data: b, error } = await admin.from('bookings').insert({
    booking_ref: bookingRef, user_id: userId, location_id: pu.location_id, service_id: pu.service_id,
    slot_id: null, slot_date: today, slot_start_time: athensHHMM(), duration_minutes: 15,
    source: 'platform', car_plate: (carPlate || '').toUpperCase().replace(/[^A-ZΑ-Ω0-9 \-]/g, '').slice(0, 12) || null,
    total_amount: perWash, service_price: perWash, addons: [], coupon_amount: 0,
    platform_fee: 0, // η προμήθεια χρεώθηκε στην αγορά του πακέτου
    stripe_payment_intent_id: null, stripe_payment_status: 'pack', paid_at: new Date().toISOString(), status: 'confirmed',
  }).select('id').single()
  if (error || !b) {
    return { ok: false, error: error?.message || 'Σφάλμα', status: 500 }
  }
  await admin.from('pack_redemptions').insert({ purchase_id: purchaseId, booking_id: b.id })
  return { ok: true, bookingId: b.id, ref: bookingRef, checkin: checkinCode(bookingRef), left: pu.washes_left, reused: false }
}

/** Check-in κράτησης πακέτου → αφαιρεί 1 πλύσιμο (μία φορά). */
export async function consumePackWash(admin: SupabaseClient, bookingId: string): Promise<number | null> {
  const { data: r } = await admin.from('pack_redemptions').select('id, purchase_id, consumed_at').eq('booking_id', bookingId).maybeSingle()
  if (!r || r.consumed_at) return null
  const { data: mark } = await admin.from('pack_redemptions').update({ consumed_at: new Date().toISOString() }).eq('id', r.id).is('consumed_at', null).select('id')
  if (!mark || mark.length === 0) return null
  for (let i = 0; i < 3; i++) {
    const { data: pu } = await admin.from('pack_purchases').select('washes_left').eq('id', r.purchase_id).maybeSingle()
    if (!pu) return null
    const next = Math.max(0, Number(pu.washes_left) - 1)
    const { data: ok } = await admin.from('pack_purchases').update({ washes_left: next }).eq('id', r.purchase_id).eq('washes_left', pu.washes_left).select('id')
    if (ok && ok.length) return next
  }
  return null
}

/** Ακύρωση πλυσίματος πακέτου: αν είχε σκαναριστεί, το πλύσιμο επιστρέφει στο πακέτο. */
export async function restorePackWash(admin: SupabaseClient, bookingId: string): Promise<void> {
  const { data: r } = await admin.from('pack_redemptions').select('purchase_id, consumed_at').eq('booking_id', bookingId).maybeSingle()
  if (!r) return
  if (r.consumed_at) {
    const { data: pu } = await admin.from('pack_purchases').select('washes_left, washes_total').eq('id', r.purchase_id).maybeSingle()
    if (pu) await admin.from('pack_purchases').update({ washes_left: Math.min(pu.washes_total, pu.washes_left + 1) }).eq('id', r.purchase_id)
  }
  await admin.from('pack_redemptions').delete().eq('booking_id', bookingId)
}
