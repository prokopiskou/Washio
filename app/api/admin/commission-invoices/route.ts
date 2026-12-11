import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { isInternalEmail } from '@/lib/internal'
import { oxygen, ensureContact, vat24Id, OxygenError } from '@/lib/oxygen'
import { billingOwnerIds } from '@/lib/location-access'

// Τιμολόγιο προμήθειας Washio → πλυντήριο, μέσω Oxygen. Ένα ανά πλυντήριο ανά μήνα.
// Τιμολογείται ΟΛΗ η προμήθεια του μήνα (κάρτα + μετρητά) — το «εξόφληση» είναι μόνο ο τρόπος
// που τακτοποιήθηκε (πληρωμή από το πλυντήριο ή συμψηφισμός με εισπράξεις καρτών).
//  GET  ?month=YYYY-MM  → πλυντήρια με προμήθεια, ΑΦΜ, κατάσταση τιμολογίου
//  GET  ?check=1        → έλεγχος σύνδεσης Oxygen + ΦΠΑ / τρόποι πληρωμής / σειρές (για ρύθμιση)
//  POST { action:'issue', locationId, month, settlement: 'paid'|'offset', afm? }
//        → τιμολόγιο ΑΝΕΞΟΦΛΗΤΟ («Επί πιστώσει») + email PDF στο πλυντήριο με το ποσό προς πληρωμή.
//          settlement='offset' (π.χ. Pit Stop — του χρωστάμε) → εξοφλείται αμέσως με συμψηφισμό.
//          ΑΥΤΟΜΑΤΑ: αν οι εισπράξεις καρτών του μήνα καλύπτουν προμήθεια + ανεξόφλητα προηγούμενων μηνών → συμψηφισμός όλων, αποδίδουμε τη διαφορά.
//  POST { action:'pay', locationId, month } → Απόδειξη Είσπραξης έναντι του τιμολογίου (τράπεζα) + email επιβεβαίωσης.
// Ροή: κάθε αρχή μήνα «Έκδοση» για τον προηγούμενο μήνα (όλα τα πλυντήρια) · «Εξόφληση» όταν έρθουν τα χρήματα.
export const maxDuration = 60

const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const resend = new Resend(process.env.RESEND_API_KEY)
const VAT = 0.24
const MONTHS = ['Ιανουάριος', 'Φεβρουάριος', 'Μάρτιος', 'Απρίλιος', 'Μάιος', 'Ιούνιος', 'Ιούλιος', 'Αύγουστος', 'Σεπτέμβριος', 'Οκτώβριος', 'Νοέμβριος', 'Δεκέμβριος']
const MONTHS_GEN = ['Ιανουαρίου', 'Φεβρουαρίου', 'Μαρτίου', 'Απριλίου', 'Μαΐου', 'Ιουνίου', 'Ιουλίου', 'Αυγούστου', 'Σεπτεμβρίου', 'Οκτωβρίου', 'Νοεμβρίου', 'Δεκεμβρίου']

async function requireAdmin() {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  return user && isAdminEmail(user.email) ? user : null
}

const r2 = (n: number) => Math.round(n * 100) / 100
const eur = (n: number) => n.toFixed(2).replace('.', ',') + '€'
const esc = (s: string) => s.replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]!))
const athensToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())

function monthRange(month: string) {
  if (!/^\d{4}-\d{2}$/.test(month)) throw new Error('Λάθος μήνας')
  const [y, m] = month.split('-').map(Number)
  const end = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return { from: `${month}-01`, to: `${month}-${String(end).padStart(2, '0')}`, label: `${MONTHS[m - 1]} ${y}`, gen: `${MONTHS_GEN[m - 1]} ${y}` }
}

/** Κρατήσεις λογαριασμών της ομάδας που είναι ΠΡΑΓΜΑΤΙΚΕΣ (π.χ. πλύσιμο του Προκόπη με κάρτα) → μετράνε κανονικά.
 *  app_settings 'billing' = { include_refs: ['WS-…'] } */
async function billableInternalRefs(): Promise<Set<string>> {
  try {
    const { data } = await admin.from('app_settings').select('value').eq('key', 'billing').maybeSingle()
    const v = (data?.value || {}) as { include_refs?: string[] }
    return new Set((v.include_refs || []).map(String))
  } catch { return new Set() }
}

type BRow = { location_id: string; booking_ref: string | null; platform_fee: number | null; total_amount: number | null; coupon_amount: number | null; refund_amount: number | null; stripe_payment_status: string | null; profiles: { email?: string } | null }

/** Κρατήσεις μήνα που μετράνε στην εκκαθάριση: χωρίς ακυρώσεις / no-show / δοκιμές ομάδας. */
async function billableBookings(month: string, locationId?: string): Promise<BRow[]> {
  const { from, to } = monthRange(month)
  let q = admin.from('bookings')
    .select('location_id, booking_ref, platform_fee, total_amount, coupon_amount, refund_amount, stripe_payment_status, profiles(email)')
    .gte('slot_date', from).lte('slot_date', to)
    .not('status', 'in', '(cancelled,no_show)')
    .limit(10000)
  if (locationId) q = q.eq('location_id', locationId)
  const [{ data, error }, allow] = await Promise.all([q, billableInternalRefs()])
  if (error) throw new Error(error.message)
  return ((data || []) as unknown as BRow[]).filter(b => !isInternalEmail(b.profiles?.email) || (!!b.booking_ref && allow.has(b.booking_ref)))
}

/** Πωλήσεις ΠΑΚΕΤΩΝ & ΣΥΝΔΡΟΜΩΝ του μήνα (ημ/νία αγοράς / χρέωσης περιόδου, ώρα Αθήνας).
 *  Τα χρήματα είναι του πλυντηρίου (εισπράχθηκαν με κάρτα από Washio)· η προμήθεια = pack_purchases.platform_fee.
 *  Οι κρατήσεις «Από πακέτο» έχουν platform_fee 0 / stripe_payment_status 'pack' → δεν μετράνε διπλά.
 *  Εκτός: επιστροφές (status 'refunded') και λογαριασμοί ομάδας. */
