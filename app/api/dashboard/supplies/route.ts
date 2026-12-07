import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { canManageLocation } from '@/lib/location-access'
import { getSuppliesConfig, PAYMENT_METHODS, type PaymentMethod, COD_FEE, BANK_ONLY_ABOVE_EX, sendSupplyOrderEmails } from '@/lib/supplies'

// Dashboard πλυντηρίου → «Προμήθειες».
//  GET  ?location=<id>[&probe=1] → { enabled } ή { enabled, products, billing, orders, live }
//  POST { locationId, items:[{variantId, qty}], payment, notes, billing } → νέα παραγγελία (email στον προμηθευτή)
// Πρόσβαση: κύριος λογαριασμός / μέλος του πλυντηρίου ή admin. Τιμές ΠΑΝΤΑ από τη βάση (ποτέ από τον client).
export const maxDuration = 30
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const r2 = (n: number) => Math.round(n * 100) / 100

async function access(locationId: string) {
  if (!UUID.test(locationId)) return null
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return null
  const admin = isAdminEmail(user.email)
  const { data: loc } = await db.from('locations').select('id, owner_id, name, address, city, postal_code, phone, email, afm, doy').eq('id', locationId).maybeSingle()
  if (!loc) return null
  if (!admin && !(await canManageLocation(db, user.id, locationId, loc.owner_id))) return null
  const cfg = await getSuppliesConfig(db)
  const enabled = admin || cfg.enabledLocations.includes(locationId)
  return { user, admin, loc, cfg, enabled }
}

// Στοιχεία τιμολογίου: από το πλυντήριο + επωνυμία από το υπογεγραμμένο συμφωνητικό (αν υπάρχει).
async function defaultBilling(loc: Record<string, unknown>, userEmail?: string | null) {
  let businessName = ''
  try {
    const { data } = await db.from('partner_contracts').select('fields').eq('location_id', loc.id as string).eq('status', 'signed').order('signed_at', { ascending: false }).limit(1).maybeSingle()
    businessName = String((data?.fields as { businessName?: string } | null)?.businessName || '')
  } catch { /* προαιρετικό */ }
  return {
    businessName: businessName || String(loc.name || ''),
    afm: String(loc.afm || ''), doy: String(loc.doy || ''),
    address: [loc.address, loc.postal_code, loc.city].filter(Boolean).join(', '),
    phone: String(loc.phone || ''), email: String(loc.email || userEmail || ''),
  }
}

