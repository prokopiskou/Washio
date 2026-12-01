'use client'

import { Capacitor } from '@capacitor/core'
import { serverAdAllowed, CONSENT_EVENT } from '@/lib/consent'
import { useEffect } from 'react'
import { createClient } from '@/lib/supabase/client'
import { track } from '@/lib/analytics'
import { flyerRef, cleanAd } from '@/lib/acq'
import { isInternalUser, isInternalDevice, markInternalDevice } from '@/lib/internal'
import { ensureDeviceId } from '@/lib/device'

// Πυροδοτεί CompleteRegistration (Meta) / sign_up (GA4) ΜΙΑ φορά ανά ΝΕΑ εγγραφή,
// ανεξαρτήτως μεθόδου: OTP, Google, Apple, Facebook ή email/password.
//
// Γιατί χρειάζεται: το register page έστελνε CompleteRegistration ΜΟΝΟ για
// email/password — αλλά οι περισσότεροι εγγράφονται με OTP/OAuth από το login,
// που δεν έστελνε τίποτα. Χωρίς αυτό, τα Meta ads δεν μπορούν να βελτιστοποιήσουν
// για sign-ups. Κεντρικό σημείο = πιάνει όλες τις ροές.
const PIXEL_ID = process.env.NEXT_PUBLIC_META_PIXEL_ID

const PENDING_KEY = 'wsx_reg_pending'

function fireRegistration(userId: string, method: string) {
  // Client Pixel — eventId σταθερό ανά χρήστη.
  track('CompleteRegistration', { method }, { eventId: 'reg_' + userId })
  // Server-side CAPI backup (iOS ATT / ad-blockers) — ΙΔΙΟ eventId → dedup.
  try {
    fetch('/api/capi/registration', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ url: window.location.href }),
      keepalive: true,
    }).catch(() => {})
  } catch { /* ignore */ }
}

