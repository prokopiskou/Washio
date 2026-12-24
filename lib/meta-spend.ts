import type { SupabaseClient } from '@supabase/supabase-js'

// Κόστος διαφήμισης ανά μέρα από το Meta → ad_spend (source 'meta').
// Κλειδί: env META_ADS_TOKEN ή «Σύνδεση Meta» στο admin (app_settings 'meta_ads_token').
// Τρέχει το πολύ κάθε 20' (κοιτάει το τελευταίο updated_at). Αν αποτύχει, μένουν τα παλιά νούμερα.
const ACCOUNT = 'act_1007918605199290'
const GRAPH = 'https://graph.facebook.com/v21.0'

export async function syncMetaSpend(db: SupabaseClient, days = 10, force = false): Promise<{ ok: boolean; rows?: number; error?: string }> {
  try {
    if (!force) {
      const { data: last } = await db.from('ad_spend').select('updated_at').eq('source', 'meta').order('updated_at', { ascending: false }).limit(1).maybeSingle()
      if (last?.updated_at && Date.now() - Date.parse(last.updated_at) < 20 * 60_000) return { ok: true, rows: 0 }
    }
    let token = process.env.META_ADS_TOKEN
    if (!token) {
      const { data: t } = await db.from('app_settings').select('value').eq('key', 'meta_ads_token').maybeSingle()
      token = (t?.value as { token?: string } | null)?.token
    }
    if (!token) return { ok: false, error: 'no token' }
    const ymd = (t: number) => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date(t))
    const range = JSON.stringify({ since: ymd(Date.now() - (days - 1) * 864e5), until: ymd(Date.now()) })
    const url = `${GRAPH}/${ACCOUNT}/insights?level=account&fields=spend&time_increment=1&limit=100`
      + `&time_range=${encodeURIComponent(range)}&access_token=${encodeURIComponent(token)}`
    const ctl = new AbortController(); const to = setTimeout(() => ctl.abort(), 8000)
    const j = await fetch(url, { signal: ctl.signal, cache: 'no-store' }).then(r => r.json()).finally(() => clearTimeout(to)) as
      { data?: { date_start: string; spend: string }[]; error?: { message?: string } }
    if (!j.data) return { ok: false, error: j.error?.message || 'no data' }
    const now = new Date().toISOString()
    const rows = j.data.map(r => ({ day: r.date_start, amount: Number(r.spend) || 0, source: 'meta', updated_at: now }))
    if (rows.length) await db.from('ad_spend').upsert(rows, { onConflict: 'day' })
    return { ok: true, rows: rows.length }
  } catch (e) {
    return { ok: false, error: String(e) }
  }
}
