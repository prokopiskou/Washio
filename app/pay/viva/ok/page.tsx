'use client'

import { Suspense, useEffect, useState } from 'react'
import { useSearchParams } from 'next/navigation'

// Success URL της Viva: /pay/viva/ok?s=<orderCode>&t=<transactionId>
// Επαλήθευση στον server (/api/payments/viva/confirm) → σελίδα επιβεβαίωσης κράτησης.
function Inner() {
  const params = useSearchParams()
  const [msg, setMsg] = useState('Επιβεβαίωση πληρωμής…')

  useEffect(() => {
    const s = params.get('s') || ''
    const t = params.get('t') || ''
    let alive = true
    const run = async (attempt: number) => {
      try {
        const r = await fetch(`/api/payments/viva/confirm?s=${encodeURIComponent(s)}&t=${encodeURIComponent(t)}`, { cache: 'no-store' })
        const j = await r.json().catch(() => ({}))
        if (!alive) return
        if (j.next && (j.ok || j.pending || attempt >= 4)) { window.location.replace(j.next); return }
        if (attempt < 4) { setTimeout(() => run(attempt + 1), 2000); return }
        setMsg('Η πληρωμή καταχωρείται. Θα λάβεις email επιβεβαίωσης σε λίγα λεπτά.')
      } catch {
        if (alive && attempt < 4) setTimeout(() => run(attempt + 1), 2000)
      }
    }
    run(0)
    return () => { alive = false }
  }, [params])

  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 text-center bg-white">
      <div className="w-10 h-10 rounded-full border-2 border-washio-navy/15 border-t-washio-navy animate-spin mb-5" />
      <p className="text-[15px] font-semibold text-washio-navy">{msg}</p>
    </main>
  )
}

export default function VivaOkPage() {
  return <Suspense fallback={null}><Inner /></Suspense>
}
