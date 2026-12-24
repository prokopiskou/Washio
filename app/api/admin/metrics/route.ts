import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { windowStats, compare, verdict, logChange } from '@/lib/metrics'
import { isInternalEmail } from '@/lib/internal'
import { syncMetaSpend } from '@/lib/meta-spend'

// Admin → «Μετρήσεις»
//  GET  → { daily[], changes[] (με πριν/μετά + ετυμηγορία) }
//  POST { action: 'change', title, area, at? } · { action: 'spend', day, amount } · { action: 'delete_change', id }
export const maxDuration = 60
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function adminUser() {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  return user && isAdminEmail(user.email) ? user : null
}

export async function GET() {
  if (!(await adminUser())) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })
  // Κόστος διαφήμισης αυτόματα από το Meta (κάθε 20' το πολύ) — πριν διαβάσουμε τα νούμερα.
  const meta = await syncMetaSpend(db)
  const [{ data: dailyRaw, error: dErr }, { data: changes }, { data: acq }] = await Promise.all([
    db.rpc('metrics_daily', { p_days: 21 }),
    db.from('change_log').select('*').order('at', { ascending: false }).limit(25),
    db.rpc('metrics_acq', { p_days: 21 }),
  ])
  // Εγγραφές / από διαφήμιση / κρατήσεις από διαφήμιση / μέσο καλάθι (supabase/metrics_acq.sql)
  const acqBy = new Map(((acq || []) as { d: string }[]).map(a => [String(a.d), a]))
  const daily = ((dailyRaw || []) as { d: string }[]).map(x => ({ ...(acqBy.get(String(x.d)) || {}), ...x }))
  if (dErr) return NextResponse.json({ error: 'Τρέξε το supabase/metrics.sql — ' + dErr.message }, { status: 500 })
  const now = Date.now()
  const evaluated = await Promise.all((changes || []).slice(0, 15).map(async (c: { id: string; at: string; title: string; area: string | null; source: string }) => {
    const at = new Date(c.at).getTime()
    const end = Math.min(at + 7 * 864e5, now)
    if (end - at < 3 * 3600_000) return { ...c, days: 0, rows: [], verdict: { text: 'Μόλις άρχισε', tone: 'wait' } }
    const [before, after] = await Promise.all([
      windowStats(db, new Date(at - 7 * 864e5), new Date(end - 7 * 864e5)),
      windowStats(db, new Date(at), new Date(end)),
    ])
    const days = Math.round((end - at) / 864e5 * 10) / 10
    const rows = compare(before, after)
    return { ...c, days, before, after, rows, verdict: verdict(c.area, rows, days) }
  }))
  const rows = await platformBookings()
  return NextResponse.json({ daily, meta, changes: evaluated, cac: await cacSeries(rows), retention: retentionCohorts(rows), repeat: repeatStats(rows), app: await appFunnel() })
}

type BRow = { id: string; user_id: string | null; location_id: string | null; created_at: string; status?: string; slot_date?: string; checked_in_at?: string | null; profiles: { email?: string | null } | null }

// Κρατήσεις app (όχι χειροκίνητες, όχι ακυρωμένες, όχι ομάδα) — με σειρά.
async function platformBookings(): Promise<BRow[]> {
  const rows: BRow[] = []
  for (let from = 0; from < 100000; from += 1000) {
    const { data, error } = await db.from('bookings').select('id, user_id, location_id, created_at, status, slot_date, checked_in_at, profiles(email)')
      .or('source.is.null,source.eq.platform').neq('status', 'cancelled')
      .order('created_at', { ascending: true }).order('id', { ascending: true }).range(from, from + 999)
    if (error) break
    rows.push(...((data || []) as unknown as BRow[]))
    if (!data || data.length < 1000) break
  }
  return rows.filter(b => !isInternalEmail(b.profiles?.email))
}

