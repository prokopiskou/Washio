import { NextRequest, NextResponse } from 'next/server'
import { webhookKeyDiag } from '@/lib/viva'
import { fulfillVivaOrder, getVivaOrder } from '@/lib/viva-fulfill'
import { createClient } from '@supabase/supabase-js'

// ============================================================
// Viva webhooks (Settings → API Access → Webhooks): URL https://www.washio.gr/api/webhooks/viva
//   GET  → επαλήθευση URL από τη Viva: επιστρέφουμε { Key } (api/messages/config/token).
//   POST → 1796 Transaction Payment Created: επαλήθευση στη Viva + κράτηση (idempotent).
//          1797 Transaction Reversal Created: επιστροφή χρημάτων → ενημέρωση κράτησης.
// Το σώμα του webhook ΔΕΝ το εμπιστευόμαστε: ξαναρωτάμε τη Viva (lib/viva-fulfill).
// Πάντα 2xx όταν το χειριστήκαμε (αλλιώς η Viva ξαναδοκιμάζει 24 φορές).
// ============================================================

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET() {
  const d = await webhookKeyDiag()
  // Διάγνωση χωρίς μυστικά: ποια env λείπουν / τι κωδικό έδωσε η Viva (401 = λάθος Merchant ID / API Key).
  if (!d.key) return NextResponse.json({ error: 'no key', env: d.env, has: d.has, vivaStatus: d.vivaStatus, oauthStatus: d.oauthStatus }, { status: 500, headers: { 'Cache-Control': 'no-store' } })
  return NextResponse.json({ Key: d.key }, { headers: { 'Cache-Control': 'no-store' } })
}
export const dynamic = 'force-dynamic'

type VivaEvent = { EventTypeId?: number; EventData?: { OrderCode?: number | string; TransactionId?: string; Amount?: number; ParentId?: string | null } }

export async function POST(req: NextRequest) {
  const ev = await req.json().catch(() => ({})) as VivaEvent
  const d = ev.EventData || {}
  const orderCode = d.OrderCode != null ? String(d.OrderCode) : ''

  if (ev.EventTypeId === 1796 && orderCode && d.TransactionId) {
    const order = await getVivaOrder(orderCode)
    if (!order) return NextResponse.json({ ok: true, ignored: 'not ours' }) // π.χ. πληρωμή από άλλη πηγή
    const r = await fulfillVivaOrder(orderCode, d.TransactionId)
    // Σφάλμα βάσης → 500 ώστε η Viva να ξαναδοκιμάσει· όλα τα άλλα 200.
    if (!r.ok && r.pending && r.reason?.includes('fulfill')) return NextResponse.json({ ok: false }, { status: 500 })
    return NextResponse.json({ ok: true, result: r })
  }

  if (ev.EventTypeId === 1797 && orderCode) {
    // Επιστροφή (από εμάς ή από το Viva banking): σημειώνουμε την κράτηση. Το ποσό/καθεστώς το
    // γράφει ήδη η ακύρωση· εδώ καλύπτουμε επιστροφές που έγιναν απευθείας από τη Viva.
    const { data: b } = await db.from('bookings').select('id, total_amount, coupon_amount, refund_amount, stripe_payment_status')
      .eq('stripe_payment_intent_id', `viva_${orderCode}`).maybeSingle()
    if (b && !['refunded', 'partially_refunded'].includes(String(b.stripe_payment_status))) {
      const paid = Math.max(0, (Number(b.total_amount) || 0) - (Number(b.coupon_amount) || 0))
      const amt = Math.abs(Number(d.Amount) || 0)
      await db.from('bookings').update({
        refund_amount: amt,
        stripe_payment_status: amt >= paid ? 'refunded' : 'partially_refunded',
      }).eq('id', b.id)
    }
    return NextResponse.json({ ok: true })
  }

  return NextResponse.json({ ok: true })
}
