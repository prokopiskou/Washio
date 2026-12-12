'use client'

// Σελίδα του φίλου που πήρε το δώρο: /gift/<code> → «Πάρε το δώρο σου» → κλείνει ώρα στο πλυντήριο.
import { use, useEffect, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { GiftWrap, GiftCard } from '@/components/GiftWrap'
import { funnel } from '@/lib/funnel'

type G = {
  code: string; senderName: string; recipientName: string; recipientVocative: string; message: string; serviceName: string; vehicleClass: string
  location: string; address: string; slug: string; locationId: string | null; expiresAt: string | null; claimed: boolean
  mine: boolean; isSender: boolean; signedIn: boolean
  open?: boolean; places?: Place[]
}
type Place = { id: string; name: string; address: string; lat: number | null; lng: number | null; extra?: number }
const km = (a: { lat: number; lng: number }, b: { lat: number; lng: number }) => {
  const R = 6371, dLat = (b.lat - a.lat) * Math.PI / 180, dLng = (b.lng - a.lng) * Math.PI / 180
  const x = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * Math.PI / 180) * Math.cos(b.lat * Math.PI / 180) * Math.sin(dLng / 2) ** 2
  return 2 * R * Math.asin(Math.sqrt(x))
}
const date = (iso: string) => new Intl.DateTimeFormat('el-GR', { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))