type PRow = { location_id: string; price: number | null; platform_fee: number | null; status: string | null; user_id: string | null; created_at: string; payment_intent_id: string | null }
async function packSales(month: string, locationId?: string) {
  const { from, to } = monthRange(month)
  const athens = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date(iso))
  // Περιθώριο μίας μέρας (UTC vs Αθήνα) → φιλτράρισμα με ημερομηνία Αθήνας.
  const lo = new Date(Date.parse(from + 'T00:00:00Z') - 864e5).toISOString()
  const hi = new Date(Date.parse(to + 'T23:59:59Z') + 864e5).toISOString()
  let q = admin.from('pack_purchases').select('location_id, price, platform_fee, status, user_id, created_at, payment_intent_id')
    .gte('created_at', lo).lte('created_at', hi).limit(10000)
  if (locationId) q = q.eq('location_id', locationId)
  const { data, error } = await q
  if (error) throw new Error(error.message)
  const rows = ((data || []) as PRow[]).filter(p => { const d = athens(p.created_at); return d >= from && d <= to && p.status !== 'refunded' })
  const uids = [...new Set(rows.map(r => r.user_id).filter(Boolean) as string[])]
  const { data: profs } = uids.length ? await admin.from('profiles').select('id, email').in('id', uids) : { data: [] as { id: string; email: string | null }[] }
  const emailOf = new Map(((profs || []) as { id: string; email: string | null }[]).map(p => [p.id, p.email]))
  const out = new Map<string, { sales: number; fee: number; count: number; subs: number }>()
  for (const p of rows) {
    if (isInternalEmail(emailOf.get(p.user_id || '') || undefined)) continue
    const cur = out.get(p.location_id) || { sales: 0, fee: 0, count: 0, subs: 0 }
    cur.sales = r2(cur.sales + (Number(p.price) || 0))
    cur.fee = r2(cur.fee + (Number(p.platform_fee) || 0))
    cur.count += 1
    if (String(p.payment_intent_id || '').startsWith('in_')) cur.subs += 1   // συνδρομή: κλειδί = Stripe invoice id
    out.set(p.location_id, cur)
  }
  return out
}

/** Εισπράξεις καρτών μέσω Washio ανά πλυντήριο για τον μήνα (τις χρωστάμε στο πλυντήριο).
 *  ΠΟΣΟ ΠΟΥ ΧΡΕΩΘΗΚΕ ΣΤΗΝ ΚΑΡΤΑ = τιμή − κουπόνι (το κουπόνι το απορροφά το πλυντήριο· ίδιο με admin/Εκκαθαρίσεις).
 *  Επαληθευμένο 1–1 με το Stripe για τον Νοέμβριο 2026. Μερική επιστροφή → αφαιρείται. */
async function cardCollections(month: string, locationId?: string) {
  const out = new Map<string, number>()
  for (const b of await billableBookings(month, locationId)) {
    const ps = b.stripe_payment_status
    if (ps !== 'paid' && ps !== 'partially_refunded') continue
    const net = Math.max(0, (Number(b.total_amount) || 0) - (Number(b.coupon_amount) || 0))
    const kept = ps === 'paid' ? net : Math.max(0, net - (Number(b.refund_amount) || 0))
    out.set(b.location_id, r2((out.get(b.location_id) || 0) + kept))
  }
  // + πωλήσεις πακέτων / συνδρομών (κάρτα μέσω Washio → ανήκουν στο πλυντήριο).
  for (const [id, p] of await packSales(month, locationId)) out.set(id, r2((out.get(id) || 0) + p.sales))
  return out
}

/** Ανεξόφλητα τιμολόγια προηγούμενων μηνών του πλυντηρίου (ανά παραστατικό — κοινά τιμολόγια μετράνε ολόκληρα).
 *  Ο Οκτώβριος βγήκε χειροκίνητα (timologio ΑΑΔΕ) → χωρίς oxygen_invoice_id· κλειδί = αριθμός παραστατικού. */
async function previousUnpaid(locationId: string, month: string) {
  const { data } = await admin.from('commission_invoices').select('oxygen_invoice_id, invoice_number, month')
    .eq('location_id', locationId).lt('month', month).is('paid_at', null).in('status', ['issued', 'emailed'])
  const out: { key: string; invoiceId: string | null; number: string; month: string; gross: number }[] = []
  for (const r of (data || []) as { oxygen_invoice_id: string | null; invoice_number: string | null; month: string }[]) {
    const key = r.oxygen_invoice_id ? 'ox:' + r.oxygen_invoice_id : r.invoice_number ? 'no:' + r.month + ':' + r.invoice_number : ''
    if (!key || out.some(x => x.key === key)) continue
    let q = admin.from('commission_invoices').select('gross, paid_at').eq('month', r.month)
    q = r.oxygen_invoice_id ? q.eq('oxygen_invoice_id', r.oxygen_invoice_id) : q.eq('invoice_number', r.invoice_number!)
    const { data: sib } = await q
    if ((sib || []).some(x => x.paid_at)) continue
    out.push({ key, invoiceId: r.oxygen_invoice_id, number: r.invoice_number || '', month: r.month, gross: r2((sib || []).reduce((a, x) => a + Number(x.gross || 0), 0)) })
  }
  return out
}

/** Προμήθεια μήνα ανά πλυντήριο: άθροισμα platform_fee, χωρίς ακυρώσεις / no-show / κρατήσεις ομάδας. */
async function commissions(month: string, locationId?: string) {
  const out = new Map<string, { gross: number; count: number; packs: number; subs: number; packFee: number }>()
  const blank = () => ({ gross: 0, count: 0, packs: 0, subs: 0, packFee: 0 })
  for (const b of await billableBookings(month, locationId)) {
    // Μόνο κρατήσεις με προμήθεια: οι χειροκίνητες του πλυντηρίου (δικοί του πελάτες) έχουν 0.
    if (!(Number(b.platform_fee) > 0)) continue
    // Πλήρης επιστροφή χρημάτων → καμία προμήθεια.
    if (b.stripe_payment_status === 'refunded') continue
    const cur = out.get(b.location_id) || blank()
    cur.gross += Number(b.platform_fee) || 0
    cur.count += 1
    out.set(b.location_id, cur)
  }
  // + προμήθεια πακέτων / συνδρομών (στην αγορά· οι κρατήσεις από πακέτο έχουν 0).
  for (const [id, p] of await packSales(month, locationId)) {
    if (!(p.fee > 0)) continue
    const cur = out.get(id) || blank()
    cur.gross += p.fee; cur.packFee = r2(cur.packFee + p.fee)
    cur.packs += p.count - p.subs; cur.subs += p.subs
    out.set(id, cur)
  }
  for (const [k, v] of out) { v.gross = r2(v.gross); if (v.gross <= 0) out.delete(k) }
  return out
}

/** Λογαριασμοί που είναι ιδιοκτήτες αλυσίδας (μέλη με role 'group' σε τουλάχιστον ένα πλυντήριο). */
async function groupOwnerSet(): Promise<Set<string>> {
  try {
    // Ιδιοκτήτης αλυσίδας = ρόλος 'group' Ή κύριος λογαριασμός σε 2+ πλυντήρια με το ΙΔΙΟ ΑΦΜ (π.χ. Toxic/Nitro/Nikolaoy).
    const [{ data, error }, { data: locs }] = await Promise.all([
      admin.from('location_members').select('user_id').eq('role', 'group').limit(5000),
      admin.from('locations').select('owner_id, afm').not('owner_id', 'is', null).limit(5000),
    ])
    const set = new Set(error ? [] : (data || []).map(r => r.user_id as string))
    const byOwner = new Map<string, Set<string>>(); const cnt = new Map<string, number>()
    for (const l of (locs || []) as { owner_id: string; afm: string | null }[]) {
      const a = String(l.afm || '').replace(/\D/g, ''); if (a.length !== 9) continue
      cnt.set(l.owner_id, (cnt.get(l.owner_id) || 0) + 1)
      byOwner.set(l.owner_id, (byOwner.get(l.owner_id) || new Set()).add(a))
    }
    for (const [o, n] of cnt) if (n >= 2 && byOwner.get(o)!.size === 1) set.add(o)
    return set
  } catch { return new Set() }
}

