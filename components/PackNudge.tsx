'use client'

// Μετά από κανονική κράτηση (κάρτα/μετρητά): ευγενική υπενθύμιση τύπου Wolt+ — «την επόμενη φορά πιο φθηνά».
// Μόνο σε πλυντήρια με πακέτα (όχι τούνελ) και μόνο αν ο πελάτης ΔΕΝ έχει ήδη ενεργό πακέτο εκεί.
// Μία φορά ανά πλυντήριο ανά συσκευή (αν πατήσει «Όχι τώρα» δεν ξαναβγαίνει για 30 μέρες).
import { useEffect, useState } from 'react'
import { useRouter } from 'next/navigation'
import { funnel } from '@/lib/funnel'

type Pack = { id: string; name: string; washes: number; price: number; perWash: number; single: number; save: number; validDays: number; vehicleClass?: string; days?: string }

const eur = (n: number) => `${Number(n).toFixed(Number.isInteger(n) ? 0 : 2).replace('.', ',')}€`
const KEY = (lid: string) => `ws_pack_nudge_${lid}`

export function PackNudge({ locationId, vehicle }: { locationId: string; vehicle: 'car' | 'suv' }) {
  const router = useRouter()
  const [offer, setOffer] = useState<Pack | null>(null)

  useEffect(() => {
    if (!/^[0-9a-f-]{36}$/i.test(locationId)) return
    try {
      const until = Number(localStorage.getItem(KEY(locationId)) || 0)
      if (until > Date.now()) return
    } catch { /* ignore */ }
    let alive = true
    Promise.all([
      fetch(`/api/packs?locationId=${encodeURIComponent(locationId)}`).then(r => r.json()).catch(() => ({})),
      fetch('/api/packs/mine', { cache: 'no-store' }).then(r => (r.ok ? r.json() : { packs: [] })).catch(() => ({ packs: [] })),
    ]).then(([pub, mine]) => {
      if (!alive) return
      if (pub?.location?.is_tunnel) return
      const has = ((mine?.packs || []) as { locationId: string; usable: boolean }[]).some(p => p.locationId === locationId && p.usable)
      if (has) return
      const list = ((pub?.packs || []) as Pack[]).filter(p => p.washes > 1 && (!p.vehicleClass || p.vehicleClass === 'any' || p.vehicleClass === vehicle))
      // Το πιο κλασικό: 5 πλυσίματα χωρίς περιορισμό ημερών.
      const best = list.find(p => p.washes === 5 && !p.days) || list[0]
      if (best && best.save > 0) { setOffer(best); funnel('pack_view', { locationId, meta: { from: 'confirmed_nudge' }, once: true }) }
    })
    return () => { alive = false }
  }, [locationId, vehicle])

  if (!offer) return null
  const later = () => {
    try { localStorage.setItem(KEY(locationId), String(Date.now() + 30 * 864e5)) } catch { /* ignore */ }
    setOffer(null)
  }
  return (
    <div className="mt-6 rounded-[20px] border border-gray-200 bg-white px-4 py-4">
      <p className="text-[15px] font-semibold text-[#10182A]">🎟 Την επόμενη φορά, πιο φθηνά</p>
      <p className="mt-1.5 text-[13.5px] leading-snug text-gray-600">
        Με το πακέτο {offer.washes} πλυσιμάτων αυτό το πλύσιμο θα σου κόστιζε <span className="font-semibold text-[#10182A]">{eur(offer.perWash)}</span> αντί {eur(offer.single)}.
        Γλιτώνεις <span className="font-semibold" style={{ color: '#0F7A5C' }}>{eur(offer.save)}</span> · ισχύει {Math.round(offer.validDays / 30)} μήνες.
      </p>
      <div className="mt-3 flex gap-2">
        <button onClick={() => { funnel('pack_upsell_click', { locationId, meta: { from: 'confirmed_nudge', packId: offer.id } }); router.push(`/packs?l=${locationId}&v=${vehicle}`) }}
          className="flex-1 h-11 rounded-xl text-[14px] font-semibold text-white" style={{ background: '#10182A' }}>
          Δες το πακέτο
        </button>
        <button onClick={later} className="h-11 px-4 rounded-xl border border-gray-200 text-[14px] font-medium text-gray-500">
          Όχι τώρα
        </button>
      </div>
    </div>
  )
}
