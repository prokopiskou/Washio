// Viva: επαλήθευση πληρωμής (server-side) → δημιουργία κράτησης (lib/fulfill-intent → fulfillBooking).
// Καλείται από: /api/payments/viva/confirm (Success URL), /api/webhooks/viva, /api/bookings/by-intent (αυτο-ίαση).
// ΠΟΤΕ εμπιστοσύνη σε ό,τι έρχεται από URL/webhook: ξαναρωτάμε τη Viva για τη συναλλαγή και
// ελέγχουμε status = F (ολοκληρωμένη), ίδιο orderCode, ίδιο ποσό με αυτό που δημιουργήσαμε.
import { createClient } from '@supabase/supabase-js'
import { getTransaction, refund, VIVA_PREFIX } from '@/lib/viva'
import { fulfillBooking } from '@/lib/fulfill-intent'
import { alertCritical } from '@/lib/alert'

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export type VivaOrderRow = {
  order_code: string; kind: string; user_id: string | null; booking_ref: string | null
  amount_cents: number; meta: Record<string, string>; ret: string | null
  status: string; transaction_id: string | null
}

export async function getVivaOrder(orderCode: string): Promise<VivaOrderRow | null> {
  if (!/^\d{10,20}$/.test(orderCode)) return null
  const { data } = await db.from('viva_orders').select('*').eq('order_code', orderCode).maybeSingle()
  return (data as VivaOrderRow) || null
}

export async function fulfillVivaOrder(orderCode: string, transactionId?: string | null): Promise<{ ok: boolean; pending?: boolean; bookingRef?: string | null; ret?: string | null; reason?: string }> {
  const row = await getVivaOrder(orderCode)
  if (!row) return { ok: false, reason: 'unknown order' }
  const txId = transactionId || row.transaction_id
  if (!txId) return { ok: false, pending: true, reason: 'no transaction yet' }

  const tx = await getTransaction(txId)
  if (!tx.ok) return { ok: false, pending: true, reason: 'transaction lookup failed' }
  if (tx.orderCode !== orderCode) {
    await alertCritical('Viva: συναλλαγή άλλης παραγγελίας', `order ${orderCode} ≠ tx.order ${tx.orderCode} (tx ${txId})`)
    return { ok: false, reason: 'order mismatch' }
  }
  if (tx.statusId !== 'F') return { ok: false, pending: tx.statusId === 'A', reason: `status ${tx.statusId}` }
  if (tx.amountCents !== row.amount_cents) {
    await alertCritical('Viva: διαφορά ποσού', `order ${orderCode}: αναμενόταν ${row.amount_cents}¢, πληρώθηκαν ${tx.amountCents}¢`)
    return { ok: false, reason: 'amount mismatch' }
  }

  if (row.status !== 'paid' || row.transaction_id !== txId) {
    await db.from('viva_orders').update({ status: 'paid', transaction_id: txId, paid_at: new Date().toISOString() }).eq('order_code', orderCode)
  }

  if (row.kind !== 'booking') return { ok: true, bookingRef: null, ret: row.ret }

  const r = await fulfillBooking({
    id: VIVA_PREFIX + orderCode,
    metadata: row.meta || {},
    refund: () => refund(txId, row.amount_cents),
    cardFp: async () => tx.cardFp || null,
  })
  if (r.status >= 500) return { ok: false, pending: true, reason: String(r.body?.error || 'fulfill error') }
  if (r.body?.slotFull) return { ok: false, reason: 'slot full (refunded)' }
  return { ok: true, bookingRef: row.booking_ref, ret: row.ret }
}
