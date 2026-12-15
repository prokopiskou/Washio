'use client'
// Κάρτα στο dashboard: «Συμπλήρωσε IBAN για να σου στείλουμε τα χρήματα» — εμφανίζεται ΜΟΝΟ αν λείπει IBAN.
import { useEffect, useRef, useState } from 'react'

export function IbanCard({ locationId }: { locationId: string }) {
  const [state, setState] = useState<null | { hasIban: boolean; masked: string; holder: string }>(null)
  const [iban, setIban] = useState('')
  const [holder, setHolder] = useState('')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState('')
  const [done, setDone] = useState('')
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!locationId) return
    fetch(`/api/dashboard/iban?locationId=${encodeURIComponent(locationId)}`)
      .then(r => r.ok ? r.json() : null).then(d => { if (d) setState(d) }).catch(() => {})
  }, [locationId])
  useEffect(() => {
    if (state && !state.hasIban && new URLSearchParams(window.location.search).get('iban') === '1') {
      setTimeout(() => ref.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 300)
    }
  }, [state])

  if (!state || (state.hasIban && !done)) return null
  if (done) return (
    <div className="rounded-[18px] border border-green-200 bg-green-50 px-5 py-4">
      <p className="text-[15px] font-semibold text-green-800">✓ Το IBAN αποθηκεύτηκε</p>
      <p className="mt-1 text-[13px] text-green-700">{done}</p>
    </div>
  )

  const save = async () => {
    setBusy(true); setErr('')
    const r = await fetch('/api/dashboard/iban', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ locationId, iban, holder }) }).catch(() => null)
    const d = r ? await r.json().catch(() => ({})) : {}
    setBusy(false)
    if (!r || !r.ok) { setErr(d.error || 'Σφάλμα. Δοκίμασε ξανά.'); return }
    setDone(`${d.masked} · ${d.holder}. Θα σου στείλουμε τα χρήματα σε αυτόν τον λογαριασμό.`)
  }
  const input = 'w-full rounded-[12px] border border-gray-200 bg-white px-3.5 py-3 text-[15px] text-gray-900 outline-none focus:border-[#19A8C7]'
  return (
    <div ref={ref} className="rounded-[18px] border border-amber-300 bg-amber-50 px-5 py-4">
      <p className="text-[15px] font-bold text-amber-900">💶 Έχεις χρήματα να πάρεις από το Washio</p>
      <p className="mt-1 text-[13px] leading-snug text-amber-800">
        Πελάτες πλήρωσαν με κάρτα μέσω της εφαρμογής. Για να σου μεταφέρουμε τα χρήματα, συμπλήρωσε τον λογαριασμό σου.
      </p>
      <div className="mt-3 space-y-2.5">
        <input className={input} value={iban} onChange={e => { setIban(e.target.value.toUpperCase()); setErr('') }} placeholder="IBAN (GR…)" autoCapitalize="characters" autoComplete="off" />
        <input className={input} value={holder} onChange={e => { setHolder(e.target.value); setErr('') }} placeholder="Όνομα δικαιούχου (όπως στην τράπεζα)" autoComplete="off" />
        {err && <p className="text-[13px] text-red-600">{err}</p>}
        <button onClick={save} disabled={busy || !iban.trim() || !holder.trim()}
          className="w-full rounded-[12px] py-3 text-[15px] font-semibold text-white disabled:opacity-50" style={{ background: '#10182A' }}>
          {busy ? '…' : 'Αποθήκευση λογαριασμού'}
        </button>
      </div>
      <p className="mt-2 text-[11.5px] text-amber-700">Τα στοιχεία τα βλέπει μόνο το Washio, για την απόδοση των πληρωμών.</p>
    </div>
  )
}
