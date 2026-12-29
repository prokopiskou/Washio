import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { parseCheckin } from '@/lib/checkin'
import { walletConfig, buildPkpass, googleSaveUrl, type WalletBooking } from '@/lib/wallet'

// GET /api/wallet/config            → { apple, google } (ποια κουμπιά εμφανίζονται)
// GET /api/wallet/apple?c=<κωδικός> → .pkpass (ανοίγει το «Προσθήκη στο Wallet» στο iPhone)
// GET /api/wallet/google?c=<κωδικός> → redirect στο «Save to Google Wallet»
// Πρόσβαση = ο υπογεγραμμένος κωδικός check-in (ίδιος με το QR της κράτησης).
export const runtime = 'nodejs'
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET(req: NextRequest, ctx: { params: Promise<{ kind: string }> }) {
  const { kind } = await ctx.params
  const cfg = walletConfig()
  if (kind === 'config') return NextResponse.json(cfg, { headers: { 'Cache-Control': 'public, s-maxage=300' } })
  if (kind !== 'apple' && kind !== 'google') return new NextResponse('Not found', { status: 404 })
  if (!cfg[kind]) return new NextResponse('Wallet not configured', { status: 503 })

  const p = parseCheckin(req.nextUrl.searchParams.get('c') || '')
  if (!p || !p.signed) return new NextResponse('Not found', { status: 404 })

  const { data } = await admin.from('bookings')
    .select('booking_ref, slot_date, slot_start_time, duration_minutes, status, car_model, services(name), locations(name, address, city, lat, lng)')
    .eq('booking_ref', p.ref).maybeSingle()
  if (!data) return new NextResponse('Not found', { status: 404 })
  const d = data as unknown as {
    booking_ref: string; slot_date: string; slot_start_time: string; duration_minutes: number | null; status: string; car_model: string | null
    services: { name?: string } | null; locations: { name?: string; address?: string; city?: string; lat?: number | null; lng?: number | null } | null
  }
  const b: WalletBooking = {
    ref: d.booking_ref, date: String(d.slot_date), time: String(d.slot_start_time).slice(0, 5), durMin: Number(d.duration_minutes) || 60,
    service: d.services?.name || 'Πλύσιμο', locName: d.locations?.name || 'Washio',
    address: [d.locations?.address, d.locations?.city].filter(Boolean).join(', '),
    lat: d.locations?.lat ?? null, lng: d.locations?.lng ?? null, car: d.car_model, status: d.status,
  }

  try {
    if (kind === 'google') return NextResponse.redirect(googleSaveUrl(b, req.nextUrl.origin), 302)
    const pkpass = await buildPkpass(b, req.nextUrl.origin)
    return new NextResponse(new Uint8Array(pkpass), {
      headers: {
        'Content-Type': 'application/vnd.apple.pkpass',
        'Content-Disposition': `attachment; filename="washio-${b.ref}.pkpass"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (e) {
    console.error('wallet', kind, e)
    return new NextResponse('Wallet error', { status: 500 })
  }
}
