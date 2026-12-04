import { NextRequest, NextResponse } from 'next/server'
import { fulfillVivaOrder, getVivaOrder } from '@/lib/viva-fulfill'

// Success URL (/pay/viva/ok?s=&t=) → επαλήθευση στη Viva + δημιουργία κράτησης (idempotent).
// Επιστρέφει πού να πάει ο πελάτης. Τα s/t δεν αρκούν μόνα τους: ελέγχονται απευθείας στη Viva.
export async function GET(req: NextRequest) {
  const s = (req.nextUrl.searchParams.get('s') || '').trim()
  const t = (req.nextUrl.searchParams.get('t') || '').trim()
  const order = await getVivaOrder(s)
  if (!order) return NextResponse.json({ error: 'unknown order' }, { status: 404 })

  const r = await fulfillVivaOrder(s, t || null)
  const q = new URLSearchParams(order.ret || '')
  q.set('payment_intent', `viva_${s}`)
  // Επαληθευμένη → το ref μπαίνει στο URL (εμφανίζεται αμέσως). Σε εκκρεμότητα (π.χ. η τράπεζα αργεί)
  // χωρίς ref: η σελίδα επιβεβαίωσης ρωτά το by-intent μέχρι να γραφτεί η κράτηση.
  if (r.ok) {
    q.set('ref', order.booking_ref || '')
    return NextResponse.json({ ok: true, next: `/booking/confirmed?${q}` })
  }
  if (r.pending) return NextResponse.json({ ok: false, pending: true, next: `/booking/confirmed?${q}` })
  return NextResponse.json({ ok: false, reason: r.reason })
}