export default function GiftOpenPage({ params }: { params: Promise<{ code: string }> }) {
  const { code } = use(params)
  const router = useRouter()
  const [g, setG] = useState<G | null>(null)
  const [notFound, setNotFound] = useState(false)
  const [opened, setOpened] = useState(false)
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  // Ανοιχτό δώρο: ο φίλος διαλέγει πλυντήριο.
  const [pick, setPick] = useState<string>('')
  const [q, setQ] = useState('')
  const [me, setMe] = useState<{ lat: number; lng: number } | null>(null)

  useEffect(() => {
    fetch(`/api/gifts/${encodeURIComponent(code)}`).then(async r => {
      if (!r.ok) { setNotFound(true); return }
      const d = await r.json(); setG(d); if (d.claimed || d.isSender) setOpened(true)
      if (!d.isSender) funnel('gift_open', { meta: { code, claimed: !!d.claimed, signedIn: !!d.signedIn } })
    }).catch(() => setNotFound(true))
  }, [code])

  // Επιστροφή από σύνδεση/εγγραφή (?claim=1): το δώρο παραλαμβάνεται αυτόματα, χωρίς δεύτερο πάτημα.
  const autoRef = useRef(false)
  useEffect(() => {
    if (autoRef.current || !g || !g.signedIn || g.claimed || g.isSender) return
    const qs = new URLSearchParams(window.location.search)
    if (qs.get('claim') !== '1') return
    autoRef.current = true
    setOpened(true)
    if (g.open) { const l = qs.get('l') || ''; if (!l) return; setPick(l); void claim(l); return }
    void claim()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [g])

  const bookUrl = g ? (g.slug ? `/locations/${g.slug}` : '/map') : '/map'
  const claim = async (loc?: string) => {
    if (!g) return
    const chosen = loc || pick
    if (g.open && !chosen) { setErr('Διάλεξε πρώτα πλυντήριο'); return }
    const back = `/gift/${code}?claim=1${g.open ? `&l=${chosen}` : ''}`
    if (!g.signedIn) { router.push(`/login?redirect=${encodeURIComponent(back)}`); return }
    setBusy(true); setErr('')
    const r = await fetch(`/api/gifts/${encodeURIComponent(code)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(g.open ? { locationId: chosen } : {}),
    })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (r.status === 401) { router.push(`/login?redirect=${encodeURIComponent(back)}`); return }
    if (!r.ok) { setErr(d.error || 'Σφάλμα'); return }
    funnel('gift_claimed', { locationId: d.locationId || null, meta: { code, open: !!g.open } })
    // Ανοιχτό δώρο: πάμε στο πλυντήριο που διάλεξε (ξαναφορτώνουμε για το slug).
    if (g.open) {
      const r2 = await fetch(`/api/gifts/${encodeURIComponent(code)}`).then(x => x.json()).catch(() => null)
      router.push(r2?.slug ? `/locations/${r2.slug}` : '/map'); return
    }
    router.push(bookUrl)
  }

  // Ταξινόμηση πλυντηρίων: πιο κοντά πρώτα (αν δώσει τοποθεσία), αλλιώς αλφαβητικά· φίλτρο αναζήτησης.
  const places = (() => {
    const list = (g?.places || []).filter(p => {
      const t = q.trim().toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
      if (!t) return true
      return (p.name + ' ' + p.address).toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(t)
    }).map(p => ({ ...p, d: me && p.lat != null && p.lng != null ? km(me, { lat: p.lat, lng: p.lng }) : null }))
    if (me) list.sort((a, b) => (a.d ?? 1e9) - (b.d ?? 1e9))
    return list
  })()
  const locate = () => navigator.geolocation?.getCurrentPosition(p => setMe({ lat: p.coords.latitude, lng: p.coords.longitude }), () => {}, { timeout: 8000 })

  const btn = 'w-full rounded-[14px] py-4 text-[16px] font-semibold text-white disabled:opacity-60'
  const red = { background: 'linear-gradient(135deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 10px 22px rgba(142,27,27,0.35)' }

  if (notFound) return (
    <div className="mx-auto max-w-md px-5 pt-[calc(var(--safe-top)+40px)] text-center">
      <p className="text-[18px] font-semibold text-[#10182A]">Το δώρο δεν βρέθηκε</p>
      <p className="mt-2 text-[14px] text-gray-500">Έλεγξε το link ή γράψε μας στο support@washio.gr.</p>
    </div>
  )

  return (
    <div className="mx-auto max-w-md px-5 pb-16 pt-[calc(var(--safe-top)+24px)]">
      {!g ? <div className="h-[340px] rounded-[26px] bg-gray-100 animate-pulse" /> : !opened ? (
        // Κλειστό δώρο: πάτα για να το ανοίξεις.
        <button onClick={() => { setOpened(true); funnel('gift_unwrap', { meta: { code } }) }} className="block w-full text-left active:scale-[0.99] transition-transform">
          <GiftWrap>
            <GiftCard>
              <p className="text-[12px] font-bold tracking-[1.4px] uppercase text-[#B91C1C]">Γεια σου {g.recipientVocative}</p>
              <p className="mt-1 text-[22px] font-bold text-[#10182A] leading-tight">{g.senderName} σου έκανε ένα δώρο 🎁</p>
              <p className="mt-3 text-[15px] font-semibold text-[#B91C1C]">Πάτα για να το ανοίξεις →</p>
            </GiftCard>
          </GiftWrap>
        </button>
      ) : (
        <>
          <GiftWrap>
            <GiftCard>
              <p className="text-[12px] font-bold tracking-[1.4px] uppercase text-[#B91C1C]">Καλά Χριστούγεννα 🎄</p>
              <p className="mt-1 text-[22px] font-bold text-[#10182A] leading-tight">{g.senderName} σου χάρισε ένα πλύσιμο</p>
              <div className="mt-3 space-y-1.5 border-t border-gray-100 pt-3 text-[14px]">
                <div className="flex justify-between gap-3"><span className="text-gray-500">Πλύσιμο</span><span className="font-semibold text-[#10182A] text-right">{g.serviceName}{g.vehicleClass === 'suv' ? ' · SUV' : ''}</span></div>
                <div className="flex justify-between gap-3"><span className="text-gray-500">Πλυντήριο</span><span className="font-semibold text-[#10182A] text-right">{g.location || 'Όποιο θέλεις'}</span></div>
                {g.address && <div className="flex justify-between gap-3"><span className="text-gray-500">Διεύθυνση</span><span className="text-[#10182A] text-right">{g.address}</span></div>}
                {g.expiresAt && <div className="flex justify-between gap-3"><span className="text-gray-500">Ισχύει έως</span><span className="text-[#10182A]">{date(g.expiresAt)}</span></div>}
              </div>
              {g.message && (
                <div className="mt-3 rounded-[14px] px-3.5 py-3" style={{ background: '#FFF7E6', border: '1px solid #F3D38B' }}>
                  <p className="text-[12px] font-bold text-[#B7791F]">Η ευχή του/της {g.senderName}</p>
                  <p className="mt-1 text-[15px] text-[#10182A] whitespace-pre-line leading-snug">{g.message}</p>
                </div>
              )}
            </GiftCard>
          </GiftWrap>

          <div className="mt-6">
            {g.isSender ? (
              <p className="text-center text-[14px] text-gray-500">Αυτό είναι το δώρο που έστειλες. Το παραλαμβάνει ο/η {g.recipientName}.</p>
            ) : g.claimed && g.mine ? (
              <>
                <p className="mb-3 text-center text-[14px] text-gray-600">Το δώρο είναι στον λογαριασμό σου. Κλείσε ώρα και στο checkout διάλεξε «Από πακέτο».</p>
                <button onClick={() => router.push(bookUrl)} className={btn} style={red}>Κλείσε ώρα</button>
              </>
            ) : g.claimed ? (
              <p className="text-center text-[14px] text-gray-500">Αυτό το δώρο έχει ήδη παραληφθεί.</p>
            ) : (
              <>
                {g.open && (
                  <div className="mb-4">
                    <p className="text-[15px] font-semibold text-[#10182A]">Διάλεξε πλυντήριο</p>
                    <p className="mt-0.5 text-[12px] text-gray-500">Το δώρο καλύπτει πλύσιμο μέσα & έξω έως 15€. Αν κοστίζει παραπάνω (π.χ. SUV), πληρώνεις μόνο τη διαφορά στο πλυντήριο.</p>
                    <div className="mt-2 flex gap-2">
                      <input value={q} onChange={e => setQ(e.target.value)} placeholder="Περιοχή ή όνομα…"
                        className="flex-1 rounded-[12px] border border-gray-200 px-3.5 py-2.5 text-[16px] text-[#10182A] outline-none focus:border-[#B91C1C]" />
                      <button onClick={locate} className="shrink-0 rounded-[12px] border border-gray-200 px-3 text-[13px] font-semibold text-[#B91C1C] active:bg-gray-50">📍 Κοντά μου</button>
                    </div>
                    <div className="mt-2 max-h-[320px] overflow-y-auto rounded-[14px] border border-gray-200 divide-y divide-gray-100">
                      {places.length === 0 && <p className="px-4 py-4 text-[14px] text-gray-500">Δεν βρέθηκε πλυντήριο.</p>}
                      {places.map(p => (
                        <button key={p.id} onClick={() => { setPick(p.id); setErr('') }}
                          className={`w-full text-left px-4 py-3 flex items-center gap-3 ${pick === p.id ? 'bg-[#FDECEC]' : 'active:bg-gray-50'}`}>
                          <span className={`w-5 h-5 rounded-full border-2 shrink-0 ${pick === p.id ? 'border-[#B91C1C] bg-[#B91C1C]' : 'border-gray-300'}`} />
                          <span className="min-w-0 flex-1">
                            <span className="block text-[15px] font-semibold text-[#10182A] truncate">{p.name}</span>
                            <span className="block text-[12px] text-gray-500 truncate">{p.address}</span>
                          </span>
                          {(p.extra || 0) > 0 && <span className="shrink-0 text-[12px] font-semibold text-[#B7791F]">+{(p.extra || 0).toFixed(2).replace('.', ',')}€</span>}
                          {p.d != null && <span className="shrink-0 text-[12px] text-gray-500">{p.d < 10 ? p.d.toFixed(1).replace('.', ',') : Math.round(p.d)} km</span>}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
                {err && <p className="mb-3 text-[14px] text-red-600">{err}</p>}
                <button onClick={() => claim()} disabled={busy || (!!g.open && !pick)} className={btn} style={red}>
                  {busy ? '…' : g.signedIn ? 'Πάρε το δώρο και κλείσε ώρα' : 'Σύνδεση για να πάρεις το δώρο'}
                </button>
                <p className="mt-3 text-center text-[12px] text-gray-400">
                  {g.signedIn ? 'Μπαίνει στον λογαριασμό σου ως πακέτο 1 πλυσίματος. Στο πλυντήριο δεν πληρώνεις τίποτα.' : 'Χρειάζεται λογαριασμός Washio (δωρεάν, σε 30 δευτερόλεπτα).'}
                </p>
              </>
            )}
          </div>
        </>
      )}
    </div>
  )
}
