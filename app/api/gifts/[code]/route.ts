import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { claimGift, giftPublic } from '@/lib/gifts'

// GET  → δημόσια στοιχεία δώρου (χωρίς στοιχεία επικοινωνίας)
// POST → παραλαβή από τον συνδεδεμένο χρήστη
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })
const valid = (c: string) => /^[A-Z0-9]{6,16}$/.test(c)

export async function GET(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase()
  if (!valid(code)) return NextResponse.json({ error: 'Δεν βρέθηκε' }, { status: 404 })
  const g = await giftPublic(admin, code)
  if (!g) return NextResponse.json({ error: 'Το δώρο δεν βρέθηκε' }, { status: 404 })
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  const { senderId, claimedBy, ...pub } = g
  return NextResponse.json({ ...pub, mine: !!user && claimedBy === user.id, isSender: !!user && senderId === user.id, signedIn: !!user })
}

export async function POST(_req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const code = (await params).code.toUpperCase()
  if (!valid(code)) return NextResponse.json({ error: 'Δεν βρέθηκε' }, { status: 404 })
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
  const r = await claimGift(admin, code, user.id)
  if (!r.ok) return NextResponse.json({ error: r.error }, { status: 409 })
  return NextResponse.json({ ok: true, locationId: r.locationId, already: !!r.already })
}