// Επαναλαμβανόμενες κρατήσεις: εβδομαδιαίες ομάδες (εβδομάδα 1ης κράτησης) → % που ξανάκλεισαν μέσα από το Washio
// σε 30 / 60 μέρες (μετράει μόνο όταν έχουν περάσει οι μέρες), και πόσοι στο ίδιο πλυντήριο.
function retentionCohorts(all: BRow[]) {
  const now = Date.now()
  // Μόνο ΟΛΟΚΛΗΡΩΜΕΝΑ πλυσίματα: σκαναρισμένα ή επιβεβαιωμένα με μέρα που πέρασε (όχι no-show / μελλοντικά).
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())
  const rows = all.filter(b => b.checked_in_at || ((b.status === 'confirmed' || b.status === 'completed') && (b.slot_date || '') < today))
    .map(b => ({ ...b, created_at: b.slot_date ? `${b.slot_date}T12:00:00Z` : b.created_at }))
    .sort((a, b) => a.created_at.localeCompare(b.created_at))
  const byUser = new Map<string, BRow[]>()
  for (const b of rows) if (b.user_id) { const a = byUser.get(b.user_id) || []; a.push(b); byUser.set(b.user_id, a) }
  const monday = (t: number) => { const d = new Date(t); const wd = (d.getUTCDay() + 6) % 7; return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - wd)).toISOString().slice(0, 10) }
  // Όλες οι κρατήσεις κάθε χρήστη (και μελλοντικές), χωρίς no-show — για «ήδη ξανάκλεισαν».
  const allBy = new Map<string, BRow[]>()
  for (const b of all) if (b.user_id && b.status !== 'no_show') { const a = allBy.get(b.user_id) || []; a.push(b); allBy.set(b.user_id, a) }
  const coh = new Map<string, { users: number; r30: number; n30: number; r60: number; n60: number; same: number; any: number; soFar: number }>()
  for (const [uid, list] of byUser.entries()) {
    const first = Date.parse(list[0].created_at)
    const later = list.filter(b => Date.parse(b.created_at) > first)
    const k = monday(first)
    const c = coh.get(k) || { users: 0, r30: 0, n30: 0, r60: 0, n60: 0, same: 0, any: 0, soFar: 0 }
    c.users++
    const firstSlot = list[0].slot_date || ''
    if ((allBy.get(uid) || []).some(b => b.id !== list[0].id && (b.slot_date || '') >= firstSlot)) c.soFar++
    if (now - first >= 30 * 864e5) { c.n30++; if (later.some(b => Date.parse(b.created_at) <= first + 30 * 864e5)) c.r30++ }
    if (now - first >= 60 * 864e5) { c.n60++; if (later.some(b => Date.parse(b.created_at) <= first + 60 * 864e5)) c.r60++ }
    if (later.length) { c.any++; if (later.some(b => b.location_id === list[0].location_id)) c.same++ }
    coh.set(k, c)
  }
  return [...coh.entries()].sort((a, b) => b[0].localeCompare(a[0])).slice(0, 12).map(([week, c]) => ({ week, ...c }))
}

// Επαναλαμβανόμενοι: % κρατήσεων (7 / 30 μέρες) από πελάτες που είχαν ήδη κλείσει πριν μέσα από το Washio,
// και πόσοι πελάτες έχουν ≥2 κρατήσεις (χωρίς ακυρωμένες / no-show).
function repeatStats(all: BRow[]) {
  const rows = all.filter(b => b.user_id && b.status !== 'no_show')
  const seen = new Set<string>(), count = new Map<string, number>()
  const now = Date.now()
  const w = { b7: 0, r7: 0, b30: 0, r30: 0 }
  for (const b of rows) { // ήδη ταξινομημένα κατά created_at
    const uid = b.user_id as string, t = Date.parse(b.created_at), rep = seen.has(uid)
    if (now - t <= 7 * 864e5) { w.b7++; if (rep) w.r7++ }
    if (now - t <= 30 * 864e5) { w.b30++; if (rep) w.r30++ }
    seen.add(uid); count.set(uid, (count.get(uid) || 0) + 1)
  }
  const customers = count.size, repeaters = [...count.values()].filter(n => n >= 2).length
  return { ...w, customers, repeaters }
}

