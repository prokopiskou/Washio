'use client'

import { useEffect, useState, Suspense } from 'react'
import Link from 'next/link'
import { openDirections, directionsWebUrl } from '@/lib/open-directions'
import { useRouter, useSearchParams } from 'next/navigation'
import { Check, MapPin } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { CheckinQR, cachedQr, storeQr } from '@/components/CheckinQR'
import { AddToCalendar } from '@/components/AddToCalendar'
import { AddToWallet } from '@/components/AddToWallet'
import { successHaptic } from '@/lib/haptics'
import { track } from '@vercel/analytics'
import { track as trackEvent } from '@/lib/analytics'
import { funnel } from '@/lib/funnel'
import { PushReminderButton } from '@/components/PushReminderPrompt'
import { WashioLoader } from '@/components/WashioLoader'
import { useT, useLocale } from '@/lib/i18n'
import { useCatalogName } from '@/lib/catalog-i18n'

const T = {
  el: {
    confirmedTitle1: 'Η κράτησή σου', confirmedTitle2: 'επιβεβαιώθηκε',
    cashSub: 'Πληρωμή με μετρητά στο κατάστημα', emailSub: 'Στείλαμε email επιβεβαίωσης',
    passCaption: 'Επιβεβαίωση Κράτησης', refLabel: 'Κωδικός',
    qrHint: 'Δείξ\' το στο πλυντήριο όταν φτάσεις',
    usefulInstructions: 'Σημαντικές πληροφορίες',
    washroom: 'Πλυντήριο', dateLabel: 'Ημ/νία', timeLabel: 'Ώρα',
    serviceLabel: 'Υπηρεσία', plateLabel: 'Πινακίδα',
    cashTotal: 'Πληρώνεις στο πλυντήριο', total: 'Σύνολο',
    viewBookings: 'Δες τις κρατήσεις μου', backHome: 'Πίσω στην αρχική',
    bookAnother: 'Κάνε κράτηση για άλλη μέρα', loading: 'Φόρτωση...',
    showOnMap: 'Εμφάνιση στο χάρτη',
  },
  en: {
    confirmedTitle1: 'Your booking is', confirmedTitle2: 'confirmed',
    cashSub: 'Pay with cash at the store', emailSub: 'We sent a confirmation email',
    passCaption: 'Booking Confirmation', refLabel: 'Code',
    qrHint: 'Show this at the car wash when you arrive',
    usefulInstructions: 'Important information',
    washroom: 'Car wash', dateLabel: 'Date', timeLabel: 'Time',
    serviceLabel: 'Service', plateLabel: 'Plate',
    cashTotal: 'Pay at the venue', total: 'Total',
    viewBookings: 'View my bookings', backHome: 'Back to home',
    bookAnother: 'Book for another day', loading: 'Loading...',
    showOnMap: 'Show on map',
  },
}

function PassRow({ caption, value, mono }: { caption: string; value: string; mono?: boolean }) {
  return (
    <div>
      <p className="text-[10px] font-medium uppercase tracking-[1.4px] text-white/45">
        {caption}
      </p>
      <p
        className="mt-0.5 text-[15px] font-semibold text-white"
        style={{
          fontFamily: mono ? 'ui-monospace, "SF Mono", monospace' : undefined,
          letterSpacing: mono ? '0.8px' : '-0.2px',
        }}
      >
        {value}
      </p>
    </div>
  )
}

