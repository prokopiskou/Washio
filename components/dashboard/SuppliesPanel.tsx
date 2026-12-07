'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'

// Dashboard → «Προμήθειες»: κατάλογος προμηθευτή (Μεϊντάνης) με τιμές χονδρικής, καλάθι, παραγγελία.
// Η παραγγελία φεύγει από τον server (email προς τον προμηθευτή + αντίγραφο στο πλυντήριο).
type Variant = { id: string; package: string; priceEx: number; vat: number }
type Product = { id: string; code: string | null; name: string; category: string | null; subcategory: string | null; brand: string | null; description: string | null; image_url: string | null; variants: Variant[] }
type Billing = { businessName: string; afm: string; doy: string; address: string; phone: string; email: string }
type Order = { id: string; ref: string; created_at: string; status: string; test: boolean; payment_method: string; total: number; supply_order_items: { name: string; package: string; qty: number }[] }
type Pay = 'cod' | 'bank' | 'pickup' | 'card_link'

const eur = (n: number) => n.toFixed(2).replace('.', ',') + '€'
const PAY: { k: Pay; label: string; sub: string }[] = [
  { k: 'cod', label: 'Αντικαταβολή', sub: '+1,50€ · μόνο Αθήνα' },
  { k: 'bank', label: 'Κατάθεση', sub: 'Σου έρχονται οι λογαριασμοί στο email' },
  { k: 'pickup', label: 'Παραλαβή από κατάστημα', sub: 'Αρίσταρχου 3, Ηλιούπολη' },
  { k: 'card_link', label: 'Κάρτα', sub: 'Ο προμηθευτής σου στέλνει σύνδεσμο πληρωμής' },
]

