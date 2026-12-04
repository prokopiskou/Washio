'use client'

import { Suspense } from 'react'
import { useSearchParams } from 'next/navigation'

// Failure URL της Viva: /pay/viva/fail?s=<orderCode>&eventId=<κωδικός>
// Καμία κράτηση δεν γράφτηκε. Επιστροφή στο checkout (το URL το κράτησε η σελίδα κράτησης).
const REASONS: Record<string, string> = {
  '10051': 'Ανεπαρκές υπόλοιπο στην κάρτα.',
  '10054': 'Η κάρτα έχει λήξει.',
  '10005': 'Η τράπεζα απέρριψε τη συναλλαγή.',
  '10041': 'Η κάρτα έχει δηλωθεί ως χαμένη.',
  '10043': 'Η κάρτα έχει δηλωθεί ως κλεμμένη.',
  '2061': 'Η επιβεβαίωση της τράπεζας (3D Secure) δεν ολοκληρώθηκε.',
  '2062': 'Η επιβεβαίωση της τράπεζας (3D Secure) δεν ολοκληρώθηκε.',
}

function Inner() {
  const params = useSearchParams()
  const reason = REASONS[params.get('eventId') || ''] || 'Η πληρωμή δεν ολοκληρώθηκε.'
  const back = () => {
    let url = '/map'
    try { url = sessionStorage.getItem('ws_viva_back') || url } catch { /* ignore */ }
    window.location.replace(url)
  }
  return (
    <main className="min-h-screen flex flex-col items-center justify-center px-6 text-center bg-white">
      <div className="w-12 h-12 rounded-full bg-red-50 flex items-center justify-center text-red-500 text-xl font-bold mb-4">!</div>
      <h1 className="text-[18px] font-bold text-washio-navy mb-1">Δεν έγινε χρέωση</h1>
      <p className="text-[14px] text-washio-navy/60 mb-6 max-w-[300px]">{reason} Η ώρα σου δεν κλείστηκε. Δοκίμασε ξανά ή διάλεξε «Στο πλυντήριο».</p>
      <button onClick={back} className="w-full max-w-[320px] h-12 rounded-xl bg-washio-navy text-white font-semibold">Δοκίμασε ξανά</button>
    </main>
  )
}

export default function VivaFailPage() {
  return <Suspense fallback={null}><Inner /></Suspense>
}