async function ownerContact(ownerId: string | null) {
  if (!ownerId) return { email: null as string | null, phone: null as string | null }
  const { data } = await admin.auth.admin.getUserById(ownerId)
  const { data: p } = await admin.from('profiles').select('phone').eq('id', ownerId).maybeSingle()
  return { email: data?.user?.email || null, phone: (p?.phone as string) || null }
}

export async function GET(req: NextRequest) {
  if (!(await requireAdmin())) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })
  const sp = req.nextUrl.searchParams

  if (sp.get('check')) {
    try {
      const [info, taxes, pms, seqs] = await Promise.all([oxygen.info(), oxygen.taxes(), oxygen.paymentMethods(), oxygen.sequences()])
      return NextResponse.json({
        ok: true, info,
        taxes: taxes.map(t => ({ id: t.id, title: t.title || t.name, rate: t.rate ?? t.value })),
        paymentMethods: pms.map(p => ({ id: p.id, title: p.title_gr || p.title || p.name, mydata: p.mydata_code })),
        sequences: seqs.map(s => ({ id: s.id, title: s.title || s.name, type: s.document_type || s.type, series: s.series })),
        configured: {
          paymentMethod: !!process.env.OXYGEN_PAYMENT_METHOD_ID,
          offsetPaymentMethod: !!process.env.OXYGEN_OFFSET_PAYMENT_METHOD_ID,
          tax: !!process.env.OXYGEN_TAX_ID, sequence: !!process.env.OXYGEN_NUMBERING_SEQUENCE_ID,
          url: process.env.OXYGEN_API_URL || 'https://api.oxygen.gr/v1 (production)',
        },
      })
    } catch (e) {
      return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'Oxygen' }, { status: 200 })
    }
  }

  const month = sp.get('month') || ''
  try {
    const sums = await commissions(month)
    const ids = [...sums.keys()]
    const [{ data: locs }, { data: inv }] = await Promise.all([
      admin.from('locations').select('id, name, afm, owner_id').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000']),
      admin.from('commission_invoices').select('location_id, status, invoice_number, mydata_mark, settlement, emailed_to, error, gross, paid_at').eq('month', month),
    ])
    // Οικονομικά → στον ιδιοκτήτη αλυσίδας αν υπάρχει (όχι στον υπεύθυνο του καταστήματος).
    const bill = await billingOwnerIds(admin, (locs || []) as { id: string; owner_id: string | null }[])
    const groups = await groupOwnerSet()
    const cards = await cardCollections(month)
    const rows = await Promise.all((locs || []).map(async l => {
      const s = sums.get(l.id)!
      const i = (inv || []).find(x => x.location_id === l.id)
      const { email } = await ownerContact(bill.get(l.id) ?? l.owner_id)
      const billTo = bill.get(l.id) ?? l.owner_id
      return {
        // groupId = ο ιδιοκτήτης αλυσίδας (αν υπάρχει) → αυτά τα πλυντήρια τιμολογούνται ΜΑΖΙ, σε ένα παραστατικό.
        // (και όσα πλυντήρια έχει ακόμα ο ίδιος ως κύριος λογαριασμός, μέχρι να μπει υπεύθυνος)
        groupId: billTo && groups.has(billTo) ? billTo : null,
        locationId: l.id, name: String(l.name).trim(), afm: l.afm || '', email,
        bookings: s.count, packs: s.packs, subs: s.subs, packFee: s.packFee, gross: s.gross, net: r2(s.gross / (1 + VAT)), vat: r2(s.gross - s.gross / (1 + VAT)),
        invoice: i || null,
        card: cards.get(l.id) || 0,
        prevUnpaid: r2((await previousUnpaid(l.id, month)).reduce((a, x) => a + x.gross, 0)),
      }
    }))
    rows.sort((a, b) => a.name.localeCompare(b.name, 'el'))

    // ?draft=1 → ΕΤΟΙΜΑ ΠΡΟΣΧΕΔΙΑ για χειροκίνητη έκδοση (timologio ΑΑΔΕ): ένα ανά λήπτη — αλυσίδα = ΕΝΑ
    // παραστατικό με γραμμή ανά πλυντήριο — με επωνυμία / ΑΦΜ / ΔΟΥ, περιγραφές γραμμών, καθαρό, ΦΠΑ, σύνολα.
    if (sp.get('draft')) {
      const { label } = monthRange(month)
      const { data: onb } = await admin.from('partner_onboarding').select('*').in('notes', rows.map(r => r.locationId))
      const legal = new Map<string, Record<string, unknown>>(((onb || []) as Record<string, unknown>[]).map(o => [String(o.notes), o]))
      const keyOf = (r: (typeof rows)[number]) => r.groupId ? 'g:' + r.groupId : 'l:' + r.locationId
      const drafts = [...new Set(rows.map(keyOf))].map(k => {
        const list = rows.filter(r => keyOf(r) === k)
        const o = list.map(r => legal.get(r.locationId)).find(Boolean) || {}
        const lines = list.map(r => ({
          description: `Προμήθεια διαμεσολάβησης κρατήσεων Washio — ${label} · ${r.name} · ${countLabel(r.bookings, r.packs, r.subs)}`,
          net: r.net, vat: r.vat, gross: r.gross, location: r.name, bookings: r.bookings, packs: r.packs, subs: r.subs, packFee: r.packFee,
        }))
        return {
          chain: k.startsWith('g:'),
          recipient: {
            name: String(o.business_name || o.legal_name || list[0].name || '').trim(),
            afm: String(list.find(r => r.afm)?.afm || o.afm || '').trim(),
            doy: String(o.doy || '').trim(),
            address: String(o.address || o.business_address || '').trim(),
            email: list[0].email,
          },
          lines,
          totals: { net: r2(lines.reduce((a, x) => a + x.net, 0)), vat: r2(lines.reduce((a, x) => a + x.vat, 0)), gross: r2(lines.reduce((a, x) => a + x.gross, 0)), bookings: lines.reduce((a, x) => a + x.bookings, 0) },
          // Ήδη καταχωρημένο τιμολόγιο για τον μήνα (αν υπάρχει) → ΜΗΝ το ξαναβγάλεις.
          already: list.filter(r => r.invoice && ['issued', 'emailed', 'paid'].includes(r.invoice.status)).map(r => ({ location: r.name, number: r.invoice!.invoice_number, status: r.invoice!.status })),
          locationIds: list.map(r => r.locationId),
        }
      })
      return NextResponse.json({ month, label, vatRate: 24, drafts })
    }
    return NextResponse.json({ month, rows })
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Σφάλμα' }, { status: 400 })
  }
}

