import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { DOW_LABEL } from '@/lib/pack-booking'

// GET /api/packs?locationId=… → ενεργά πακέτα ενός πλυντηρίου (δημόσιο).
// GET /api/packs?tunnels=1   → ids πλυντηρίων-τούνελ με πακέτα (για badge στον χάρτη).
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET(req: NextRequest) {
  const sp = req.nextUrl.searchParams
  if (sp.get('tunnels')) {
    const { data } = await admin.from('wash_packs').select('location_id, service_id, washes, price, locations(is_tunnel), services(name)').eq('is_active', true)
    const rows = (data || []) as unknown as { location_id: string; service_id: string; washes: number; price: number; locations: { is_tunnel?: boolean } | null; services: { name?: string } | null }[]
    // ΜΟΝΟ τούνελ: η κάρτα χάρτη γίνεται «πακέτα χωρίς ραντεβού». Τα πλυντήρια με ραντεβού κρατούν κανονικές ώρες.
    const tun = rows.filter(r => r.locations?.is_tunnel)
    const ids = [...new Set(tun.map(r => r.location_id))]
    // Υπηρεσίες που καλύπτονται από πακέτα/μεμονωμένα (χωρίς ραντεβού) → κρύβονται από το «Με ραντεβού».
    const svc = [...new Set(tun.map(r => r.service_id))]
    // Πλυντήρια με ραντεβού που έχουν πακέτα → «Πακέτα από Χ€/πλύσιμο» στην κάρτα του χάρτη.
    const from: Record<string, number> = {}
    const fromName: Record<string, string> = {} // υπηρεσία του φθηνότερου πακέτου (π.χ. «Μέσα & Έξω»)
    for (const r of rows) {
      if (r.locations?.is_tunnel || Number(r.washes) < 2) continue
      const per = +(Number(r.price) / Number(r.washes)).toFixed(2)
      if (!(r.location_id in from) || per < from[r.location_id]) { from[r.location_id] = per; fromName[r.location_id] = r.services?.name || '' }
    }
    return NextResponse.json({ ids, svc, from, fromName }, { headers: { 'Cache-Control': 'public, s-maxage=300' } })
  }
  const locationId = String(sp.get('locationId') || '')
  if (!/^[0-9a-f-]{36}$/i.test(locationId)) return NextResponse.json({ packs: [] })
  const [{ data: packs }, { data: loc }] = await Promise.all([
    admin.from('wash_packs').select('id, name, washes, price, valid_days, service_id, vehicle_class, allowed_dows, recurring, services(name, price, price_suv)')
      .eq('location_id', locationId).eq('is_active', true).order('sort_order'),
    admin.from('locations').select('id, name, address, is_tunnel').eq('id', locationId).maybeSingle(),
  ])
  const out = (packs || []).map((p: Record<string, unknown>) => {
    const svc = (p.services || {}) as { name?: string; price?: number; price_suv?: number | null }
    const vc = String(p.vehicle_class || 'any')
    const single = Number(vc === 'suv' && svc.price_suv != null ? svc.price_suv : svc.price) || 0
    const price = Number(p.price)
    const washes = Number(p.washes)
    return {
      id: p.id, name: p.name, washes, price, validDays: p.valid_days,
      service: svc.name || '', perWash: +(price / washes).toFixed(2), single,
      save: single > 0 ? Math.max(0, +(single * washes - price).toFixed(2)) : 0,
      vehicleClass: vc, days: DOW_LABEL((p.allowed_dows as number[] | null) || null),
      recurring: (p.recurring as string | null) || null, // 'month' = μηνιαία συνδρομή
    }
  })
  return NextResponse.json({ location: loc, packs: out })
}
