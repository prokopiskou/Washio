import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { type WxDay, isWet } from '@/lib/weather'
import { athensToday } from '@/lib/time'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'

// ============================================================
// Αυτόματη παύση διαφημίσεων όταν βρέχει (Meta Marketing API).
// Γιατί: σε μέρες ≥5mm τα πλυσίματα πέφτουν ~39% (lib/weather.ts) — οι διαφημίσεις τρώνε budget
// σε κόσμο που δεν θα πλύνει. 9–23/11 (στεγνό) 11,7 κρατήσεις/μέρα · 24/11–1/12 (βροχή) 4,3.
//
// Κανόνες (ασφάλεια πρώτα):
//  • Παύει ΜΟΝΟ καμπάνιες που είναι ACTIVE τη στιγμή του ελέγχου και τις σημειώνει ως «paused_by_weather».
//  • Ξανανοίγει ΜΟΝΟ όσες έκλεισε η ίδια. Ό,τι έκλεισε ο άνθρωπος με το χέρι ΔΕΝ το αγγίζει ποτέ.
//  • Αν ο άνθρωπος ξανανοίξει μέσα στη βροχή, δεν την ξανακλείνει την ίδια μέρα (override).
//  • Βρεγμένη μέρα = ΔΥΝΑΤΗ βροχή σήμερα (≥5mm ή καταιγίδα — ίδιο κριτήριο με το «Μην πλύνεις»).
//    Μετά τις 15:00 κοιτάμε και το αύριο: αν αύριο βρέχει δυνατά, κλείνει από το απόγευμα.
//
// Ρύθμιση: app_settings 'ad_weather' = { enabled, campaigns: [{ id, name, lat, lng }] }
// Κατάσταση: app_settings 'ad_weather_state' = { paused: { id: day }, override: { id: day }, log: [...] }
// Χρειάζεται env META_ADS_TOKEN (System User token με ads_management) — χωρίς αυτό δεν κάνει τίποτα.
// GET (cron, κάθε 60') · POST (admin) → preview χωρίς αλλαγές.
// ============================================================

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const GRAPH = 'https://graph.facebook.com/v21.0'
const TOKEN = process.env.META_ADS_TOKEN

type Cfg = { enabled?: boolean; campaigns?: { id: string; name?: string; lat: number; lng: number }[] }
type State = { paused?: Record<string, string>; override?: Record<string, string>; log?: { at: string; id: string; action: string; why: string }[] }

const DEFAULT_CFG: Cfg = {
  enabled: true,
  campaigns: [
    { id: '52697019659084', name: 'washio_local_booking', lat: 37.95, lng: 23.73 },
    { id: '52703689732284', name: 'washio_thessaloniki', lat: 40.64, lng: 22.94 },
  ],
}

async function forecast(lat: number, lng: number): Promise<WxDay[]> {
  const r = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${lat.toFixed(2)}&longitude=${lng.toFixed(2)}&daily=weather_code,precipitation_probability_max,precipitation_sum&timezone=Europe%2FAthens&forecast_days=3`)
  if (!r.ok) return []
  const d = (await r.json())?.daily || {}
  return (d.time || []).map((date: string, i: number) => {
    const code = Number(d.weather_code?.[i]) || 0, prob = Number(d.precipitation_probability_max?.[i]) || 0, mm = Number(d.precipitation_sum?.[i]) || 0
    return { date, prob, mm, kind: code >= 95 ? 'storm' : mm >= 5 || (mm >= 2 && prob >= 60) ? 'rain' : code <= 1 ? 'sun' : 'cloud' } as WxDay
  })
}

async function metaStatus(id: string): Promise<string | null> {
  const r = await fetch(`${GRAPH}/${id}?fields=status&access_token=${TOKEN}`)
  if (!r.ok) return null
  return (await r.json())?.status ?? null
}
async function metaSet(id: string, status: 'ACTIVE' | 'PAUSED'): Promise<boolean> {
  const r = await fetch(`${GRAPH}/${id}`, {
    method: 'POST', headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ status, access_token: TOKEN! }).toString(),
  })
  return r.ok
}

async function run(dry: boolean) {
  if (!TOKEN) return { skipped: 'no META_ADS_TOKEN' }
  const [{ data: c }, { data: s }] = await Promise.all([
    db.from('app_settings').select('value').eq('key', 'ad_weather').maybeSingle(),
    db.from('app_settings').select('value').eq('key', 'ad_weather_state').maybeSingle(),
  ])
  const cfg: Cfg = { ...DEFAULT_CFG, ...((c?.value as Cfg) || {}) }
  if (!cfg.enabled) return { skipped: 'disabled' }
  const st: State = { paused: {}, override: {}, log: [], ...((s?.value as State) || {}) }
  const today = athensToday()
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Athens', hour: '2-digit', hourCycle: 'h23' }).format(new Date()))
  const out: Record<string, unknown>[] = []

  for (const camp of cfg.campaigns || []) {
    const days = await forecast(camp.lat, camp.lng).catch(() => [] as WxDay[])
    if (!days.length) { out.push({ id: camp.id, skipped: 'no forecast' }); continue }
    const t0 = days.find(d => d.date === today)
    const t1 = days.find(d => d.date > today)
    const wetToday = isWet(t0)
    const wetTomorrowEve = h >= 15 && isWet(t1)
    const wet = wetToday || wetTomorrowEve
    const why = wetToday ? `σήμερα ${t0?.mm}mm` : wetTomorrowEve ? `αύριο ${t1?.mm}mm` : `στεγνό (${t0?.mm ?? 0}mm)`
    const status = await metaStatus(camp.id)
    const ours = !!st.paused![camp.id]

    // Ο άνθρωπος την ξανάνοιξε ενώ την είχαμε κλείσει εμείς → σεβόμαστε, όχι ξανά σήμερα.
    if (ours && status === 'ACTIVE') { delete st.paused![camp.id]; st.override![camp.id] = today }

    let action = 'none'
    if (wet && status === 'ACTIVE' && st.override![camp.id] !== today) {
      action = 'pause'
      if (!dry && await metaSet(camp.id, 'PAUSED')) st.paused![camp.id] = today
    } else if (!wet && ours && status === 'PAUSED') {
      action = 'resume'
      if (!dry && await metaSet(camp.id, 'ACTIVE')) delete st.paused![camp.id]
    }
    if (action !== 'none') st.log = [{ at: new Date().toISOString(), id: camp.id, action, why }, ...(st.log || [])].slice(0, 60)
    out.push({ id: camp.id, name: camp.name, status, wet, why, action })
  }
  // Παλιά overrides φεύγουν.
  for (const [k, v] of Object.entries(st.override || {})) if (v !== today) delete st.override![k]
  if (!dry) await db.from('app_settings').upsert({ key: 'ad_weather_state', value: st, updated_at: new Date().toISOString() }, { onConflict: 'key' })
  return { ok: true, dry, today, campaigns: out }
}

export async function GET(req: NextRequest) {
  if (req.headers.get('authorization') !== `Bearer ${process.env.CRON_SECRET}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  return NextResponse.json(await run(false))
}

export async function POST() {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user || !isAdminEmail(user.email)) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })
  return NextResponse.json(await run(true))
}
