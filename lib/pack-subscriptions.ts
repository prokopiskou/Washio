// Μηνιαίες συνδρομές πλυσιμάτων (Stripe subscriptions) πάνω στα πακέτα (wash_packs.recurring = 'month').
// invoice.paid → νέο pack_purchase για την περίοδο (τα αχρησιμοποίητα του προηγούμενου μήνα λήγουν).
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'

export const periodEndOf = (sub: Stripe.Subscription): number | null => {
  const s = sub as unknown as { current_period_end?: number; items?: { data?: { current_period_end?: number }[] } }
  return s.current_period_end ?? s.items?.data?.[0]?.current_period_end ?? null
}

/** Συγχρονισμός κατάστασης συνδρομής (created/updated/deleted). */
export async function syncPackSubscription(admin: SupabaseClient, sub: Stripe.Subscription) {
  const m = sub.metadata || {}
  if (m.kind !== 'pack_sub') return
  const end = periodEndOf(sub)
  const row = {
    user_id: m.userId, pack_id: m.packId, location_id: m.locationId,
    stripe_subscription_id: sub.id, stripe_customer_id: typeof sub.customer === 'string' ? sub.customer : sub.customer?.id,
    status: sub.status, cancel_at_period_end: !!sub.cancel_at_period_end,
    current_period_end: end ? new Date(end * 1000).toISOString() : null,
    price: Number(m.price) || 0, updated_at: new Date().toISOString(),
  }
  await admin.from('pack_subscriptions').upsert(row, { onConflict: 'stripe_subscription_id' })
}

/** Πληρωμένος μήνας συνδρομής → πλυσίματα του μήνα. Idempotent ανά invoice. */
export async function fulfillPackSubscriptionInvoice(admin: SupabaseClient, stripe: Stripe, invoice: Stripe.Invoice): Promise<{ ok: boolean; error?: string }> {
  const inv = invoice as unknown as { id: string; amount_paid: number; parent?: { subscription_details?: { subscription?: string | { id: string } } }; subscription?: string | { id: string } }
  const subRef = inv.parent?.subscription_details?.subscription ?? inv.subscription
  const subId = typeof subRef === 'string' ? subRef : subRef?.id
  if (!subId) return { ok: false, error: 'no subscription' }
  const sub = await stripe.subscriptions.retrieve(subId)
  const m = sub.metadata || {}
  if (m.kind !== 'pack_sub') return { ok: false, error: 'not a pack subscription' }
  await syncPackSubscription(admin, sub)

  const { data: existing } = await admin.from('pack_purchases').select('id').eq('payment_intent_id', inv.id).maybeSingle()
  if (existing) return { ok: true }
  const { data: pack } = await admin.from('wash_packs').select('*').eq('id', m.packId).maybeSingle()
  if (!pack) return { ok: false, error: 'pack missing' }
  const { data: subRow } = await admin.from('pack_subscriptions').select('id').eq('stripe_subscription_id', sub.id).maybeSingle()
  const { data: loc } = await admin.from('locations').select('commission_rate').eq('id', pack.location_id).maybeSingle()
  const rate = Number(loc?.commission_rate ?? 10)
  const price = (Number(inv.amount_paid) || 0) / 100 || Number(pack.price)
  const end = periodEndOf(sub)
  // Τα πλυσίματα του μήνα ισχύουν ως το τέλος της περιόδου (+1 μέρα ανοχή για ραντεβού της τελευταίας μέρας).
  const expires = new Date(((end ?? Math.floor(Date.now() / 1000) + 31 * 86400) + 86400) * 1000).toISOString()
  const { error } = await admin.from('pack_purchases').insert({
    user_id: m.userId, pack_id: pack.id, location_id: pack.location_id, service_id: pack.service_id,
    name: pack.name, washes_total: pack.washes, washes_left: pack.washes, price,
    platform_fee: +(price * rate / 100).toFixed(2), expires_at: expires,
    payment_intent_id: inv.id, status: 'active',
    vehicle_class: pack.vehicle_class || 'any', allowed_dows: pack.allowed_dows ?? null,
    subscription_id: subRow?.id ?? null,
  })
  if (error && (error as { code?: string }).code !== '23505') return { ok: false, error: error.message }
  return { ok: true }
}
