'use client'

// Τα πακέτα μου: υπόλοιπο πλυσιμάτων + «Χρησιμοποίησε 1 πλύσιμο» → QR για την είσοδο του τούνελ.
import { Suspense, useCallback, useEffect, useRef, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { useSwipeBack } from '@/lib/useSwipeBack'
import { CheckinQR, cachedQr, storeQr } from '@/components/CheckinQR'
import { funnel } from '@/lib/funnel'

type MyPack = { id: string; name: string; total: number; left: number; expiresAt: string; location: string; address: string; locationId: string; usable: boolean; fresh: boolean; status: string; tunnel?: boolean; slug?: string }

type MySub = { id: string; status: string; cancel_at_period_end: boolean; current_period_end: string | null; price: number; wash_packs?: { name?: string; washes?: number } | null; locations?: { name?: string } | null }

function fmtDate(iso: string) {
  const d = new Date(iso)
  return `${d.getDate()}/${d.getMonth() + 1}/${d.getFullYear()}`
}

function Inner() {
  const sp = useSearchParams()
  const router = useRouter()
  const pi = sp.get('payment_intent') || ''
  const [packs, setPacks] = useState<MyPack[] | null>(null)
  const [qr, setQr] = useState<{ id: string; code: string; ref: string } | null>(null)
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [subs, setSubs] = useState<MySub[]>([])
  const [subBusy, setSubBusy] = useState('')
  const loadSubs = useCallback(async () => {
    const r = await fetch('/api/packs/subscription').catch(() => null)
    const d = r && r.ok ? await r.json().catch(() => ({})) : {}
    setSubs((d as { subs?: MySub[] }).subs || [])
  }, [])
  useEffect(() => { loadSubs() }, [loadSubs])
  // Μόλις έγινε συνδρομή (?sub=ok): το webhook μπορεί να αργήσει λίγα δευτερόλεπτα.
  useEffect(() => {
    if (sp.get('sub') !== 'ok') return
    const t1 = setTimeout(() => { loadSubs(); load() }, 2500), t2 = setTimeout(() => { loadSubs(); load() }, 6000)
    return () => { clearTimeout(t1); clearTimeout(t2) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sp])
  const toggleSub = async (s: MySub) => {
    if (!s.cancel_at_period_end && !confirm('Να σταματήσει η συνδρομή; Τα πλυσίματα του μήνα που πλήρωσες ισχύουν κανονικά μέχρι το τέλος του.')) return
    setSubBusy(s.id); setErr('')
    const r = await fetch('/api/packs/subscription', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: s.id, action: s.cancel_at_period_end ? 'resume' : 'cancel' }) })
    setSubBusy('')
    if (!r.ok) { setErr('Δεν έγινε η αλλαγή — δοκίμασε ξανά'); return }
    loadSubs()
  }

  const load = useCallback(async () => {
    const r = await fetch(`/api/packs/mine${pi ? `?pi=${encodeURIComponent(pi)}` : ''}`)
    if (r.status === 401) { router.replace(`/login?redirect=${encodeURIComponent('/profile/packs')}`); return }
    const d = await r.json().catch(() => ({}))
    setPacks(d.packs || [])
  }, [pi, router])

  useEffect(() => { load() }, [load])
  // Αν το webhook αργεί: ξαναδοκίμασε 2 φορές μετά την πληρωμή.
  useEffect(() => {
    if (!pi || !packs || packs.some(p => p.fresh)) return
    const t = setTimeout(load, 2500)
    return () => clearTimeout(t)
  }, [pi, packs, load])

  const use = async (p: MyPack) => {
    setErr(''); setBusy(p.id)
    const cached = cachedQr('pack_' + p.id + '_' + new Date().toDateString())
    if (cached) { setQr({ id: p.id, code: cached, ref: '' }) }
    const r = await fetch('/api/packs/use', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ purchaseId: p.id }) })
    const d = await r.json().catch(() => ({}))
    setBusy('')
    if (!r.ok) { setErr(d.error || 'Σφάλμα'); setQr(null); return }
    funnel('pack_use', { locationId: p.locationId, meta: { reused: !!d.reused } })
    storeQr('pack_' + p.id + '_' + new Date().toDateString(), d.checkin)
    setQr({ id: p.id, code: d.checkin, ref: d.ref })
    setPacks(ps => (ps || []).map(x => x.id === p.id ? { ...x, left: d.left } : x))
  }

  // Μεμονωμένο πλύσιμο με κάρτα (?auto=1): μόλις φανεί η αγορά → βγαίνει κατευθείαν το QR.
  const autoRef = useRef(false)
  useEffect(() => {
    if (autoRef.current || sp.get('auto') !== '1' || !packs) return
    const p = packs.find(x => x.fresh && x.usable && x.total === 1 && x.tunnel !== false)
    if (p) { autoRef.current = true; void use(p) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [packs, sp])

  const goBack = useCallback(() => { router.push('/profile') }, [router])
  useSwipeBack(goBack)

  return (
    <div className="mx-auto max-w-md px-5 pb-16 pt-[calc(var(--safe-top)+8px)]">
      <button onClick={goBack} aria-label="Πίσω"
        className="-ml-2 mb-3 w-11 h-11 rounded-full flex items-center justify-center active:bg-gray-100">
        <ChevronLeft size={26} className="text-[#10182A]" />
      </button>
      <h1 className="text-[24px] font-semibold text-[#10182A]">Τα πακέτα μου</h1>
      {pi && packs?.some(p => p.fresh) && (
        <p className="mt-3 rounded-xl px-3 py-2 text-[14px] font-medium" style={{ background: '#E7F6EF', color: '#0F7A5C' }}>✓ Η αγορά ολοκληρώθηκε.</p>
      )}
      {sp.get('sub') === 'ok' && (
        <p className="mt-3 rounded-xl px-3 py-2 text-[14px] font-medium" style={{ background: '#E7F6EF', color: '#0F7A5C' }}>✓ Η συνδρομή ενεργοποιήθηκε. Τα πλυσίματα του μήνα εμφανίζονται παρακάτω.</p>
      )}
      {err && <p className="mt-3 text-[14px] text-red-600">{err}</p>}
      {subs.length > 0 && (
        <div className="mt-6 space-y-3">
          <p className="text-[12px] font-semibold uppercase tracking-wide text-gray-400">Συνδρομές</p>
          {subs.map(s => (
            <div key={s.id} className="rounded-2xl border border-gray-200 p-4">
              <div className="flex items-baseline justify-between">
                <p className="text-[16px] font-semibold text-[#10182A]">{s.locations?.name || ''}</p>
                <p className="text-[15px] font-semibold text-[#10182A]">{Number(s.price).toFixed(2).replace('.', ',')}€<span className="text-[12px] text-gray-500">/μήνα</span></p>
              </div>
              <p className="mt-0.5 text-[13px] text-gray-500">{s.wash_packs?.name || ''}</p>
              <p className="mt-1 text-[13px] text-gray-500">
                {s.status === 'past_due' ? 'Η τελευταία χρέωση απέτυχε — έλεγξε την κάρτα σου.'
                  : s.cancel_at_period_end ? `Λήγει ${s.current_period_end ? fmtDate(s.current_period_end) : ''} · δεν θα ξαναχρεωθεί`
                  : `Επόμενη χρέωση ${s.current_period_end ? fmtDate(s.current_period_end) : ''}`}
              </p>
              <button onClick={() => toggleSub(s)} disabled={subBusy === s.id} className="mt-2 text-[14px] font-medium disabled:opacity-50" style={{ color: s.cancel_at_period_end ? '#078EAD' : '#B91C1C' }}>
                {subBusy === s.id ? '…' : s.cancel_at_period_end ? 'Συνέχισε τη συνδρομή' : 'Ακύρωση συνδρομής'}
              </button>
            </div>
          ))}
        </div>
      )}
      {packs === null && <p className="mt-6 text-[14px] text-gray-400">Φόρτωση…</p>}
      {packs?.length === 0 && (
        <p className="mt-6 text-[14px] text-gray-500">{pi ? 'Ολοκληρώνουμε την αγορά… (λίγα δευτερόλεπτα)' : 'Δεν έχεις πακέτα ακόμα.'}</p>
      )}

      <div className="mt-6 space-y-3">
        {packs?.map(p => (
          <div key={p.id} className="rounded-2xl border border-gray-200 p-4">
            <div className="flex items-baseline justify-between">
              <p className="text-[16px] font-semibold text-[#10182A]">{p.location}</p>
              <p className="text-[15px] font-semibold text-[#10182A]">{p.left}/{p.total}</p>
            </div>
            <p className="mt-0.5 text-[13px] text-gray-500">{p.name} · έως {fmtDate(p.expiresAt)}</p>
            <div className="mt-3 h-1.5 w-full overflow-hidden rounded-full bg-gray-100">
              <div className="h-full rounded-full" style={{ width: `${(p.left / Math.max(1, p.total)) * 100}%`, background: '#078EAD' }} />
            </div>

            {qr?.id === p.id ? (
              <div className="mt-4 flex flex-col items-center">
                <CheckinQR code={qr.code} size={200} />
                <p className="mt-2 text-[14px] font-medium text-[#10182A]">Δείξε το στην είσοδο</p>
                {qr.ref && <p className="font-mono text-[12px] text-gray-400">{qr.ref}</p>}
                <p className="mt-1 text-center text-[12px] text-gray-400">Ισχύει σήμερα. Αν δεν σκαναριστεί, το πλύσιμο δεν χρεώνεται.</p>
              </div>
            ) : p.usable && p.tunnel === false ? (
              // Πλυντήριο με ραντεβού: κλείνεις ώρα και στην πληρωμή διαλέγεις «Από το πακέτο».
              <button onClick={() => router.push(p.slug ? `/locations/${p.slug}` : '/map')}
                className="mt-4 w-full rounded-2xl py-3.5 text-[15px] font-semibold text-white" style={{ background: '#10182A' }}>
                Κλείσε ραντεβού
              </button>
            ) : p.usable ? (
              <button onClick={() => use(p)} disabled={!!busy}
                className="mt-4 w-full rounded-2xl py-3.5 text-[15px] font-semibold text-white disabled:opacity-60" style={{ background: '#10182A' }}>
                {busy === p.id ? '…' : 'Χρησιμοποίησε 1 πλύσιμο'}
              </button>
            ) : (
              <p className="mt-3 text-[13px] text-gray-400">{p.left <= 0 ? 'Ολοκληρώθηκε' : 'Έληξε'}</p>
            )}
            {!p.usable && p.left <= 0 && (
              <button onClick={() => router.push(`/packs?l=${p.locationId}`)} className="mt-2 text-[14px] font-medium" style={{ color: '#078EAD' }}>Νέο πακέτο →</button>
            )}
          </div>
        ))}
      </div>
    </div>
  )
}

export default function MyPacksPage() {
  return <Suspense fallback={null}><Inner /></Suspense>
}
