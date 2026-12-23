'use client'
// PostHog (EU).
// • Με συγκατάθεση «Στατιστικά»: κανονικά αναλυτικά + καταγραφή οθόνης (μόνο χάρτης / πλυντήριο / checkout).
// • Χωρίς συγκατάθεση (απόρριψη ή δεν απάντησε ακόμα): cookieless — μόνο συνολικοί αριθμοί, χωρίς cookie/
//   localStorage, χωρίς αναγνώριση, ΧΩΡΙΣ καταγραφή οθόνης. (Απαιτεί «Cookieless server hash mode» στο project.)
// • Κρυμμένα ΟΛΑ τα πεδία (κινητό, email, κάρτα) + ό,τι έχει data-ph-mask.
// • Όχι για ομάδα/δοκιμές (lib/internal) · όχι dashboard/admin/σκάνερ.
// • Feature flags (A/B τεστ): import posthog from 'posthog-js'; posthog.getFeatureFlag('...')
import { useEffect, useRef } from 'react'
import { usePathname } from 'next/navigation'
import { getConsent, CONSENT_EVENT, type Consent } from '@/lib/consent'
import { isInternalDevice } from '@/lib/internal'
import { createClient } from '@/lib/supabase/client'

const KEY = process.env.NEXT_PUBLIC_POSTHOG_KEY || 'phc_Ac8hs7YFpsmESK5dzRuo6tTETub6BshhWtArERggUHWZ'
const HOST = 'https://eu.i.posthog.com'
const RECORD = /^\/(map|locations\/|booking(?!\/confirmed))/
const SKIP = /^\/(dashboard|admin|c\/|scan)/

type PH = typeof import('posthog-js').default

export function PostHogInit() {
  const path = usePathname() || '/'
  const ph = useRef<PH | null>(null)
  const consented = useRef(false)

  const record = (p: string) => {
    const posthog = ph.current
    if (!posthog) return
    const want = consented.current && RECORD.test(p) && !SKIP.test(p)
    if (want) { if (!posthog.sessionRecordingStarted()) posthog.startSessionRecording() }
    else if (posthog.sessionRecordingStarted()) posthog.stopSessionRecording()
  }

  const apply = async (analytics: boolean) => {
    const posthog = ph.current
    if (!posthog) return
    consented.current = analytics
    if (analytics) {
      posthog.opt_in_capturing()
      try {
        const { data } = await createClient().auth.getUser()
        if (data.user) posthog.identify(data.user.id)
      } catch { /* ignore */ }
    } else {
      posthog.opt_out_capturing() // on_reject → συνεχίζει cookieless (χωρίς αναγνώριση)
    }
    record(window.location.pathname)
  }

  useEffect(() => {
    if (!KEY || isInternalDevice() || SKIP.test(window.location.pathname)) return
    let alive = true
    void (async () => {
      const { default: posthog } = await import('posthog-js')
      if (!alive) return
      posthog.init(KEY, {
        api_host: HOST,
        ui_host: 'https://eu.posthog.com',
        cookieless_mode: 'on_reject',
        person_profiles: 'identified_only',
        capture_pageview: 'history_change',
        capture_pageleave: true,
        autocapture: true,
        disable_session_recording: true, // ξεκινά μόνο με συγκατάθεση και μόνο στις σελίδες RECORD
        session_recording: { maskAllInputs: true, maskTextSelector: '[data-ph-mask]' },
      })
      ph.current = posthog
      await apply(!!getConsent()?.analytics)
    })()
    const onConsent = (e: Event) => { void apply(!!(e as CustomEvent<Consent>).detail?.analytics) }
    window.addEventListener(CONSENT_EVENT, onConsent)
    return () => { alive = false; window.removeEventListener(CONSENT_EVENT, onConsent) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { record(path) }, [path])
  return null
}
