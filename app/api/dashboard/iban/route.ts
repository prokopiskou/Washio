import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { canManageLocation } from '@/lib/location-access'
import { cleanIban, ibanValid, maskIban } from '@/lib/iban'
import { alertCritical } from '@/lib/alert'

// IBAN + δικαιούχος για απόδοση εισπράξεων καρτών/πακέτων. Μόνο server-side (service role).
// GET ?locationId → { hasIban, masked, holder } · POST { locationId, iban, holder }
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

async function auth(locationId: string) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return null
  return (await canManageLocation(admin, user.id, locationId)) ? user : null
}

export async function GET(req: NextRequest) {
  const locationId = String(req.nextUrl.searchParams.get('locationId') || '')
  if (!(await auth(locationId))) return NextResponse.json({ error: 'Χωρίς πρόσβαση' }, { status: 403 })
  const { data } = await admin.from('locations').select('iban, iban_holder').eq('id', locationId).maybeSingle()
  let iban = cleanIban(data?.iban)
  if (!ibanValid(iban)) {
    const { data: o } = await admin.from('partner_onboarding').select('iban').eq('notes', locationId).limit(1).maybeSingle()
    iban = ibanValid(o?.iban) ? cleanIban(o?.iban) : ''
  }
  return NextResponse.json({ hasIban: !!iban, masked: maskIban(iban), holder: String(data?.iban_holder || '') }, { headers: { 'Cache-Control': 'private, no-store' } })
}

export async function POST(req: NextRequest) {
  const b = await req.json().catch(() => ({})) as { locationId?: string; iban?: string; holder?: string }
  const locationId = String(b.locationId || '')
  const user = await auth(locationId)
  if (!user) return NextResponse.json({ error: 'Χωρίς πρόσβαση' }, { status: 403 })
  const iban = cleanIban(b.iban)
  const holder = String(b.holder || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 80)
  if (!ibanValid(iban)) return NextResponse.json({ error: 'Το IBAN δεν είναι σωστό. Έλεγξέ το (GR + 25 ψηφία).' }, { status: 400 })
  if (holder.length < 3) return NextResponse.json({ error: 'Γράψε το όνομα του δικαιούχου του λογαριασμού.' }, { status: 400 })
  const { error } = await admin.from('locations').update({ iban, iban_holder: holder }).eq('id', locationId)
  if (error) return NextResponse.json({ error: 'Σφάλμα αποθήκευσης. Δοκίμασε ξανά.' }, { status: 500 })
  const { data: l } = await admin.from('locations').select('name').eq('id', locationId).maybeSingle()
  void alertCritical('IBAN πλυντηρίου', `${l?.name || locationId}: ${maskIban(iban)} · δικαιούχος ${holder} · από ${user.email || user.id}`)
  return NextResponse.json({ ok: true, masked: maskIban(iban), holder })
}