const DUE_DAY = 15

function mailShell(inner: string) {
  return `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#10182A;">${inner}
    <p style="margin:18px 0 0;font-size:13px;color:#6B7280;">Για οποιαδήποτε απορία: 6986150513 · support@washio.gr</p></div>`
}
function amountsTable(count: number, net: number, vat: number, gross: number) {
  return `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 16px;">
    <tr><td style="padding:6px 0;color:#6B7280;">Κρατήσεις</td><td style="text-align:right;">${count}</td></tr>
    <tr><td style="padding:6px 0;color:#6B7280;">Καθαρή αξία</td><td style="text-align:right;">${eur(net)}</td></tr>
    <tr><td style="padding:6px 0;color:#6B7280;">ΦΠΑ 24%</td><td style="text-align:right;">${eur(vat)}</td></tr>
    <tr><td style="padding:8px 0;font-weight:700;border-top:1px solid #E5E7EB;">Σύνολο</td><td style="text-align:right;font-weight:700;border-top:1px solid #E5E7EB;">${eur(gross)}</td></tr>
  </table>`
}
function nextMonthDue(month: string) {
  const [y, m] = month.split('-').map(Number)
  const ny = m === 12 ? y + 1 : y, nm = m === 12 ? 1 : m + 1
  return `${DUE_DAY}/${nm}/${ny}`
}

// ── ΚΑΘΑΡΗ ΕΚΚΑΘΑΡΙΣΗ ─────────────────────────────────────────────────────────────────────────
// Εισπράξεις καρτών μήνα (τις χρωστάμε) − προμήθεια μήνα − ανεξόφλητα τιμολόγια προηγούμενων μηνών.
// Αν οι κάρτες καλύπτουν όλο το ποσό → όλα εξοφλούνται με συμψηφισμό και του αποδίδουμε τη διαφορά.
// Αλλιώς → τίποτα δεν συμψηφίζεται αυτόματα· ποσό προς πληρωμή = σύνολο − κάρτες.
type Prev = Awaited<ReturnType<typeof previousUnpaid>>
async function statementFor(locIds: string[], month: string, gross: number) {
  const cards = await cardCollections(month)
  const card = r2(locIds.reduce((a, id) => a + (cards.get(id) || 0), 0))
  const prev: Prev = []
  for (const id of locIds) for (const p of await previousUnpaid(id, month)) if (!prev.some(x => x.key === p.key)) prev.push(p)
  const prevTotal = r2(prev.reduce((a, x) => a + x.gross, 0))
  const owed = r2(gross + prevTotal)
  const offset = card > 0 && card >= owed
  return { card, prev, prevTotal, owed, offset, payout: offset ? r2(card - owed) : 0, due: offset ? 0 : r2(owed - card), hasIban: await ibanOnFile(locIds) }
}
/** Έχουμε IBAN για απόδοση; (locations.iban ή IBAN από την εγγραφή συνεργάτη) */
async function ibanOnFile(locIds: string[]) {
  const ok = (v: unknown) => String(v || '').replace(/\s/g, '').length >= 15
  const { data: l } = await admin.from('locations').select('iban').in('id', locIds)
  if ((l || []).some(x => ok(x.iban))) return true
  try {
    const { data: o } = await admin.from('partner_onboarding').select('iban').in('notes', locIds)
    return (o || []).some(x => ok(x.iban))
  } catch { return false }
}
type Stmt = Awaited<ReturnType<typeof statementFor>>
async function offsetPrevious(prev: Prev, label: string) {
  for (const p of prev) {
    // Oxygen → απόδειξη είσπραξης. Χειροκίνητο (ΑΑΔΕ) → μόνο σημείωση εξόφλησης εδώ.
    const rc = p.invoiceId ? await oxygen.payInvoice(p.invoiceId, { description: `Συμψηφισμός με εισπράξεις καρτών ${label}` }) : null
    let q = admin.from('commission_invoices').update({ status: 'paid', paid_at: new Date().toISOString(), oxygen_receipt_id: rc ? String(rc.id) : null, error: null, updated_at: new Date().toISOString() }).eq('month', p.month)
    q = p.invoiceId ? q.eq('oxygen_invoice_id', p.invoiceId) : q.eq('invoice_number', p.number)
    await q
  }
}
/** «12 κρατήσεις + 3 πακέτα + 2 συνδρομές» */
function countLabel(bookings: number, packs = 0, subs = 0) {
  return [`${bookings} κρατήσεις`, packs ? `${packs} ${packs === 1 ? 'πακέτο' : 'πακέτα'}` : '', subs ? `${subs} ${subs === 1 ? 'συνδρομή' : 'συνδρομές'}` : ''].filter(Boolean).join(' + ')
}
function monthLabel(m: string) { try { return monthRange(m).label } catch { return m } }
function statementHtml(st: Stmt, gross: number, label: string, month: string) {
  const row = (l: string, v: string, b = false) => `<tr><td style="padding:6px 0;${b ? 'font-weight:700;border-top:1px solid #E5E7EB;' : 'color:#6B7280;'}">${l}</td><td style="text-align:right;${b ? 'font-weight:700;border-top:1px solid #E5E7EB;' : ''}">${v}</td></tr>`
  const prevRows = st.prev.map(p => row(`− Ανεξόφλητο τιμολόγιο ${esc(monthLabel(p.month))}${p.number ? ' (' + esc(p.number) + ')' : ''}`, '−' + eur(p.gross))).join('')
  const body = `<h3 style="margin:18px 0 6px;font-size:16px;">Εκκαθάριση ${esc(label)}</h3>
    <table role="presentation" style="width:100%;border-collapse:collapse;font-size:14px;margin:0 0 12px;">
      ${row('Πληρωμές με κάρτα μέσω Washio — κρατήσεις, πακέτα, συνδρομές (σας ανήκουν)', eur(st.card))}
      ${row(`− Προμήθεια ${esc(label)} (συνημμένο τιμολόγιο)`, '−' + eur(gross))}
      ${prevRows}
      ${st.offset ? row('Σας αποδίδουμε', eur(st.payout), true) : row('Υπόλοιπο προς πληρωμή', eur(st.due), true)}
    </table>`
  const note = st.offset
    ? `<p style="margin:0;font-size:14px;color:#047857;font-weight:600;">✓ ${st.prev.length ? 'Τα τιμολόγια εξοφλούνται' : 'Το τιμολόγιο εξοφλείται'} με συμψηφισμό. ${st.payout > 0 ? `Θα σας μεταφέρουμε <b>${eur(st.payout)}</b> — τις επόμενες ημέρες θα δείτε την αποστολή στον λογαριασμό σας.` : ''}</p>${st.payout > 0 && !st.hasIban
      ? `<p style="margin:10px 0 0;padding:12px;background:#FFF7ED;border-radius:8px;font-size:14px;color:#9A3412;"><b>Χρειαζόμαστε τον λογαριασμό σας:</b> απαντήστε σε αυτό το email με το <b>IBAN</b> και το <b>όνομα του δικαιούχου</b> του λογαριασμού, για να σας μεταφέρουμε το ποσό.</p>` : ''}`
    : `<p style="margin:0;font-size:14px;color:#B45309;font-weight:600;">Ποσό προς πληρωμή: ${eur(st.due)} έως ${nextMonthDue(month)}.</p>
       <p style="margin:6px 0 0;font-size:13px;color:#6B7280;">Ο τρόπος πληρωμής είναι όπως στο email εκκαθάρισης.</p>`
  return body + note
}

