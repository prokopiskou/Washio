'use client'
// «Έφυγε χωρίς κράτηση» στη σελίδα πλυντηρίου / στο παράθυρο του χάρτη: τι έβλεπε τη στιγμή που έφυγε
// (υπηρεσία, τιμή, μέρα, ώρα, αν η ώρα μπήκε αυτόματα). Καταγράφεται ΜΟΝΟ αν είχε διαλέξει ώρα.
// Πότε: κρύβεται η σελίδα (κλείνει app/tab), φεύγει από τη σελίδα, ή (χάρτης) αλλάζει πλυντήριο / κλείνει το παράθυρο.
import { useEffect, useRef } from 'react'
import { funnel } from '@/lib/funnel'

export type LeaveSnap = { locationId: string } & Record<string, unknown>

export function useWasherLeave(key: string | null, snap: () => LeaveSnap | null): () => void {
  const last = useRef<LeaveSnap | null>(null)
  const booked = useRef(false)
  const fired = useRef(false)
  // Στιγμιότυπο της ΤΡΕΧΟΥΣΑΣ οθόνης μετά από κάθε render (τα cleanups τρέχουν πριν ενημερωθεί → κρατάει το προηγούμενο).
  useEffect(() => { last.current = snap() })
  useEffect(() => {
    booked.current = false; fired.current = false
    const start = Date.now()
    const fire = () => {
      if (booked.current || fired.current || !last.current) return
      fired.current = true
      const { locationId, ...meta } = last.current // locationId πάει χωριστά (όριο κλειδιών στο meta)
      funnel('washer_leave', { locationId, once: false, meta: { ...meta, secs: Math.round((Date.now() - start) / 1000) } })
    }
    const onHide = () => { if (document.visibilityState === 'hidden') fire() }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); fire() }
  }, [key])
  return () => { booked.current = true }
}

/** Πόσες μέρες μετά από σήμερα (Αθήνα) είναι η ημερομηνία YYYY-MM-DD. */
export function daysAhead(ymd: string, today: string): number {
  const a = Date.UTC(+ymd.slice(0, 4), +ymd.slice(5, 7) - 1, +ymd.slice(8, 10))
  const b = Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1, +today.slice(8, 10))
  return Math.round((a - b) / 864e5)
}
