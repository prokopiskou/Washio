import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'

// ============================================================
// «Σύνδεση Meta» για την αυτόματη παύση διαφημίσεων στη βροχή (api/cron/ad-weather) —
// ΧΩΡΙΣ System User στο Business Settings, χωρίς SMS, χωρίς copy-paste κλειδιού.
// Facebook Login for Business, app «Washio Leads», configuration με System-user token
// (ad accounts · ads_management + ads_read). Το κλειδί αποθηκεύεται στο app_settings 'meta_ads_token'.
//   GET  /api/admin/meta-connect            (admin) → login Meta
//   GET  /api/admin/meta-connect?code=…     (επιστροφή από Meta) → ανταλλαγή → αποθήκευση → /admin
// Ρύθμιση: META_LOGIN_CONFIG_ID (ή η σταθερά πιο κάτω) · Valid OAuth Redirect URI στο app:
//   https://www.washio.gr/api/admin/meta-connect
// ============================================================

const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const APP_ID = '1424786949635522' // Washio Leads
const CONFIG_ID = process.env.META_LOGIN_CONFIG_ID || '1609206627561167' // «Washio ads weather pause»
const REDIRECT = 'https://www.washio.gr/api/admin/meta-connect'
const GRAPH = 'https://graph.facebook.com/v21.0'

export async function GET(req: NextRequest) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user || !isAdminEmail(user.email)) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })

  const sp = req.nextUrl.searchParams
  const code = sp.get('code')
  if (!code) {
    if (!CONFIG_ID) return NextResponse.json({ error: 'Λείπει το META_LOGIN_CONFIG_ID' }, { status: 500 })
    const state = crypto.randomUUID()
    const url = `https://www.facebook.com/v21.0/dialog/oauth?client_id=${APP_ID}&config_id=${CONFIG_ID}`
      + `&response_type=code&override_default_response_type=true&redirect_uri=${encodeURIComponent(REDIRECT)}&state=${state}`
    const res = NextResponse.redirect(url, 302)
    res.cookies.set('ws_meta_state', state, { path: '/', maxAge: 600, httpOnly: true, sameSite: 'lax', secure: true })
    return res
  }

  if (!sp.get('state') || sp.get('state') !== req.cookies.get('ws_meta_state')?.value) {
    return NextResponse.json({ error: 'Λάθος state — ξαναδοκίμασε από το admin' }, { status: 400 })
  }
  const secret = process.env.META_APP_SECRET
  if (!secret) return NextResponse.json({ error: 'Λείπει το META_APP_SECRET' }, { status: 500 })
  const r = await fetch(`${GRAPH}/oauth/access_token?client_id=${APP_ID}&client_secret=${secret}&redirect_uri=${encodeURIComponent(REDIRECT)}&code=${encodeURIComponent(code)}`)
  const j = await r.json().catch(() => ({})) as { access_token?: string; error?: { message?: string } }
  if (!j.access_token) return NextResponse.json({ error: j.error?.message || 'Δεν δόθηκε κλειδί' }, { status: 400 })

  // Έλεγχος: βλέπει τον λογαριασμό Washio;
  const chk = await fetch(`${GRAPH}/act_1007918605199290?fields=name&access_token=${j.access_token}`).then(x => x.json()).catch(() => ({})) as { name?: string }
  await db.from('app_settings').upsert({
    key: 'meta_ads_token',
    value: { token: j.access_token, by: user.email, at: new Date().toISOString(), account: chk?.name || null },
    updated_at: new Date().toISOString(),
  }, { onConflict: 'key' })
  const res = NextResponse.redirect(new URL(`/admin?meta=${chk?.name ? 'ok' : 'noaccount'}`, req.url), 302)
  res.cookies.delete('ws_meta_state')
  return res
}