function ConfirmedContent() {
  const router = useRouter()
  const t = useT(T)
  const { locale } = useLocale()
  const tn = useCatalogName()
  const params = useSearchParams()
  const [bookingRef, setBookingRef] = useState('')
  const [locationName, setLocationName] = useState('Washio')
  const [locationAddress, setLocationAddress] = useState('')
  const [locationCity, setLocationCity] = useState('')
  const [locationCoords, setLocationCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [locationInstructions, setLocationInstructions] = useState('')
  const [show, setShow] = useState(false)
  // Επισκέπτης χωρίς σύνδεση (κράτηση σε υπάρχοντα λογαριασμό): ο κωδικός QR έρχεται στο URL (cc).
  // QR: από το URL (μετρητά: έρχεται από το create-cash) ή από την τοπική μνήμη → αμέσως, χωρίς αναμονή.
  const [qrCode, setQrCode] = useState<string | null>(() => { const c = params.get('cc') || ''; return /^[A-Za-z0-9._-]{4,64}$/.test(c) ? c : cachedQr('ref_' + (params.get('ref') || '')) })
  // QR check-in της κράτησης (μόλις υπάρχει ref) — ο ίδιος με το email.
  useEffect(() => {
    if (qrCode && params.get('cc')) { if (bookingRef) storeQr('ref_' + bookingRef, qrCode); return }
    if (!/^WS-[A-Z0-9]{4,16}$/i.test(bookingRef)) return
    let alive = true, tries = 0
    let timer: ReturnType<typeof setTimeout> | undefined
    // Κάρτα: η κράτηση γράφεται από το webhook λίγα δευτερόλεπτα μετά → ξαναδοκιμάζει.
    const load = () => {
      fetch(`/api/bookings/checkin-code?ref=${encodeURIComponent(bookingRef)}`).then(r => r.ok ? r.json() : null)
        .then(j => {
          if (!alive) return
          if (j?.code) { setQrCode(j.code as string); storeQr('ref_' + bookingRef, j.code as string) }
          else if (++tries < 8) timer = setTimeout(load, 3000)
        }).catch(() => { if (alive && ++tries < 8) timer = setTimeout(load, 3000) })
    }
    load()
    return () => { alive = false; if (timer) clearTimeout(timer) }
  }, [bookingRef])

  // Pull all booking details from query params
  const service = params.get('service') || ''
  const date = params.get('date') || ''
  const time = params.get('time') || ''
  const plate = params.get('plate') || ''
  const total = params.get('total') || ''
  const range = params.get('range') || ''
  const refParam = params.get('ref') || ''
  const isCash = params.get('method') === 'cash'

  // 'ok' = πραγματική κράτηση βρέθηκε · 'pending' = περιμένουμε το webhook ·
  // 'failed' = το Stripe γύρισε redirect_status≠succeeded (π.χ. 3DS απέτυχε).
  const [payState, setPayState] = useState<'ok' | 'pending' | 'slow' | 'failed'>('pending')
  // Πακέτο αγοράστηκε αλλά η ώρα δεν κλείστηκε (γέμισε) → το πακέτο μένει, διαλέγει άλλη ώρα.
  const [packSlotFull, setPackSlotFull] = useState('')

  useEffect(() => {
    setShow(true)

    const fetchAndNotify = async () => {
      const intentId = params.get('payment_intent')
      const redirectStatus = params.get('redirect_status')

      // Αποτυχημένη/ακυρωμένη πληρωμή ΔΕΝ είναι επιβεβαίωση.
      if (redirectStatus && redirectStatus !== 'succeeded') {
        setPayState('failed')
        return
      }

      const applyLocation = (loc: any) => {
        if (!loc) return
        if (loc.name) setLocationName(loc.name)
        if (loc.address) setLocationAddress(loc.address)
        if (loc.city) setLocationCity(loc.city)
        if (loc.lat != null && loc.lng != null) setLocationCoords({ lat: Number(loc.lat), lng: Number(loc.lng) })
        if (loc.extra_instructions) setLocationInstructions(loc.extra_instructions)
      }
      const supabase = createClient()

      // Πακέτο αγορασμένο ΜΕΣΑ στο checkout → η ώρα κλείνει μετά την πληρωμή (api/packs/confirm-book, idempotent).
      if (params.get('method') === 'packbuy' && intentId) {
        for (let attempt = 0; attempt < 12; attempt++) {
          let j: { ok?: boolean; ref?: string; checkin?: string; slotFull?: boolean; pending?: boolean; error?: string } = {}
          try { const r = await fetch(`/api/packs/confirm-book?pi=${encodeURIComponent(intentId)}`, { cache: 'no-store' }); j = await r.json() } catch { /* retry */ }
          if (j.ok && j.ref) {
            setBookingRef(j.ref)
            setPayState('ok')
            successHaptic()
            track('booking_paid')
            purchaseOnce(j.ref, parseFloat(total || '0'))
            try {
              const { data } = await supabase.from('bookings').select('locations(name, address, city, lat, lng, extra_instructions)').eq('booking_ref', j.ref).maybeSingle()
              if (data) applyLocation(data.locations as any)
            } catch { /* ok */ }
            return
          }
          if (j.ok === false && !j.pending) { setPackSlotFull(j.error || 'Η ώρα γέμισε όσο πλήρωνες.'); setPayState('ok'); return }
          await new Promise(r => setTimeout(r, 2500))
        }
        setPayState('slow')
        return
      }

      // Το ref έρχεται ΕΤΟΙΜΟ στο URL (κάρτα: από create-intent metadata·
      // μετρητά: από create-cash). Το δείχνουμε ΑΜΕΣΩΣ — ποτέ «-----».
      if (refParam) {
        setBookingRef(refParam)
        setPayState('ok')
        successHaptic()
        track('booking_paid')
        purchaseOnce(refParam, parseFloat(total || '0'))
        // Στοιχεία πλυντηρίου (best-effort, session-independent μέσω server).
        try {
          if (intentId) {
            const r = await fetch(`/api/bookings/by-intent?pi=${encodeURIComponent(intentId)}`)
            if (r.ok) { const j = await r.json(); if (j.location) applyLocation(j.location) }
          } else {
            const { data } = await supabase
              .from('bookings').select('locations(name, address, city, lat, lng, extra_instructions)')
              .eq('booking_ref', refParam).maybeSingle()
            if (data) applyLocation(data.locations as any)
            else if (params.get('lid')) {
              // Επισκέπτης χωρίς σύνδεση: στοιχεία πλυντηρίου από τα δημόσια δεδομένα.
              const { data: l } = await supabase.from('locations').select('name, address, city, lat, lng, extra_instructions').eq('id', params.get('lid')!).maybeSingle()
              if (l) applyLocation(l as any)
            }
          }
        } catch { /* το ref φαίνεται ήδη */ }
        return
      }

      // Κάρτα: η κράτηση γράφεται από το webhook λίγο μετά. Ρωτάμε μέχρι ~40''.
      // ΠΟΤΕ ψεύτικος κωδικός — μόνο ο πραγματικός από τη βάση.
      if (intentId) {
        for (let attempt = 0; attempt < 16; attempt++) {
          // Μέσω server (service role) — δεν εξαρτάται από το session, που
          // μετά το redirect του Stripe μπορεί να μην έχει φορτωθεί → RLS block.
          let found: { ref?: string; location?: any } | null = null
          try {
            const res = await fetch(`/api/bookings/by-intent?pi=${encodeURIComponent(intentId)}`)
            if (res.ok) found = await res.json()
          } catch { /* retry */ }
          if (found?.ref) {
            setBookingRef(found.ref)
            applyLocation(found.location)
            setPayState('ok')
            successHaptic()
            track('booking_paid')
            // eventId = booking_ref → dedup με το server-side CAPI (webhook).
            purchaseOnce(found.ref, parseFloat(total || '0'))
            return
          }
          await new Promise(r => setTimeout(r, 2500))
        }
        // Η πληρωμή πέρασε αλλά το webhook αργεί να γράψει την κράτηση. ΔΕΝ
        // δείχνουμε ψεύτικο ref ή ατέρμονο spinner — φιλικό μήνυμα «καταχωρείται».
        setPayState('slow')
        successHaptic()
        track('booking_paid')
        purchaseOnce(intentId, parseFloat(total || '0'))
        return
      }

      setPayState('failed')
    }

    fetchAndNotify()
  }, [])

  // Υπηρεσία εύρους (βιολογικός): δείχνουμε εύρος, όχι σταθερό ποσό.
  const totalFormatted = range ? `€${range}` : total ? `€${parseFloat(total).toFixed(2)}` : '—'

  const dirTarget = { ...locationCoords, name: locationName, address: locationAddress, city: locationCity }
  const mapsUrl = locationAddress ? directionsWebUrl(dirTarget) : ''

  if (packSlotFull) return (
    <main className="min-h-screen bg-white flex flex-col items-center justify-center px-6 text-center">
      <p className="text-[40px]">🎟</p>
      <h1 className="mt-2 text-[20px] font-bold text-[#10182A]">Το πακέτο σου είναι ενεργό</h1>
      <p className="mt-2 text-[14px] text-gray-600 max-w-[320px]">{packSlotFull} Η ώρα δεν κλείστηκε, αλλά δεν χάθηκε κανένα πλύσιμο. Διάλεξε άλλη ώρα και στην πληρωμή πάτα «Από το πακέτο σου».</p>
      <button onClick={() => router.push(params.get('lid') ? '/map' : '/profile/packs')}
        className="mt-6 w-full max-w-[320px] h-12 rounded-xl bg-gray-900 text-white text-[15px] font-semibold">Διάλεξε άλλη ώρα</button>
      <button onClick={() => router.push('/profile/packs')} className="mt-3 text-[13px] font-medium text-blue-600">Τα πακέτα μου</button>
    </main>
  )

  return (
    <main className="min-h-screen bg-white flex flex-col items-center">
      <div className="w-full max-w-md min-h-screen flex flex-col pb-10">

        {/* Scrollable body */}
        <div className="flex-1 px-5 pt-20 pb-10">

          {/* Check badge */}
          <div className="flex justify-center mb-5">
            <div
              className="w-16 h-16 rounded-full bg-gray-900 flex items-center justify-center"
              style={{
                boxShadow: '0 8px 24px rgba(0,0,0,0.16)',
                transform: show ? 'scale(1)' : 'scale(0.4)',
                opacity: show ? 1 : 0,
                transition: 'transform 380ms cubic-bezier(.2,.9,.3,1.15), opacity 380ms ease',
              }}
            >
              {payState === 'failed'
                ? <span className="text-white text-[26px] font-bold leading-none">!</span>
                : <Check size={28} color="white" strokeWidth={2.6} />}
            </div>
          </div>

          {payState === 'failed' ? (
            <>
              <h1 className="text-[24px] font-bold tracking-tight text-center text-gray-900 leading-[1.2]">
                Η πληρωμή δεν ολοκληρώθηκε
              </h1>
              <p className="text-[14px] text-gray-500 text-center mt-2">
                Δεν έγινε χρέωση και δεν δημιουργήθηκε κράτηση. Δοκίμασε ξανά.
              </p>
              <Link href="/map" className="mt-6 block w-full h-12 leading-[48px] text-center rounded-xl bg-gray-900 text-white text-[14px] font-semibold">
                Πίσω στον χάρτη
              </Link>
            </>
          ) : (
            <>
              <h1 className="text-[24px] font-bold tracking-tight text-center text-gray-900 leading-[1.2]">
                {payState === 'pending' && !isCash
                  ? <>Επιβεβαιώνουμε<br />την πληρωμή σου…</>
                  : payState === 'slow'
                  ? <>Η πληρωμή<br />ολοκληρώθηκε ✅</>
                  : params.get('moved') === '1'
                  ? <>Η ώρα σου<br />άλλαξε ✅</>
                  : <>{t.confirmedTitle1}<br />{t.confirmedTitle2}</>}
              </h1>
              <p className="text-[14px] text-gray-500 text-center mt-2">
                {payState === 'pending' && !isCash
                  ? 'Λίγα δευτερόλεπτα. Θα λάβεις και email με τον κωδικό κράτησης.'
                  : payState === 'slow'
                  ? 'Η κράτησή σου καταχωρείται — θα τη βρεις στις «Κρατήσεις μου» και στο email σου σε λίγο.'
                  : (isCash ? t.cashSub : t.emailSub)}
              </p>
              {payState === 'slow' && (
                <div className="flex flex-col gap-2.5 mt-8">
                  <button onClick={() => router.push('/profile/bookings')}
                    className="w-full rounded-xl bg-gray-900 text-white text-[15px] font-semibold flex items-center justify-center" style={{ height: 52 }}>
                    {t.viewBookings}
                  </button>
                  <button onClick={() => router.push('/')}
                    className="w-full rounded-xl bg-white border border-gray-200 text-gray-900 text-[15px] font-semibold flex items-center justify-center" style={{ height: 52 }}>
                    {t.backHome}
                  </button>
                </div>
              )}
            </>
          )}

          {payState !== 'failed' && payState !== 'slow' && (<>
          {/* Apple Wallet–style pass */}
          <div
            className="mt-8 bg-gray-900 text-white rounded-[20px] p-5 relative overflow-hidden"
            style={{
              boxShadow: '0 20px 40px rgba(0,0,0,0.18), 0 2px 4px rgba(0,0,0,0.08)',
            }}
          >
            {/* perforation notches */}
            <div className="absolute -left-2 top-1/2 w-4 h-4 rounded-full bg-white" />
            <div className="absolute -right-2 top-1/2 w-4 h-4 rounded-full bg-white" />

            {/* Top: brand + caption */}
            <div className="flex justify-between items-center">
              <div className="flex items-center gap-2">
                <div className="w-[26px] h-[26px] rounded-lg bg-white flex items-center justify-center">
                  <div
                    className="w-2 h-2 bg-gray-900"
                    style={{
                      borderRadius: '50% 50% 50% 0',
                      transform: 'rotate(-45deg)',
                    }}
                  />
                </div>
                <span className="text-[14px] font-semibold tracking-tight text-white">Washio</span>
              </div>
              <p className="text-[10px] font-medium tracking-[1.4px] uppercase text-white/55">
                {t.passCaption}
              </p>
            </div>

            {/* Booking ref */}
            <p className="text-[11px] font-medium tracking-[1.4px] uppercase text-white/45 mt-6">
              {t.refLabel}
            </p>
            <p
              className="text-[28px] font-semibold mt-1 text-white"
              style={{
                fontFamily: 'ui-monospace, "SF Mono", monospace',
                letterSpacing: '1px',
              }}
            >
              {bookingRef || 'WS-—————'}
            </p>

            {/* Body — info rows + QR */}
            <div className="flex gap-[18px] items-start mt-6">
              <div className="flex-1 flex flex-col gap-3.5">
                <PassRow caption={t.washroom} value={locationName} />
                <div className="flex gap-6">
                  <PassRow caption={t.dateLabel} value={date || '—'} />
                  <PassRow caption={t.timeLabel} value={time || '—'} />
                </div>
                <PassRow caption={t.serviceLabel} value={tn(service) || '—'} />
                {plate && <PassRow caption={t.plateLabel} value={plate} mono />}
              </div>
            </div>

            {/* Σημειώσεις πλυντηρίου — ΠΑΝΩ από το QR, να τις βλέπουν όλοι */}
            {locationInstructions && (
              <div className="mt-6 rounded-2xl px-4 py-3.5" style={{ background: '#FFF4D6', border: '1.5px solid #F2C94C' }}>
                <p className="text-[11px] font-bold tracking-[1.2px] uppercase mb-1.5" style={{ color: '#8A6A0C' }}>
                  ⚠️ {t.usefulInstructions}
                </p>
                <p className="text-[14px] text-gray-900 font-medium leading-relaxed whitespace-pre-line">
                  {locationInstructions}
                </p>
              </div>
            )}

            {/* QR check-in — το δείχνει στο πλυντήριο */}
            {qrCode && (
              <div className="mt-6 flex flex-col items-center">
                <div className="bg-white rounded-2xl p-3">
                  <CheckinQR code={qrCode} size={176} />
                </div>
                <p className="text-[12px] text-white/60 mt-2.5 text-center">{t.qrHint}</p>
              </div>
            )}
            {/* Θέση του QR κρατημένη (χωρίς «πήδημα») όσο έρχεται — μόνο σε παλιές συνδέσεις χωρίς cc. */}
            {!qrCode && (
              <div className="mt-6 flex flex-col items-center">
                <div className="bg-white/10 rounded-2xl animate-pulse" style={{ width: 200, height: 200 }} />
              </div>
            )}

            {/* Apple / Google Wallet — μόνο το κουμπί της συσκευής */}
            {/* Υπενθύμιση με push — ψηλά, δίπλα στο QR (πριν ήταν στο τέλος της σελίδας: ~2% από browser) */}
            <PushReminderButton dark where="confirmed" className="mt-5" />

            {qrCode && <AddToWallet code={qrCode} locale={locale} className="mt-3" />}

            {/* Πρόσθεσε στο ημερολόγιο — ο πελάτης διαλέγει Google / Apple / Outlook */}
            {/^\d{4}-\d{2}-\d{2}$/.test(params.get('d') || '') && /^\d{1,2}:\d{2}/.test(time) && (
              <div className="mt-5">
                <AddToCalendar dark locale={locale} event={{
                  title: `Πλύσιμο · ${locationName}`,
                  date: params.get('d')!, time: time.slice(0, 5), durMin: Number(params.get('dur')) || 60,
                  location: [locationName, locationAddress, locationCity].filter(Boolean).join(', '),
                  details: `${service}${bookingRef ? ` · Κράτηση ${bookingRef}` : ''} · washio.gr`,
                }} />
              </div>
            )}

            {/* Dotted separator + total */}
            <div
              className="mt-6 pt-4 flex justify-between items-baseline"
              style={{ borderTop: '1.5px dashed rgba(255,255,255,0.18)' }}
            >
              <p className="text-[11px] font-medium tracking-[1.4px] uppercase text-white/55">
                {params.get('method') === 'deposit' ? 'Προκαταβολή ✓' : params.get('method') === 'pack' ? 'Πληρωμή' : params.get('method') === 'packbuy' ? 'Πακέτο (μαζί με αυτό)' : isCash ? t.cashTotal : t.total}
              </p>
              <p className="text-[24px] font-bold tracking-tight text-white">
                {params.get('method') === 'deposit' ? `€${parseFloat(params.get('dep') || '0').toFixed(2)}` : params.get('method') === 'pack' ? '🎟 Από πακέτο' : totalFormatted}
              </p>
            </div>
            {params.get('method') === 'deposit' && (
              <p className="mt-1.5 text-[12px] text-white/70 text-right">
                Υπόλοιπο στο πλυντήριο: {total ? `€${Math.max(0, parseFloat(total) - parseFloat(params.get('dep') || '0')).toFixed(2)}` : 'τελική τιμή − προκαταβολή'}
              </p>
            )}
          </div>

          {/* Actions */}
          <div className="flex flex-col gap-2.5 mt-6">
            {/* Θέλει άλλη ώρα αμέσως μετά την κράτηση → αλλαγή ώρας (όχι νέα κράτηση + ακύρωση). */}
            {payState === 'ok' && bookingRef && bookingRef !== '-----' && (
              <button
                onClick={async () => {
                  try {
                    const { data } = await createClient().from('bookings').select('id').eq('booking_ref', bookingRef).maybeSingle()
                    if (data?.id) { router.push(`/profile/bookings/${data.id}?reschedule=1`); return }
                  } catch { /* fallback */ }
                  router.push('/profile/bookings')
                }}
                className="w-full rounded-xl bg-white border border-gray-200 text-gray-900 text-[15px] font-semibold tracking-tight flex items-center justify-center gap-2"
                style={{ height: 52 }}
              >
                🔁 Αλλαγή ώρας/μέρας
              </button>
            )}
            <button
              onClick={() => router.push('/profile/bookings')}
              className="w-full h-13 rounded-xl bg-gray-900 text-white text-[15px] font-semibold tracking-tight flex items-center justify-center"
              style={{ height: 52 }}
            >
              {t.viewBookings}
            </button>
            {mapsUrl && (
              <a
                href={mapsUrl}
                onClick={e => { e.preventDefault(); openDirections(dirTarget) }}
                className="w-full rounded-xl bg-white border border-gray-200 text-gray-900 text-[15px] font-semibold tracking-tight flex items-center justify-center gap-2"
                style={{ height: 52 }}
              >
                <MapPin size={18} />
                {t.showOnMap}
              </a>
            )}
            <button
              onClick={() => router.push('/')}
              className="w-full h-13 rounded-xl bg-white border border-gray-200 text-gray-900 text-[15px] font-semibold tracking-tight flex items-center justify-center"
              style={{ height: 52 }}
            >
              {t.backHome}
            </button>
            <button
              onClick={() => router.push('/map')}
              className="text-[13px] font-medium text-blue-600 mt-2"
            >
              {t.bookAnother}
            </button>
          </div>

          </>)}
        </div>
      </div>
    </main>
  )
}

// Purchase ΜΙΑ φορά ανά κράτηση: η σελίδα ξαναφορτώνει (refresh, «πίσω», άνοιγμα της εφαρμογής)
// και πριν έστελνε νέο Purchase κάθε φορά → η Meta μετρούσε περισσότερες κρατήσεις απ' όσες υπάρχουν.
function purchaseOnce(ref: string | null | undefined, value: number) {
  if (!ref) return
  const k = 'ws_purchase_' + ref
  try { if (localStorage.getItem(k)) return; localStorage.setItem(k, '1') } catch { /* χωρίς storage: στείλε */ }
  trackEvent('Purchase', { value, currency: 'EUR' }, { eventId: ref })
  funnel('booked')
}

export default function ConfirmedPage() {
  return (
    <Suspense
      fallback={
        <main className="min-h-screen bg-white flex items-center justify-center">
          <WashioLoader />
        </main>
      }
    >
      <ConfirmedContent />
    </Suspense>
  )
}