// ── ΣΥΝΟΛΙΚΟ ΤΙΜΟΛΟΓΙΟ ΑΛΥΣΙΔΑΣ ───────────────────────────────────────────────────────────────
// Ένας ιδιοκτήτης, ΕΝΑ ΑΦΜ, πολλά πλυντήρια → ΕΝΑ παραστατικό με μία γραμμή ανά πλυντήριο.
// Στη βάση μένει μία γραμμή commission_invoices ανά πλυντήριο (όπως πάντα), όλες με το ίδιο
// oxygen_invoice_id / αριθμό. Η εξόφληση (action 'pay' σε οποιαδήποτε) τις κλείνει όλες μαζί.
async function issueGroup(adminEmail: string, body: { groupId?: string; month?: string; settlement?: string; afm?: string }) {
  const groupId = String(body.groupId || ''), month = String(body.month || '')
  if (!/^[0-9a-f-]{36}$/i.test(groupId)) return NextResponse.json({ error: 'Λείπει ο ιδιοκτήτης' }, { status: 400 })
  let range: ReturnType<typeof monthRange>
  try { range = monthRange(month) } catch { return NextResponse.json({ error: 'Λάθος μήνας' }, { status: 400 }) }
  if (range.to >= athensToday()) return NextResponse.json({ error: 'Ο μήνας δεν έχει τελειώσει ακόμα' }, { status: 400 })

  // Πλυντήρια της αλυσίδας με προμήθεια αυτόν τον μήνα.
  const sums = await commissions(month)
  const ids = [...sums.keys()]
  const { data: all } = await admin.from('locations').select('id, name, afm, owner_id').in('id', ids.length ? ids : ['00000000-0000-0000-0000-000000000000'])
  const bill = await billingOwnerIds(admin, (all || []) as { id: string; owner_id: string | null }[])
  const locs = ((all || []) as { id: string; name: string; afm: string | null; owner_id: string | null }[])
    .filter(l => bill.get(l.id) === groupId)
    .sort((a, b) => String(a.name).localeCompare(String(b.name), 'el'))
  if (!(await groupOwnerSet()).has(groupId)) return NextResponse.json({ error: 'Δεν είναι ιδιοκτήτης αλυσίδας' }, { status: 400 })
  if (!locs.length) return NextResponse.json({ error: 'Κανένα πλυντήριο της αλυσίδας με προμήθεια αυτόν τον μήνα' }, { status: 400 })

  // ΕΝΑ ΑΦΜ για όλα.
  const afms = new Set(locs.map(l => String(l.afm || '').replace(/\D/g, '')).filter(a => a.length === 9))
  const afm = String(body.afm || [...afms][0] || '').replace(/\D/g, '')
  if (afm.length !== 9) return NextResponse.json({ error: 'Λείπει ή είναι λάθος το ΑΦΜ' }, { status: 422 })
  if (afms.size > 1) return NextResponse.json({ error: 'Τα πλυντήρια έχουν διαφορετικά ΑΦΜ — δεν γίνεται ένα τιμολόγιο' }, { status: 422 })
  await admin.from('locations').update({ afm }).in('id', locs.map(l => l.id)).or('afm.is.null,afm.eq.')

  const { data: existing } = await admin.from('commission_invoices').select('id, location_id, status, oxygen_invoice_id, invoice_number, paid_at, updated_at').eq('month', month).in('location_id', locs.map(l => l.id))
  const ex = existing || []
  const done = ex.filter(e => e.status === 'emailed' || e.status === 'paid')
  if (done.length) return NextResponse.json({ error: `Έχει ήδη εκδοθεί τιμολόγιο για ${done.length} από τα πλυντήρια (${done[0].invoice_number || done[0].oxygen_invoice_id})` }, { status: 409 })
  // Προηγούμενη προσπάθεια που έβγαλε παραστατικό αλλά δεν ολοκληρώθηκε (π.χ. απέτυχε το email) → συνέχισε με το ΙΔΙΟ.
  const prevIds = new Set(ex.map(e => e.oxygen_invoice_id).filter(Boolean) as string[])
  if (prevIds.size > 1) return NextResponse.json({ error: 'Υπάρχουν ήδη διαφορετικά παραστατικά για πλυντήρια της αλυσίδας — θέλει χειροκίνητο έλεγχο' }, { status: 409 })
  if (!prevIds.size && ex.some(e => e.status === 'pending' && Date.now() - new Date(e.updated_at).getTime() < 120_000)) return NextResponse.json({ error: 'Εκδίδεται ήδη — περίμενε λίγο' }, { status: 409 })

  const lines = locs.map(l => {
    const s = sums.get(l.id)!
    const net = r2(s.gross / (1 + VAT))
    return { id: l.id, name: String(l.name).trim(), count: s.count, packs: s.packs, subs: s.subs, gross: s.gross, net, vat: r2(s.gross - net) }
  })
  const tot = { count: lines.reduce((a, x) => a + x.count, 0), gross: r2(lines.reduce((a, x) => a + x.gross, 0)), net: r2(lines.reduce((a, x) => a + x.net, 0)), vat: r2(lines.reduce((a, x) => a + x.vat, 0)) }
  const owner = await ownerContact(groupId)
  const st = await statementFor(lines.map(x => x.id), month, tot.gross)
  const settlement = st.offset ? 'offset' : 'paid'   // αυτόματα: κάρτες ≥ οφειλή → συμψηφισμός

  // Κλείδωμα: μία γραμμή ανά πλυντήριο, pending.
  const now = new Date().toISOString()
  const { error: upErr } = await admin.from('commission_invoices').upsert(lines.map(x => ({
    location_id: x.id, month, bookings_count: x.count, gross: x.gross, net: x.net, vat: x.vat, settlement,
    status: 'pending', created_by: adminEmail, error: null, updated_at: now,
    ...(prevIds.size ? { oxygen_invoice_id: [...prevIds][0] } : {}),
  })), { onConflict: 'location_id,month' })
  if (upErr) return NextResponse.json({ error: upErr.message }, { status: 500 })
  const setAll = (patch: Record<string, unknown>) => admin.from('commission_invoices').update({ ...patch, updated_at: new Date().toISOString() }).eq('month', month).in('location_id', lines.map(x => x.id))

  let invoiceId = [...prevIds][0] as string | undefined
  let number: string | undefined = ex.find(e => e.invoice_number)?.invoice_number || undefined
  let paidNow = ex.some(e => e.paid_at)
  try {
    if (!invoiceId) {
      const creditPm = process.env.OXYGEN_OFFSET_PAYMENT_METHOD_ID
      if (!creditPm) throw new OxygenError('Λείπει το OXYGEN_OFFSET_PAYMENT_METHOD_ID (Επί πιστώσει)', 500)
      const contactId = await ensureContact({ vat: afm, email: owner.email, phone: owner.phone, fallbackName: lines[0].name })
      const taxId = await vat24Id()
      const inv = await oxygen.createInvoice({
        ...(process.env.OXYGEN_NUMBERING_SEQUENCE_ID ? { numbering_sequence_id: process.env.OXYGEN_NUMBERING_SEQUENCE_ID } : {}),
        issue_date: athensToday(), document_type: 's', mydata_document_type: '2.1', language: 'el',
        payment_method_id: creditPm, contact_id: contactId, is_paid: false,
        description: `Προμήθεια Washio ${range.label}`,
        comments: settlement === 'offset'
          ? `Προμήθεια διαμεσολάβησης κρατήσεων μέσω Washio, ${range.gen} — ${lines.length} πλυντήρια. Εξοφλείται με συμψηφισμό με εισπράξεις καρτών.`
          : `Προμήθεια διαμεσολάβησης κρατήσεων μέσω Washio, ${range.gen} — ${lines.length} πλυντήρια. Πληρωμή έως ${nextMonthDue(month)}.`,
        // Μία γραμμή ανά πλυντήριο.
        items: lines.map(x => ({
          description: `Προμήθεια διαμεσολάβησης κρατήσεων Washio — ${range.label}`,
          extra_description: `${x.name} · ${countLabel(x.count, x.packs, x.subs)}`,
          quantity: 1, unit_net_value: x.net, net_amount: x.net, vat_amount: x.vat, tax_id: taxId,
          mydata_classification_category: process.env.OXYGEN_MYDATA_CATEGORY || 'category1_3',
          mydata_classification_type: process.env.OXYGEN_MYDATA_TYPE || 'E3_561_001',
        })),
      })
      invoiceId = String(inv.id)
      const full = await oxygen.invoice(invoiceId).catch(() => inv) as Record<string, unknown>
      number = [full.sequence ?? full.series ?? '', full.number ?? ''].filter(Boolean).join(' ') || String(full.number || '')
      const mark = String((full.mydata_mark ?? full.mark ?? '') || '') || null
      await setAll({ status: 'issued', oxygen_invoice_id: invoiceId, invoice_number: number || null, mydata_mark: mark })
    }
    if (settlement === 'offset' && !paidNow) {
      const rc = await oxygen.payInvoice(invoiceId, { description: `Συμψηφισμός προμήθειας Washio ${range.label} με εισπράξεις καρτών` })
      await setAll({ status: 'issued', paid_at: new Date().toISOString(), oxygen_receipt_id: String(rc.id) })
      paidNow = true
      if (st.offset) await offsetPrevious(st.prev, range.label)
    }
    if (!owner.email) throw new Error('Το τιμολόγιο εκδόθηκε, αλλά δεν βρέθηκε email ιδιοκτήτη')
    const pdf = await oxygen.invoicePdf(invoiceId)
    const perLoc = `<table role="presentation" style="width:100%;border-collapse:collapse;font-size:13px;margin:0 0 14px;">
      <tr style="color:#6B7280;"><td style="padding:4px 0;">Πλυντήριο</td><td style="text-align:right;">Κρατήσεις</td><td style="text-align:right;">Προμήθεια</td></tr>
      ${lines.map(x => `<tr><td style="padding:6px 0;border-top:1px solid #F0F0F0;">${esc(x.name)}</td><td style="text-align:right;border-top:1px solid #F0F0F0;">${x.count}</td><td style="text-align:right;border-top:1px solid #F0F0F0;">${eur(x.gross)}</td></tr>`).join('')}
    </table>`
    const status = paidNow
      ? `<p style="margin:0;font-size:14px;color:#047857;font-weight:600;">✓ Εξοφλείται με συμψηφισμό με τις εισπράξεις καρτών — δεν χρειάζεται να πληρώσετε κάτι.</p>`
      : `<p style="margin:0;font-size:14px;color:#B45309;font-weight:600;">Ποσό προς πληρωμή: ${eur(tot.gross)} έως ${nextMonthDue(month)}.</p>
         <p style="margin:6px 0 0;font-size:13px;color:#6B7280;">Ο τρόπος πληρωμής είναι όπως στο email εκκαθάρισης.</p>`
    const { error: mailErr } = await resend.emails.send({
      from: 'Washio <noreply@washio.gr>', to: [owner.email], bcc: ['support@washio.gr'], replyTo: 'support@washio.gr',
      subject: `Τιμολόγιο προμήθειας Washio · ${range.label} · ${lines.length} πλυντήρια`,
      html: mailShell(`<h2 style="margin:0 0 12px;font-size:20px;">Τιμολόγιο προμήθειας · ${esc(range.label)}</h2>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Καλησπέρα,<br>σας επισυνάπτουμε το συνολικό τιμολόγιο παροχής υπηρεσιών για την προμήθεια των κρατήσεων μέσω Washio στα πλυντήριά σας.</p>
        ${perLoc}${amountsTable(tot.count, tot.net, tot.vat, tot.gross)}${st.card > 0 || st.prev.length ? statementHtml(st, tot.gross, range.label, month) : status}`),
      attachments: [{ filename: `Washio_Τιμολόγιο_${month}_συνολικό.pdf`, content: pdf.toString('base64') }],
    })
    if (mailErr) throw new Error('Email: ' + mailErr.message)
    await setAll({ status: paidNow ? 'paid' : 'emailed', emailed_to: owner.email, error: null })
    return NextResponse.json({ ok: true, invoiceId, number, gross: tot.gross, net: tot.net, vat: tot.vat, locations: lines.length, paid: paidNow, emailedTo: owner.email, statement: st })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Σφάλμα'
    await setAll({ status: invoiceId ? 'issued' : 'failed', error: msg })
    return NextResponse.json({ error: msg, issued: !!invoiceId }, { status: e instanceof OxygenError ? (e.status >= 400 && e.status < 600 ? e.status : 502) : 500 })
  }
}