export async function GET(req: NextRequest) {
  const locationId = req.nextUrl.searchParams.get('location') || ''
  const a = await access(locationId)
  if (!a) return NextResponse.json({ enabled: false }, { status: 403 })
  if (req.nextUrl.searchParams.get('probe')) return NextResponse.json({ enabled: a.enabled })
  if (!a.enabled) return NextResponse.json({ enabled: false })
  const [{ data: prods, error }, { data: orders }] = await Promise.all([
    db.from('supply_products').select('id, code, name, category, subcategory, brand, description, image_url, sort, supply_variants(id, package, price_ex, vat_pct, sort, is_active)')
      .eq('supplier', 'meintanis').eq('is_active', true).order('sort', { ascending: true }).limit(500),
    db.from('supply_orders').select('id, ref, created_at, status, test, payment_method, total, supply_order_items(name, package, qty)')
      .eq('location_id', locationId).order('created_at', { ascending: false }).limit(20),
  ])
  if (error) return NextResponse.json({ enabled: true, error: 'Τρέξε το supabase/supplies.sql — ' + error.message, products: [] })
  type V = { id: string; package: string; price_ex: number; vat_pct: number; sort: number; is_active: boolean }
  const products = (prods || []).map(p => ({
    ...p,
    supply_variants: undefined,
    variants: ((p as { supply_variants?: V[] }).supply_variants || []).filter(v => v.is_active).sort((x, y) => x.sort - y.sort)
      .map(v => ({ id: v.id, package: v.package, priceEx: Number(v.price_ex), vat: Number(v.vat_pct) })),
  })).filter(p => p.variants.length)
  return NextResponse.json({
    enabled: true, live: a.cfg.live, supplierName: a.cfg.supplierName,
    rules: { codFee: COD_FEE, bankOnlyAboveEx: BANK_ONLY_ABOVE_EX },
    products, billing: await defaultBilling(a.loc, a.user.email), orders: orders || [],
  })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({})) as {
    locationId?: string; items?: { variantId?: string; qty?: number }[]; payment?: string; notes?: string
    billing?: Record<string, string>
  }
  const locationId = String(b.locationId || '')
  const a = await access(locationId)
  if (!a || !a.enabled) return NextResponse.json({ error: 'Χωρίς πρόσβαση' }, { status: 403 })

  // Καλάθι: έγκυρα ids, ποσότητες 1–999, το πολύ 60 γραμμές.
  const want = new Map<string, number>()
  for (const it of (b.items || []).slice(0, 60)) {
    const id = String(it?.variantId || ''); const q = Math.floor(Number(it?.qty))
    if (UUID.test(id) && q > 0 && q <= 999) want.set(id, (want.get(id) || 0) + q)
  }
  if (!want.size) return NextResponse.json({ error: 'Το καλάθι είναι άδειο' }, { status: 400 })
  const payment = String(b.payment || '') as PaymentMethod
  if (!PAYMENT_METHODS.includes(payment)) return NextResponse.json({ error: 'Διάλεξε τρόπο πληρωμής' }, { status: 400 })

  // Στοιχεία τιμολογίου (υποχρεωτικά για να τιμολογήσει ο προμηθευτής).
  const bl = b.billing || {}
  const clean = (v: unknown, n: number) => String(v ?? '').replace(/[\u0000-\u001f]/g, ' ').trim().slice(0, n)
  const billing = {
    businessName: clean(bl.businessName, 120), afm: clean(bl.afm, 12).replace(/\D/g, ''), doy: clean(bl.doy, 60),
    address: clean(bl.address, 200), phone: clean(bl.phone, 30), email: clean(bl.email, 120),
  }
  if (!billing.businessName || !billing.address || !billing.phone) return NextResponse.json({ error: 'Συμπλήρωσε επωνυμία, διεύθυνση και τηλέφωνο' }, { status: 400 })
  if (!/^\d{9}$/.test(billing.afm)) return NextResponse.json({ error: 'Το ΑΦΜ πρέπει να έχει 9 ψηφία' }, { status: 400 })
  if (!billing.doy) return NextResponse.json({ error: 'Συμπλήρωσε ΔΟΥ' }, { status: 400 })
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(billing.email)) return NextResponse.json({ error: 'Λάθος email' }, { status: 400 })

  // Τιμές από τη βάση.
  const { data: vars, error: vErr } = await db.from('supply_variants')
    .select('id, package, price_ex, vat_pct, is_active, supply_products!inner(id, code, name, is_active, supplier)')
    .in('id', [...want.keys()])
  if (vErr) return NextResponse.json({ error: vErr.message }, { status: 500 })
  type Row = { id: string; package: string; price_ex: number; vat_pct: number; is_active: boolean; supply_products: { id: string; code: string | null; name: string; is_active: boolean; supplier: string } }
  const rows = ((vars || []) as unknown as Row[]).filter(v => v.is_active && v.supply_products?.is_active && v.supply_products.supplier === 'meintanis')
  if (rows.length !== want.size) return NextResponse.json({ error: 'Κάποιο προϊόν δεν είναι πια διαθέσιμο — ανανέωσε τη σελίδα' }, { status: 409 })

  const items = rows.map(v => {
    const qty = want.get(v.id)!; const unit = Number(v.price_ex); const vat = Number(v.vat_pct)
    const lineEx = r2(unit * qty); const lineTotal = r2(lineEx * (1 + vat / 100))
    return { variant_id: v.id, product_id: v.supply_products.id, code: v.supply_products.code, name: v.supply_products.name, package: v.package, qty, unit_ex: unit, vat_pct: vat, line_ex: lineEx, line_total: lineTotal }
  }).sort((x, y) => x.name.localeCompare(y.name, 'el'))
  const subtotalEx = r2(items.reduce((s, i) => s + i.line_ex, 0))
  const vatTotal = r2(items.reduce((s, i) => s + (i.line_total - i.line_ex), 0))
  if (subtotalEx > BANK_ONLY_ABOVE_EX && payment !== 'bank') return NextResponse.json({ error: `Πάνω από ${BANK_ONLY_ABOVE_EX}€ χωρίς ΦΠΑ η πληρωμή γίνεται μόνο με κατάθεση` }, { status: 400 })
  const codFee = payment === 'cod' ? COD_FEE : 0
  const total = r2(subtotalEx + vatTotal + codFee)

  const ref = 'WSP-' + Math.random().toString(36).slice(2, 8).toUpperCase()
  const live = a.cfg.live
  const emailTo = live ? a.cfg.orderTo : a.cfg.testTo
  const { data: order, error: oErr } = await db.from('supply_orders').insert({
    ref, supplier: 'meintanis', location_id: locationId, user_id: a.user.id, status: 'sent', test: !live,
    payment_method: payment, notes: clean(b.notes, 1000) || null, subtotal_ex: subtotalEx, vat_total: vatTotal, cod_fee: codFee, total,
    billing, email_to: emailTo,
  }).select('id, ref, created_at').single()
  if (oErr || !order) return NextResponse.json({ error: oErr?.message || 'Αποτυχία' }, { status: 500 })
  const { error: iErr } = await db.from('supply_order_items').insert(items.map(i => ({ ...i, order_id: order.id })))
  if (iErr) {
    await db.from('supply_orders').delete().eq('id', order.id)
    return NextResponse.json({ error: iErr.message }, { status: 500 })
  }

  const sent = await sendSupplyOrderEmails({
    ref, live, supplierTo: emailTo, testTo: a.cfg.testTo, supplierName: a.cfg.supplierName,
    locationName: String(a.loc.name || ''), billing, items, subtotalEx, vatTotal, codFee, total, payment, notes: clean(b.notes, 1000),
    createdAt: order.created_at,
  })
  await db.from('supply_orders').update({ status: sent.ok ? 'sent' : 'failed', email_id: sent.id || null }).eq('id', order.id)
  if (!sent.ok) return NextResponse.json({ error: 'Η παραγγελία καταχωρήθηκε αλλά το email απέτυχε — θα την ελέγξουμε', ref }, { status: 502 })
  return NextResponse.json({ ok: true, ref, total, test: !live })
}
