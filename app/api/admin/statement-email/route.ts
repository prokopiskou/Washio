import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { isAdminEmail } from '@/lib/admins'
import { billingOwnerIds } from '@/lib/location-access'

// Admin → email εκκαθάρισης/τιμολογίου προς τον ιδιοκτήτη πλυντηρίου, με συνημμένα PDF
// (τιμολόγιο από timologio ΑΑΔΕ + αναλυτική εκκαθάριση).
// POST multipart: locationIds (JSON array), subject, html, files[] (PDF, ≤ 5 × 4MB)
// Ο παραλήπτης βρίσκεται ΠΑΝΤΑ από τη βάση (ιδιοκτήτης/υπεύθυνος οικονομικών) — ποτέ από τον client.
export const maxDuration = 30
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const resend = new Resend(process.env.RESEND_API_KEY)

export async function POST(req: NextRequest) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user || !isAdminEmail(user.email)) return NextResponse.json({ error: 'Μόνο για admin' }, { status: 403 })

  const fd = await req.formData()
  let ids: string[] = []
  try { ids = JSON.parse(String(fd.get('locationIds') || '[]')).map(String) } catch { /* */ }
  const subject = String(fd.get('subject') || '').slice(0, 200)
  const html = String(fd.get('html') || '')
  const dryRun = fd.get('dryRun') === '1'
  if (!ids.length || !subject || !html) return NextResponse.json({ error: 'Λείπουν στοιχεία' }, { status: 400 })

  const { data: locs } = await admin.from('locations').select('id, owner_id').in('id', ids)
  if (!locs?.length) return NextResponse.json({ error: 'Δεν βρέθηκε πλυντήριο' }, { status: 404 })
  const bill = await billingOwnerIds(admin, locs as { id: string; owner_id: string | null }[])
  const owners = [...new Set(locs.map(l => bill.get(l.id) ?? l.owner_id).filter(Boolean) as string[])]
  if (owners.length !== 1) return NextResponse.json({ error: 'Διαφορετικοί ιδιοκτήτες — ένα email ανά ιδιοκτήτη' }, { status: 400 })
  const { data: u } = await admin.auth.admin.getUserById(owners[0])
  const to = u?.user?.email
  if (!to) return NextResponse.json({ error: 'Δεν βρέθηκε email ιδιοκτήτη' }, { status: 404 })

  const attachments: { filename: string; content: string }[] = []
  for (const f of fd.getAll('files').slice(0, 5)) {
    if (!(f instanceof File) || f.size > 4_000_000) continue
    attachments.push({ filename: f.name, content: Buffer.from(await f.arrayBuffer()).toString('base64') })
  }
  if (dryRun) return NextResponse.json({ ok: true, dryRun: true, to: to.replace(/^(.).*@/, '$1…@'), attachments: attachments.map(a => a.filename) })

  const { data, error } = await resend.emails.send({
    from: 'Washio <noreply@washio.gr>', to: [to], bcc: ['support@washio.gr'], replyTo: 'support@washio.gr',
    subject, html, attachments,
  })
  if (error) return NextResponse.json({ error: error.message }, { status: 502 })
  return NextResponse.json({ ok: true, id: data?.id, to: to.replace(/^(.).*@/, '$1…@'), attachments: attachments.map(a => a.filename) })
}