export function RegistrationTracker() {
  useEffect(() => {
    const supabase = createClient()
    // Αναγνωριστικό συσκευής (ένα −3€ ανά συσκευή) — σε κάθε σελίδα.
    ensureDeviceId()

    // Πιάσε τον κωδικό παραπομπής από το URL (?ref=ΚΩΔΙΚΟΣ) και κράτα τον σε
    // cookie 30 ημερών — θα διαβαστεί στο sign-up για να συνδεθεί ο νέος χρήστης.
    try {
      const sp = new URLSearchParams(window.location.search)
      // Συσκευή ομάδας χωρίς login: άνοιξε μία φορά washio.gr/?ws_internal=1
      if (sp.get('ws_internal') === '1') markInternalDevice()
      // Flyer (utm_source=flyer) → κωδικός FLYER, όχι WASHIO (να μη μπερδεύεται με τη διαφήμιση).
      const ref = flyerRef(sp) || sp.get('ref')
      if (ref) document.cookie = `ws_ref=${encodeURIComponent(ref.trim())}; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`
      const lp = sp.get('acq_lp') || sp.get('lp')
      if (lp === 'map' || lp === 'login' || lp === 'app') document.cookie = `ws_lp=${lp}; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`
      const acqRef = sp.get('acq_ref')
      if (acqRef && !ref) document.cookie = `ws_ref=${encodeURIComponent(acqRef.trim())}; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`
      // Ποια διαφήμιση: utm_content={{ad.name}} από το Meta → cookie ws_ad → user_metadata.acq_ad
      const ad = cleanAd(sp.get('acq_ad') || sp.get('utm_content'))
      if (ad) document.cookie = `ws_ad=${encodeURIComponent(ad)}; path=/; max-age=${60 * 60 * 24 * 30}; SameSite=Lax`
      const native = (() => { try { return Capacitor.isNativePlatform() } catch { return false } })()
      // Web από διαφήμιση → κράτα (IP + πλατφόρμα + διαφήμιση) για όποιον κατεβάσει μετά την εφαρμογή.
      if (!native && (ad || ref)) {
        fetch('/api/attrib', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
          body: JSON.stringify({ action: 'mark', ad, ref: ref || acqRef, lp }) }).catch(() => {})
      }
      // Εφαρμογή, 1η εκκίνηση, χωρίς σήμα διαφήμισης → βρες από ποια διαφήμιση ήρθε (ίδια IP, 48 ώρες).
      if (native && !document.cookie.includes('ws_ad=')) {
        const k = 'ws_attrib_claimed'
        if (!localStorage.getItem(k)) {
          localStorage.setItem(k, '1')
          fetch('/api/attrib', { method: 'POST', headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ action: 'claim', platform: Capacitor.getPlatform() }) }).catch(() => {})
        }
      }
    } catch { /* ignore */ }

    const { data: sub } = supabase.auth.onAuthStateChange((event, session) => {
      // SIGNED_IN = login μέσα στη σελίδα (OTP). INITIAL_SESSION = επιστροφή από
      // Google/Apple redirect ή άνοιγμα με ήδη ενεργό session — πριν χανόταν εδώ το −3€.
      if ((event !== 'SIGNED_IN' && event !== 'INITIAL_SESSION') || !session?.user) return
      const u = session.user

      // Ομάδα / δοκιμές: σημείωσε τη συσκευή και ΜΗΝ στείλεις τίποτα στο Meta/GA.
      if (isInternalUser(u)) markInternalDevice()

      // Λογαριασμός από guest checkout (email όχι επιβεβαιωμένο από τον κάτοχο): σε κανονική
      // σύνδεση από άλλο session ο server αποσυνδέει τα υπόλοιπα (βλ. /api/auth/verified).
      if ((u.app_metadata as { guest_unverified?: boolean } | undefined)?.guest_unverified) {
        fetch('/api/auth/verified', { method: 'POST', keepalive: true }).catch(() => {})
      }

      // −3€ καλωσορίσματος: ΜΙΑ φορά ανά χρήστη/συσκευή, ανεξαρτήτως πότε έκανε verify.
      // Ο server αποφασίζει (μόνο αν δεν έχει καμία κράτηση & δεν έχει ξαναπάρει welcome).
      try {
        const refKey = 'wsx_ref_' + u.id
        if (!localStorage.getItem(refKey)) {
          localStorage.setItem(refKey, '1')
          fetch('/api/referral/link', { method: 'POST', keepalive: true }).catch(() => {})
        }
      } catch {
        fetch('/api/referral/link', { method: 'POST', keepalive: true }).catch(() => {})
      }

      // ADVANCED MATCHING: μόλις ξέρουμε ποιος είναι ο χρήστης, «ταυτοποιούμε»
      // το pixel με email + user id. Το Meta τα κάνει hash client-side. Έτσι ΟΛΑ
      // τα επόμενα events (ViewContent, Purchase, CompleteRegistration…) matchάρουν
      // πολύ καλύτερα — χωρίς αυτό στέλναμε μηδέν στοιχεία χρήστη.
      try {
        const fbq = (window as unknown as { fbq?: (...a: unknown[]) => void }).fbq
        if (fbq && PIXEL_ID && u.email && !isInternalDevice()) {
          fbq('init', PIXEL_ID, {
            em: u.email.trim().toLowerCase(),
            external_id: u.id,
            ...(u.phone ? { ph: String(u.phone).replace(/[^0-9]/g, '') } : {}),
          })
        }
      } catch { /* ignore */ }

      // «Νέα εγγραφή» = ο λογαριασμός δημιουργήθηκε πρόσφατα. Με OTP ο λογαριασμός
      // δημιουργείται όταν ΖΗΤΗΘΕΙ ο κωδικός — αν το email αργήσει, το verify γίνεται
      // λεπτά αργότερα. Παράθυρο 60' (το dedup από κάτω εμποδίζει διπλό event).
      if (isInternalDevice()) return
      const createdMs = u.created_at ? new Date(u.created_at).getTime() : 0
      const isNew = createdMs > 0 && Date.now() - createdMs < 60 * 60 * 1000
      if (!isNew) return

      // De-dup ανά χρήστη — να μη σταλεί δεύτερη φορά αν ξανανοίξει το app.
      const key = 'wsx_reg_' + u.id
      try {
        if (localStorage.getItem(key)) return
        localStorage.setItem(key, '1')
      } catch { /* localStorage μπορεί να μην υπάρχει — συνέχισε */ }

      // Χωρίς cookie διαφήμισης (π.χ. κλικ στον browser του Instagram, εγγραφή στο Safari) →
      // ο server ψάχνει κλικ διαφήμισης από την ίδια IP/πλατφόρμα τις τελευταίες 72 ώρες (api/attrib).
      try {
        const hasAd = document.cookie.split('; ').some(c => c.startsWith('ws_ad='))
        const metaAd = (u.user_metadata as { acq_ad?: string } | undefined)?.acq_ad
        if (!hasAd && !metaAd) {
          let platform: string | undefined
          try { platform = Capacitor.isNativePlatform() ? Capacitor.getPlatform() : undefined } catch { /* web */ }
          setTimeout(() => {
            fetch('/api/attrib', { method: 'POST', headers: { 'Content-Type': 'application/json' }, keepalive: true,
              body: JSON.stringify({ action: 'signup', platform }) }).catch(() => {})
          }, 2500)
        }
      } catch { /* ignore */ }

      // A/B τεστ landing: ποια παραλλαγή (lp) έφερε τον χρήστη → user_metadata.acq_lp
      // (μετριέται με SQL: εγγραφές → checkout → κρατήσεις ανά παραλλαγή).
      try {
        const ck = (n: string) => document.cookie.split('; ').find(c => c.startsWith(n + '='))?.split('=')[1]
        const acqLp = ck('ws_lp')
        const already = (u.user_metadata as { acq_lp?: string } | undefined)?.acq_lp
        if (acqLp && !already) {
          const acqRef = decodeURIComponent(ck('ws_ref') || '') || null
          const acqAd = cleanAd(decodeURIComponent(ck('ws_ad') || ''))
          const data: Record<string, string> = { acq_lp: acqLp }
          if (acqRef) data.acq_ref = acqRef
          if (acqAd) data.acq_ad = acqAd
          // setTimeout: ΠΟΤΕ κλήση Supabase μέσα στο onAuthStateChange (κίνδυνος deadlock στο auth lock).
          setTimeout(() => { supabase.auth.updateUser({ data }).catch(() => {}) }, 0)
        }
      } catch { /* ignore */ }

      const method =
        (u.app_metadata as { provider?: string } | undefined)?.provider || 'otp'
      // Χωρίς συγκατάθεση ΑΚΟΜΑ (συχνά γράφεται πριν πατήσει το banner) → κράτα το και
      // στείλ' το μόλις δώσει συγκατάθεση (ίδιο eventId → χωρίς διπλομέτρηση).
      if (!serverAdAllowed()) {
        try { localStorage.setItem(PENDING_KEY, JSON.stringify({ id: u.id, method, at: Date.now() })) } catch { /* ignore */ }
        return
      }
      fireRegistration(u.id, method)
    })

    // Συγκατάθεση δόθηκε αργότερα → στείλε την εκκρεμή εγγραφή (έως 7 μέρες πίσω).
    const onConsent = () => {
      if (!serverAdAllowed()) return
      let p: { id?: string; method?: string; at?: number } | null = null
      try { p = JSON.parse(localStorage.getItem(PENDING_KEY) || 'null') } catch { p = null }
      if (!p?.id || !p.at || Date.now() - p.at > 7 * 864e5) return
      try { localStorage.removeItem(PENDING_KEY) } catch { /* ignore */ }
      // Το Pixel φορτώνει μόλις δοθεί συγκατάθεση → περίμενε λίγο.
      setTimeout(() => fireRegistration(p!.id!, p!.method || 'otp'), 2000)
    }
    window.addEventListener(CONSENT_EVENT, onConsent)
    onConsent()

    return () => {
      sub.subscription.unsubscribe()
      window.removeEventListener(CONSENT_EVENT, onConsent)
    }
  }, [])

  return null
}
