import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { sendPush } from '@/lib/push'
import { escapeHtml } from '@/lib/escape-html'

// Admin: ειδοποίηση πλυντηρίων που τους χρωστάμε εισπράξεις καρτών αλλά ΔΕΝ έχουμε IBAN.
// POST { items: [{ locationId, amount }] } → push + email στον ιδιοκτήτη με link στη φόρμα IBAN του dashboard.
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const LINK = 'https://www.washio.gr/dashboard?iban=1'
const eur = (n: number) => `€${n.toFixed(2).replace('.', ',')}`

export async function POST(req: NextRequest) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user || !isAdminEmail(user.email)) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })
  const b = await req.json().catch(() => ({})) as { items?: { locationId: string; amount: number }[] }
  const items = (b.items || []).slice(0, 50)
  const resend = process.env.RESEND_API_KEY ? new Resend(process.env.RESEND_API_KEY) : null
  const out: { location: string; push: boolean; email: string | null; error?: string }[] = []
  for (const it of items) {
    const { data: l } = await admin.from('locations').select('id, name, owner_id, iban').eq('id', it.locationId).maybeSingle()
    if (!l?.owner_id) { out.push({ location: it.locationId, push: false, email: null, error: 'χωρίς ιδιοκτήτη' }); continue }
    const amount = Number(it.amount) || 0
    const name = String(l.name || '').trim()
    let push = false
    try {
      await sendPush(l.owner_id, {
        title: `💶 Έχεις ${eur(amount)} να πάρεις από το Washio`,
        body: 'Συμπλήρωσε IBAN και δικαιούχο για να σου στείλουμε τα χρήματα από τις πληρωμές με κάρτα.',
        url: '/dashboard?iban=1',
      })
      push = true
    } catch { /* χωρίς push */ }
    const { data: u } = await admin.auth.admin.getUserById(l.owner_id)
    const to = u?.user?.email || null
    let error: string | undefined
    if (to && resend) {
      const { error: e } = await resend.emails.send({
        from: 'Washio <noreply@washio.gr>', to: [to], replyTo: 'support@washio.gr',
        subject: `💶 ${name}: έχετε ${eur(amount)} να πάρετε, χρειαζόμαστε το IBAN σας`,
        html: `<div style="font-family:-apple-system,Segoe UI,Arial,sans-serif;max-width:520px;margin:0 auto;padding:24px;color:#10182A;">
          <h2 style="margin:0 0 12px;font-size:20px;">Έχετε ${eur(amount)} να πάρετε από το Washio</h2>
          <p style="margin:0 0 12px;font-size:15px;line-height:1.55;color:#334155;">Πελάτες του <b>${escapeHtml(name)}</b> πλήρωσαν με κάρτα μέσα από την εφαρμογή. Για να σας μεταφέρουμε τα χρήματα (μετά την προμήθεια), χρειαζόμαστε τον τραπεζικό σας λογαριασμό.</p>
          <p style="margin:0 0 18px;font-size:15px;line-height:1.55;color:#334155;">Συμπληρώστε <b>IBAN</b> και <b>όνομα δικαιούχου</b> στο dashboard σας, σε 30 δευτερόλεπτα:</p>
          <a href="${LINK}" style="display:block;background:#10182A;color:#fff;text-align:center;padding:15px;border-radius:12px;text-decoration:none;font-size:15px;font-weight:600;">Συμπλήρωση IBAN →</a>
          <p style="margin:16px 0 0;font-size:13px;color:#6B7280;">Ή απαντήστε σε αυτό το email με το IBAN και το όνομα δικαιούχου.</p>
          <p style="margin:18px 0 0;font-size:13px;color:#6B7280;">Για οποιαδήποτε απορία: support@washio.gr</p></div>`,
      })
      if (e) error = String(e.message || e)
    }
    out.push({ location: name, push, email: to, ...(error ? { error } : {}) })
  }
  return NextResponse.json({ ok: true, sent: out })
}