// CAC: ανά μέρα (Ελλάδα) — κόστος διαφήμισης, κρατήσεις app (χωρίς ακυρωμένες / ομάδα),
// νέοι πελάτες (1η κράτηση του χρήστη ΕΚΕΙΝΗ τη μέρα). Από την 1η μέρα με κόστος διαφήμισης.
async function cacSeries(rows: BRow[]) {
  const ymd = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date(iso))
  const { data: spend } = await db.from('ad_spend').select('day, amount').order('day', { ascending: true })
  if (!spend?.length) return []
  const seen = new Set<string>()
  const by = new Map<string, { bookings: number; new_customers: number }>()
  for (const b of rows) {
    const d = ymd(b.created_at)
    const e = by.get(d) || { bookings: 0, new_customers: 0 }
    e.bookings++
    if (b.user_id && !seen.has(b.user_id)) { seen.add(b.user_id); e.new_customers++ }
    by.set(d, e)
  }
  const start = String(spend[0].day), today = ymd(new Date().toISOString())
  const sp = new Map(spend.map(s => [String(s.day), Number(s.amount) || 0]))
  const out: { d: string; spend: number; bookings: number; new_customers: number }[] = []
  for (let t = Date.parse(start + 'T12:00:00Z'); ; t += 864e5) {
    const d = new Date(t).toISOString().slice(0, 10)
    if (d > today) break
    out.push({ d, spend: sp.get(d) || 0, ...(by.get(d) || { bookings: 0, new_customers: 0 }) })
  }
  return out
}

export async function POST(req: NextRequest) {
  const user = await adminUser()
  if (!user) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })
  const b = await req.json().catch(() => ({})) as { action?: string; title?: string; area?: string; at?: string; day?: string; amount?: number; id?: string }
  if (b.action === 'change') {
    if (!b.title?.trim()) return NextResponse.json({ error: 'Γράψε τι άλλαξε' }, { status: 400 })
    await logChange(db, { title: b.title.trim(), area: b.area, source: 'admin', by: user.email, at: b.at })
    return NextResponse.json({ ok: true })
  }
  if (b.action === 'spend') {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(String(b.day)) || !(Number(b.amount) >= 0)) return NextResponse.json({ error: 'Λάθος μέρα/ποσό' }, { status: 400 })
    const { error } = await db.from('ad_spend').upsert({ day: b.day, amount: Number(b.amount), source: 'manual', updated_at: new Date().toISOString() })
    return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true })
  }
  if (b.action === 'delete_change') {
    const { error } = await db.from('change_log').delete().eq('id', b.id || '')
    return error ? NextResponse.json({ error: error.message }, { status: 500 }) : NextResponse.json({ ok: true })
  }
  return NextResponse.json({ error: 'Άγνωστη ενέργεια' }, { status: 400 })
}

// Εφαρμογή (30 μέρες): συσκευές που την άνοιξαν → με λογαριασμό → με κράτηση (supabase/app_installs.sql).
async function appFunnel() {
  try {
    const since = new Date(Date.now() - 30 * 864e5).toISOString()
    const { data, error } = await db.from('app_installs').select('platform, user_id').gte('first_open_at', since).limit(20000)
    if (error) return null
    const list = (data || []) as { platform: string; user_id: string | null }[]
    const users = [...new Set(list.map(r => r.user_id).filter((x): x is string => !!x))]
    const booked = new Set<string>()
    for (let i = 0; i < users.length; i += 300) {
      const { data: bk } = await db.from('bookings').select('user_id').in('user_id', users.slice(i, i + 300)).neq('status', 'cancelled')
      for (const b of (bk || []) as { user_id: string }[]) booked.add(b.user_id)
    }
    return { opened: list.length, ios: list.filter(r => r.platform === 'ios').length, android: list.filter(r => r.platform === 'android').length, withUser: list.filter(r => r.user_id).length, booked: booked.size }
  } catch { return null }
}