export async function POST(req: NextRequest) {
  const user = await requireAdmin()
  if (!user) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })
  const body = await req.json().catch(() => ({})) as { action?: string; locationId?: string; month?: string; settlement?: string; afm?: string; groupId?: string; force?: boolean }
  const { locationId, month = '' } = body
  // Τα τιμολόγια προμήθειας εκδίδονται ΧΕΙΡΟΚΙΝΗΤΑ από το timologio της ΑΑΔΕ (όχι Oxygen — εκεί είναι η WithinSuccess).
  // Η αυτόματη έκδοση μένει κλειστή εκτός αν οριστεί ρητά COMMISSION_INVOICE_PROVIDER=oxygen.
  if ((body.action === 'issue' || body.action === 'issue-group' || body.action === 'pay') && process.env.COMMISSION_INVOICE_PROVIDER !== 'oxygen') {
    return NextResponse.json({ error: 'Η έκδοση γίνεται από timologio ΑΑΔΕ — χρησιμοποίησε τα προσχέδια (?draft=1)' }, { status: 409 })
  }
  if (body.action === 'issue-group') return issueGroup(user.email || '', body)
  const action = body.action === 'pay' ? 'pay' : 'issue'
  if (!locationId) return NextResponse.json({ error: 'Λείπει πλυντήριο' }, { status: 400 })

  let range: ReturnType<typeof monthRange>
  try { range = monthRange(month) } catch { return NextResponse.json({ error: 'Λάθος μήνας' }, { status: 400 }) }
  // Τιμολογούμε μόνο ΚΛΕΙΣΤΟ μήνα (η προμήθεια του τρέχοντος αλλάζει ακόμα).
  if (range.to >= athensToday()) return NextResponse.json({ error: 'Ο μήνας δεν έχει τελειώσει ακόμα' }, { status: 400 })

  const { data: loc } = await admin.from('locations').select('id, name, afm, owner_id').eq('id', locationId).maybeSingle()
  if (!loc) return NextResponse.json({ error: 'Δεν βρέθηκε πλυντήριο' }, { status: 404 })
  const name = String(loc.name).trim()
  const owner = await ownerContact((await billingOwnerIds(admin, [{ id: loc.id, owner_id: loc.owner_id }])).get(loc.id) ?? loc.owner_id)
  const { data: existing } = await admin.from('commission_invoices').select('*').eq('location_id', loc.id).eq('month', month).maybeSingle()

  // ── ΕΞΟΦΛΗΣΗ ─────────────────────────────────────────────
  if (action === 'pay') {
    if (!existing?.oxygen_invoice_id) return NextResponse.json({ error: 'Δεν έχει εκδοθεί τιμολόγιο για αυτόν τον μήνα' }, { status: 400 })
    if (existing.paid_at) return NextResponse.json({ error: 'Έχει ήδη εξοφληθεί' }, { status: 409 })
    const pm = process.env.OXYGEN_PAYMENT_METHOD_ID
    if (!pm) return NextResponse.json({ error: 'Λείπει το OXYGEN_PAYMENT_METHOD_ID' }, { status: 500 })
    // Ποσό = όλο το παραστατικό (σε συνολικό τιμολόγιο: άθροισμα όλων των πλυντηρίων του).
    const { data: sib } = await admin.from('commission_invoices').select('gross, paid_at').eq('oxygen_invoice_id', existing.oxygen_invoice_id).eq('month', month)
    if ((sib || []).some(x => x.paid_at)) return NextResponse.json({ error: 'Έχει ήδη εξοφληθεί' }, { status: 409 })
    const paidTotal = r2((sib || []).reduce((a, x) => a + Number(x.gross || 0), 0)) || Number(existing.gross)
    try {
      const rc = await oxygen.payInvoice(existing.oxygen_invoice_id, { payment_method_id: pm, description: `Εξόφληση προμήθειας Washio ${range.label}` })
      // Συνολικό τιμολόγιο αλυσίδας = πολλές γραμμές με το ΙΔΙΟ παραστατικό → εξοφλούνται όλες μαζί.
      await admin.from('commission_invoices').update({ status: 'paid', paid_at: new Date().toISOString(), oxygen_receipt_id: String(rc.id), error: null, updated_at: new Date().toISOString() }).eq('oxygen_invoice_id', existing.oxygen_invoice_id).eq('month', month)
      if (owner.email) {
        await resend.emails.send({
          from: 'Washio <noreply@washio.gr>', to: [owner.email], bcc: ['support@washio.gr'], replyTo: 'support@washio.gr',
          subject: `Λάβαμε την πληρωμή σας · ${range.label} · ${name}`,
          html: mailShell(`<h2 style="margin:0 0 12px;font-size:20px;">Ευχαριστούμε! ✓</h2>
            <p style="margin:0;font-size:15px;line-height:1.5;">Λάβαμε την πληρωμή <b>${eur(paidTotal)}</b> για την προμήθεια ${esc(range.gen)} (${esc(name)}, τιμολόγιο ${esc(existing.invoice_number || '')}). Το τιμολόγιο είναι πλέον εξοφλημένο.</p>`),
        }).catch(() => {})
      }
      return NextResponse.json({ ok: true, paid: true })
    } catch (e) {
      const msg = e instanceof Error ? e.message : 'Σφάλμα'
      await admin.from('commission_invoices').update({ error: msg, updated_at: new Date().toISOString() }).eq('id', existing.id)
      return NextResponse.json({ error: msg }, { status: 502 })
    }
  }

  // ── ΕΚΔΟΣΗ ───────────────────────────────────────────────
  // Πλυντήριο αλυσίδας → ΔΕΝ βγαίνει ξεχωριστό τιμολόγιο (εκτός αν ζητηθεί ρητά με force): βγαίνει το συνολικό.
  if (!body.force && !existing?.oxygen_invoice_id) {
    const billTo = (await billingOwnerIds(admin, [{ id: loc.id, owner_id: loc.owner_id }])).get(loc.id)
    if (billTo && (await groupOwnerSet()).has(billTo)) return NextResponse.json({ error: 'Ανήκει σε αλυσίδα — εκδίδεται με το συνολικό τιμολόγιο του ιδιοκτήτη' }, { status: 409 })
  }
  const afm = String(body.afm || loc.afm || '').replace(/\D/g, '')
  if (afm.length !== 9) return NextResponse.json({ error: 'Λείπει ή είναι λάθος το ΑΦΜ του πλυντηρίου' }, { status: 422 })
  if (afm !== (loc.afm || '')) await admin.from('locations').update({ afm }).eq('id', loc.id)

  const s = (await commissions(month, loc.id)).get(loc.id)
  if (!s || s.gross <= 0) return NextResponse.json({ error: 'Δεν υπάρχει προμήθεια για αυτόν τον μήνα' }, { status: 400 })
  const gross = s.gross, net = r2(gross / (1 + VAT)), vat = r2(gross - net)
  const st = await statementFor([loc.id], month, gross)
  const settlement = st.offset ? 'offset' : 'paid'   // αυτόματα: κάρτες ≥ οφειλή → συμψηφισμός

  if (existing?.status === 'emailed' || existing?.status === 'paid') {
    return NextResponse.json({ error: `Έχει ήδη εκδοθεί (${existing.invoice_number || existing.oxygen_invoice_id})` }, { status: 409 })
  }
  if (existing && !existing.oxygen_invoice_id && existing.status === 'pending' && Date.now() - new Date(existing.updated_at).getTime() < 120_000) {
    return NextResponse.json({ error: 'Εκδίδεται ήδη — περίμενε λίγο' }, { status: 409 })
  }
  let rowId = existing?.id as string | undefined
  if (!existing) {
    const { data: ins, error } = await admin.from('commission_invoices').insert({
      location_id: loc.id, month, bookings_count: s.count, gross, net, vat, settlement, status: 'pending', created_by: user.email,
    }).select('id').single()
    if (error) return NextResponse.json({ error: error.code === '23505' ? 'Εκδίδεται ήδη' : error.message }, { status: 409 })
    rowId = ins.id
  } else {
    await admin.from('commission_invoices').update({ status: existing.oxygen_invoice_id ? existing.status : 'pending', settlement, error: null, updated_at: new Date().toISOString() }).eq('id', rowId!)
  }

  let invoiceId = existing?.oxygen_invoice_id as string | undefined
  let number = existing?.invoice_number as string | undefined
  let paidNow = !!existing?.paid_at
  try {
    if (!invoiceId) {
      const creditPm = process.env.OXYGEN_OFFSET_PAYMENT_METHOD_ID   // «Επί πιστώσει»
      if (!creditPm) throw new OxygenError('Λείπει το OXYGEN_OFFSET_PAYMENT_METHOD_ID (Επί πιστώσει)', 500)
      const contactId = await ensureContact({ vat: afm, email: owner.email, phone: owner.phone, fallbackName: name })
      const taxId = await vat24Id()
      const inv = await oxygen.createInvoice({
        ...(process.env.OXYGEN_NUMBERING_SEQUENCE_ID ? { numbering_sequence_id: process.env.OXYGEN_NUMBERING_SEQUENCE_ID } : {}),
        issue_date: athensToday(),
        document_type: 's',
        mydata_document_type: '2.1',
        language: 'el',
        payment_method_id: creditPm,
        contact_id: contactId,
        is_paid: false,
        description: `Προμήθεια Washio ${range.label}`,
        comments: settlement === 'offset'
          ? `Προμήθεια διαμεσολάβησης κρατήσεων μέσω Washio, ${range.gen}. Εξοφλείται με συμψηφισμό με εισπράξεις καρτών.`
          : `Προμήθεια διαμεσολάβησης κρατήσεων μέσω Washio, ${range.gen}. Πληρωμή έως ${nextMonthDue(month)}.`,
        items: [{
          description: `Προμήθεια διαμεσολάβησης κρατήσεων Washio — ${range.label}`,
          extra_description: `${name} · ${countLabel(s.count, s.packs, s.subs)}`,
          quantity: 1, unit_net_value: net, net_amount: net, vat_amount: vat, tax_id: taxId,
          mydata_classification_category: process.env.OXYGEN_MYDATA_CATEGORY || 'category1_3',
          mydata_classification_type: process.env.OXYGEN_MYDATA_TYPE || 'E3_561_001',
        }],
      })
      invoiceId = String(inv.id)
      const full = await oxygen.invoice(invoiceId).catch(() => inv) as Record<string, unknown>
      number = [full.sequence ?? full.series ?? '', full.number ?? ''].filter(Boolean).join(' ') || String(full.number || '')
      const mark = String((full.mydata_mark ?? full.mark ?? '') || '') || null
      await admin.from('commission_invoices').update({
        status: 'issued', oxygen_invoice_id: invoiceId, invoice_number: number || null, mydata_mark: mark,
        bookings_count: s.count, gross, net, vat, updated_at: new Date().toISOString(),
      }).eq('id', rowId!)
    }

    // Συμψηφισμός → εξόφληση αμέσως (απόδειξη είσπραξης με τον τρόπο του τιμολογίου).
    if (settlement === 'offset' && !paidNow) {
      const rc = await oxygen.payInvoice(invoiceId, { description: `Συμψηφισμός προμήθειας Washio ${range.label} με εισπράξεις καρτών` })
      await admin.from('commission_invoices').update({ status: 'issued', paid_at: new Date().toISOString(), oxygen_receipt_id: String(rc.id), updated_at: new Date().toISOString() }).eq('id', rowId!)
      paidNow = true
      if (st.offset) await offsetPrevious(st.prev, range.label)
    }

    if (!owner.email) throw new Error('Το τιμολόγιο εκδόθηκε, αλλά δεν βρέθηκε email ιδιοκτήτη')
    const pdf = await oxygen.invoicePdf(invoiceId)
    const status = paidNow
      ? `<p style="margin:0;font-size:14px;color:#047857;font-weight:600;">✓ Εξοφλείται με συμψηφισμό με τις εισπράξεις καρτών — δεν χρειάζεται να πληρώσετε κάτι.</p>`
      : `<p style="margin:0;font-size:14px;color:#B45309;font-weight:600;">Ποσό προς πληρωμή: ${eur(gross)} έως ${nextMonthDue(month)}.</p>
         <p style="margin:6px 0 0;font-size:13px;color:#6B7280;">Ο τρόπος πληρωμής είναι όπως στο email εκκαθάρισης.</p>`
    const { error: mailErr } = await resend.emails.send({
      from: 'Washio <noreply@washio.gr>', to: [owner.email], bcc: ['support@washio.gr'], replyTo: 'support@washio.gr',
      subject: `Τιμολόγιο προμήθειας Washio · ${range.label} · ${name}`,
      html: mailShell(`<h2 style="margin:0 0 12px;font-size:20px;">Τιμολόγιο προμήθειας · ${esc(range.label)}</h2>
        <p style="margin:0 0 16px;font-size:15px;line-height:1.5;">Καλησπέρα,<br>σας επισυνάπτουμε το τιμολόγιο παροχής υπηρεσιών για την προμήθεια των κρατήσεων μέσω Washio στο <b>${esc(name)}</b>.</p>
        ${amountsTable(s.count, net, vat, gross)}${st.card > 0 || st.prev.length ? statementHtml(st, gross, range.label, month) : status}`),
      attachments: [{ filename: `Washio_Τιμολόγιο_${month}_${name.replace(/[^\p{L}\p{N}]+/gu, '_')}.pdf`, content: pdf.toString('base64') }],
    })
    if (mailErr) throw new Error('Email: ' + mailErr.message)
    await admin.from('commission_invoices').update({ status: paidNow ? 'paid' : 'emailed', emailed_to: owner.email, error: null, updated_at: new Date().toISOString() }).eq('id', rowId!)
    return NextResponse.json({ ok: true, invoiceId, number, gross, net, vat, paid: paidNow, emailedTo: owner.email, statement: st })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Σφάλμα'
    await admin.from('commission_invoices').update({ status: invoiceId ? 'issued' : 'failed', error: msg, updated_at: new Date().toISOString() }).eq('id', rowId!)
    return NextResponse.json({ error: msg, issued: !!invoiceId }, { status: e instanceof OxygenError ? (e.status >= 400 && e.status < 600 ? e.status : 502) : 500 })
  }
}