export function SuppliesPanel({ locationId }: { locationId: string }) {
  const [data, setData] = useState<{ products: Product[]; billing: Billing; orders: Order[]; live: boolean; supplierName: string; rules: { codFee: number; bankOnlyAboveEx: number } } | null>(null)
  const [err, setErr] = useState('')
  const [cat, setCat] = useState<string>('')
  const [q, setQ] = useState('')
  const [pick, setPick] = useState<Record<string, string>>({})          // productId → variantId
  const [cart, setCart] = useState<Record<string, number>>({})         // variantId → qty
  const [open, setOpen] = useState(false)
  const [billing, setBilling] = useState<Billing | null>(null)
  const [pay, setPay] = useState<Pay>('cod')
  const [notes, setNotes] = useState('')
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState<{ ref: string; test: boolean } | null>(null)

  const load = useCallback(async () => {
    const r = await fetch(`/api/dashboard/supplies?location=${locationId}`)
    const j = await r.json().catch(() => ({}))
    if (!r.ok || !j.enabled) { setErr(j.error || 'Οι προμήθειες δεν είναι διαθέσιμες ακόμα για το πλυντήριό σου.'); return }
    if (j.error) { setErr(j.error); return }
    setErr(''); setData(j); setBilling(b => b || j.billing)
  }, [locationId])
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { load() }, [load])

  const variantById = useMemo(() => {
    const m = new Map<string, { p: Product; v: Variant }>()
    for (const p of data?.products || []) for (const v of p.variants) m.set(v.id, { p, v })
    return m
  }, [data])
  const cats = useMemo(() => {
    const s = new Map<string, number>()
    for (const p of data?.products || []) { const c = p.subcategory || p.category || 'Άλλα'; s.set(c, (s.get(c) || 0) + 1) }
    return [...s.entries()]
  }, [data])
  const shown = useMemo(() => {
    const qq = q.trim().toLowerCase()
    return (data?.products || []).filter(p => (!cat || (p.subcategory || p.category || 'Άλλα') === cat)
      && (!qq || `${p.name} ${p.code || ''} ${p.brand || ''} ${p.description || ''}`.toLowerCase().includes(qq)))
  }, [data, cat, q])

  const lines = Object.entries(cart).filter(([, n]) => n > 0).map(([id, n]) => ({ id, n, ...variantById.get(id)! })).filter(l => l.p)
  const subEx = lines.reduce((s, l) => s + l.v.priceEx * l.n, 0)
  const vat = lines.reduce((s, l) => s + l.v.priceEx * l.n * l.v.vat / 100, 0)
  const bankOnly = !!data && subEx > data.rules.bankOnlyAboveEx
  const effPay: Pay = bankOnly ? 'bank' : pay
  const codFee = effPay === 'cod' ? (data?.rules.codFee || 0) : 0
  const total = subEx + vat + codFee
  const count = lines.reduce((s, l) => s + l.n, 0)

  const add = (p: Product, n = 1) => {
    const vid = pick[p.id] || p.variants[0].id
    setCart(c => ({ ...c, [vid]: Math.min(999, (c[vid] || 0) + n) }))
  }
  const setQty = (vid: string, n: number) => setCart(c => ({ ...c, [vid]: Math.max(0, Math.min(999, n)) }))

  const submit = async () => {
    if (!billing || !lines.length) return
    setBusy(true); setErr('')
    const r = await fetch('/api/dashboard/supplies', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ locationId, items: lines.map(l => ({ variantId: l.id, qty: l.n })), payment: effPay, notes, billing }),
    })
    const j = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok || !j.ok) { setErr(j.error || 'Κάτι πήγε στραβά'); return }
    setDone({ ref: j.ref, test: !!j.test }); setCart({}); setNotes(''); setOpen(false); load()
  }

  if (!data) return <div className="rounded-2xl border border-gray-100 bg-white px-5 py-10 text-center text-[13px] text-gray-500">{err || 'Φόρτωση καταλόγου…'}</div>

  return (
    <div className="space-y-4 pb-28">
      <div className="rounded-2xl bg-white border border-gray-100 p-4">
        <p className="text-[17px] font-bold text-gray-900">Προμήθειες</p>
        <p className="text-[12.5px] text-gray-500 mt-0.5">Χημικά και αναλώσιμα από {data.supplierName} σε τιμές χονδρικής. Η παραγγελία πάει κατευθείαν στον προμηθευτή.</p>
        {!data.live && <p className="mt-2 text-[11.5px] font-semibold text-amber-800 bg-amber-50 rounded-lg px-2.5 py-1.5 inline-block">Δοκιμαστική λειτουργία · οι παραγγελίες πάνε στην ομάδα Washio</p>}
      </div>

      {done && (
        <div className="rounded-2xl bg-green-50 border border-green-100 p-4">
          <p className="text-[14px] font-bold text-green-800">Η παραγγελία {done.ref} στάλθηκε ✅</p>
          <p className="text-[12.5px] text-green-800/80 mt-0.5">{done.test ? 'Δοκιμή: το email πήγε στην ομάδα Washio.' : `Ο ${data.supplierName} θα επικοινωνήσει μαζί σου. Σου στείλαμε αντίγραφο στο email.`}</p>
        </div>
      )}

      <div className="sticky top-0 z-10 -mx-1 px-1 pt-1 pb-2" style={{ background: '#F5FAFC' }}>
        <input value={q} onChange={e => setQ(e.target.value)} placeholder="Αναζήτηση (π.χ. σαμπουάν, αφρός, ζάντες)" className="w-full h-11 px-3.5 rounded-xl border border-gray-200 bg-white text-[14px]" />
        <div className="mt-2 flex gap-1.5 overflow-x-auto no-scrollbar">
          <button onClick={() => setCat('')} className={`shrink-0 h-8 px-3 rounded-full text-[12px] font-semibold ${!cat ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700'}`}>Όλα</button>
          {cats.map(([c, n]) => (
            <button key={c} onClick={() => setCat(c)} className={`shrink-0 h-8 px-3 rounded-full text-[12px] font-semibold ${cat === c ? 'bg-gray-900 text-white' : 'bg-white border border-gray-200 text-gray-700'}`}>{c.charAt(0) + c.slice(1).toLowerCase()} <span className="opacity-50">{n}</span></button>
          ))}
        </div>
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
        {shown.map(p => {
          const vid = pick[p.id] || p.variants[0].id
          const v = p.variants.find(x => x.id === vid) || p.variants[0]
          const inCart = cart[v.id] || 0
          return (
            <div key={p.id} className="rounded-2xl bg-white border border-gray-100 p-3 flex gap-3">
              <div className="w-20 h-20 shrink-0 rounded-xl bg-gray-50 overflow-hidden flex items-center justify-center">
                {p.image_url ? <img src={p.image_url} alt="" loading="lazy" className="w-full h-full object-contain" /> : <span className="text-2xl">🧴</span>}
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[13.5px] font-bold text-gray-900 leading-tight">{p.name}</p>
                <p className="text-[11px] text-gray-400 mt-0.5 truncate">{[p.brand, p.code && p.code !== p.name ? p.code : ''].filter(Boolean).join(' · ')}</p>
                {p.description && <p className="text-[11.5px] text-gray-500 mt-1 leading-snug line-clamp-2">{p.description}</p>}
                {p.variants.length > 1 && (
                  <div className="mt-2 flex flex-wrap gap-1">
                    {p.variants.map(x => (
                      <button key={x.id} onClick={() => setPick(s => ({ ...s, [p.id]: x.id }))}
                        className={`h-7 px-2 rounded-lg text-[11.5px] font-semibold ${x.id === v.id ? 'bg-cyan-50 text-cyan-800 ring-1 ring-cyan-600/40' : 'bg-gray-50 text-gray-600'}`}>{x.package}</button>
                    ))}
                  </div>
                )}
                <div className="mt-2 flex items-center gap-2">
                  <div className="flex-1">
                    <p className="text-[15px] font-bold text-gray-900">{eur(v.priceEx)} <span className="text-[11px] font-medium text-gray-400">+ΦΠΑ</span></p>
                    {p.variants.length === 1 && v.package !== 'Τεμάχιο' && <p className="text-[11px] text-gray-400">{v.package}</p>}
                  </div>
                  {inCart > 0 ? (
                    <div className="flex items-center rounded-xl border border-gray-200">
                      <button onClick={() => setQty(v.id, inCart - 1)} className="w-9 h-9 text-[18px]">−</button>
                      <span className="w-7 text-center text-[14px] font-bold">{inCart}</span>
                      <button onClick={() => setQty(v.id, inCart + 1)} className="w-9 h-9 text-[18px]">+</button>
                    </div>
                  ) : (
                    <button onClick={() => add(p)} className="h-9 px-3.5 rounded-xl text-white text-[13px] font-semibold" style={{ background: '#19A8C7' }}>Προσθήκη</button>
                  )}
                </div>
              </div>
            </div>
          )
        })}
        {!shown.length && <p className="text-[13px] text-gray-500 py-6">Δεν βρέθηκαν προϊόντα.</p>}
      </div>

      {!!data.orders.length && (
        <div className="rounded-2xl bg-white border border-gray-100 p-4">
          <p className="text-[14px] font-bold text-gray-900">Οι παραγγελίες σου</p>
          <div className="mt-2 divide-y divide-gray-50">
            {data.orders.map(o => (
              <div key={o.id} className="py-2.5 flex items-start gap-3">
                <div className="flex-1 min-w-0">
                  <p className="text-[13px] font-semibold text-gray-900">{o.ref}{o.test && <span className="ml-1.5 text-[10.5px] font-bold text-amber-700">ΔΟΚΙΜΗ</span>}</p>
                  <p className="text-[11.5px] text-gray-500 truncate">{o.supply_order_items.map(i => `${i.qty}× ${i.name} ${i.package}`).join(' · ')}</p>
                  <p className="text-[11px] text-gray-400">{new Date(o.created_at).toLocaleString('el-GR', { timeZone: 'Europe/Athens', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</p>
                </div>
                <div className="text-right">
                  <p className="text-[13px] font-bold">{eur(Number(o.total))}</p>
                  <p className={`text-[11px] font-semibold ${o.status === 'failed' ? 'text-red-600' : 'text-green-700'}`}>{o.status === 'failed' ? 'Δεν στάλθηκε' : 'Στάλθηκε'}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Μπάρα καλαθιού */}
      {count > 0 && !open && (
        <div className="fixed inset-x-0 z-30 px-4 lg:pl-[248px]" style={{ bottom: 'calc(env(safe-area-inset-bottom) + 96px)' }}>
          <button onClick={() => { setOpen(true); setErr('') }} className="w-full max-w-xl mx-auto flex items-center justify-between h-14 px-5 rounded-2xl text-white font-semibold shadow-lg" style={{ background: '#10182A' }}>
            <span className="text-[14px]">Καλάθι · {count} {count === 1 ? 'τεμάχιο' : 'τεμάχια'}</span>
            <span className="text-[15px]">{eur(subEx + vat)} →</span>
          </button>
        </div>
      )}

      {/* Ολοκλήρωση */}
      {open && billing && (
        <div className="fixed inset-0 z-50" onClick={() => setOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="absolute inset-x-0 bottom-0 lg:inset-y-0 lg:left-auto lg:w-[480px] bg-white rounded-t-[24px] lg:rounded-none max-h-[92vh] lg:max-h-none overflow-y-auto px-4 pt-4"
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 24px)' }} onClick={e => e.stopPropagation()}>
            <div className="flex items-center justify-between">
              <p className="text-[17px] font-bold text-gray-900">Η παραγγελία σου</p>
              <button onClick={() => setOpen(false)} className="w-9 h-9 rounded-full bg-gray-100 text-gray-600">✕</button>
            </div>

            <div className="mt-3 divide-y divide-gray-50">
              {lines.map(l => (
                <div key={l.id} className="py-2.5 flex items-center gap-3">
                  <div className="flex-1 min-w-0">
                    <p className="text-[13px] font-semibold text-gray-900 truncate">{l.p.name}</p>
                    <p className="text-[11.5px] text-gray-500">{l.v.package} · {eur(l.v.priceEx)} +ΦΠΑ</p>
                  </div>
                  <div className="flex items-center rounded-xl border border-gray-200">
                    <button onClick={() => setQty(l.id, l.n - 1)} className="w-8 h-8">−</button>
                    <span className="w-7 text-center text-[13px] font-bold">{l.n}</span>
                    <button onClick={() => setQty(l.id, l.n + 1)} className="w-8 h-8">+</button>
                  </div>
                  <p className="w-16 text-right text-[13px] font-semibold">{eur(l.v.priceEx * l.n)}</p>
                </div>
              ))}
            </div>

            <p className="mt-4 text-[13px] font-bold text-gray-900">Πληρωμή</p>
            {bankOnly && <p className="text-[11.5px] text-amber-800 mt-1">Πάνω από {data.rules.bankOnlyAboveEx}€ χωρίς ΦΠΑ η πληρωμή γίνεται μόνο με κατάθεση.</p>}
            <div className="mt-2 grid grid-cols-2 gap-2">
              {PAY.map(m => {
                const disabled = bankOnly && m.k !== 'bank'
                return (
                  <button key={m.k} disabled={disabled} onClick={() => setPay(m.k)}
                    className={`text-left rounded-xl p-2.5 border ${effPay === m.k ? 'border-cyan-600 bg-cyan-50' : 'border-gray-200'} ${disabled ? 'opacity-40' : ''}`}>
                    <p className="text-[13px] font-semibold text-gray-900">{m.label}</p>
                    <p className="text-[11px] text-gray-500 leading-snug">{m.sub}</p>
                  </button>
                )
              })}
            </div>

            <p className="mt-4 text-[13px] font-bold text-gray-900">Στοιχεία τιμολογίου</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              {([['businessName', 'Επωνυμία', 2], ['afm', 'ΑΦΜ', 1], ['doy', 'ΔΟΥ', 1], ['address', 'Διεύθυνση παράδοσης', 2], ['phone', 'Τηλέφωνο', 1], ['email', 'Email', 1]] as [keyof Billing, string, number][]).map(([k, l, span]) => (
                <label key={k} className={span === 2 ? 'col-span-2' : ''}>
                  <span className="text-[11px] text-gray-500">{l}</span>
                  <input value={billing[k]} onChange={e => setBilling(b => b ? { ...b, [k]: e.target.value } : b)} inputMode={k === 'afm' || k === 'phone' ? 'numeric' : undefined}
                    className="w-full h-10 px-3 rounded-lg border border-gray-200 text-[13.5px]" />
                </label>
              ))}
              <label className="col-span-2">
                <span className="text-[11px] text-gray-500">Σημειώσεις (προαιρετικό)</span>
                <textarea value={notes} onChange={e => setNotes(e.target.value)} rows={2} className="w-full px-3 py-2 rounded-lg border border-gray-200 text-[13.5px]" />
              </label>
            </div>

            <div className="mt-4 rounded-xl bg-gray-50 p-3 text-[13px] space-y-1">
              <div className="flex justify-between"><span>Καθαρή αξία</span><span>{eur(subEx)}</span></div>
              <div className="flex justify-between"><span>ΦΠΑ</span><span>{eur(vat)}</span></div>
              {codFee > 0 && <div className="flex justify-between"><span>Αντικαταβολή</span><span>{eur(codFee)}</span></div>}
              <div className="flex justify-between text-[15px] font-bold pt-1"><span>Σύνολο</span><span>{eur(total)}</span></div>
              <p className="text-[11px] text-gray-500 pt-1">Τα μεταφορικά τα επιβεβαιώνει ο προμηθευτής.</p>
            </div>

            {err && <p className="mt-3 text-[12.5px] text-red-600">{err}</p>}
            <button onClick={submit} disabled={busy || !lines.length} className="mt-3 w-full h-13 py-3.5 rounded-2xl text-white text-[15px] font-bold disabled:opacity-50" style={{ background: '#19A8C7' }}>
              {busy ? 'Αποστολή…' : `Αποστολή παραγγελίας · ${eur(total)}`}
            </button>
          </div>
        </div>
      )}
    </div>
  )
}
