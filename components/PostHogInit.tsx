'use client'
// PostHog (EU) — αναλυτικά + καταγραφή συνεδρίας ΜΟΝΟ με συγκατάθεση «Στατιστικά».
// • Καταγραφή μόνο σε χάρτη / σελίδα πλυντηρίου / checkout (εκεί χάνουμε κόσμο).
// • Κρυμμένα ΟΛΑ τα πεδία (κινητό, email, κάρτα) + ό,τι έχει data-ph-mask.
// • Όχι για ομάδα/δοκιμές (lib/internal) · όχι dashboard/admin.
// • Ανάκληση συγκατάθεσης → σταματά αμέσως (opt_out).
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

  const start = async () => {
    if (ph.current || !KEY || isInternalDevice()) return
    const { default: posthog } = await import('posthog-js')
    posthog.init(KEY, {
      api_host: HOST,
      ui_host: 'https://eu.posthog.com',
      person_profiles: 'identified_only',
      capture_pageview: 'history_change',
      capture_pageleave: true,
      autocapture: true,
      disable_session_recording: true, // ξεκινά μόνο στις σελίδες RECORD (παρακάτω)
      session_recording: { maskAllInputs: true, maskTextSelector: '[data-ph-mask]' },
      respect_dnt: true,
    })
    posthog.opt_in_capturing()
    ph.current = posthog
    try {
      const { data } = await createClient().auth.getUser()
      if (data.user) posthog.identify(data.user.id)
    } catch { /* ignore */ }
    record(window.location.pathname)
  }

  const record = (p: string) => {
    const posthog = ph.current
    if (!posthog) return
    if (RECORD.test(p) && !SKIP.test(p)) { if (!posthog.sessionRecordingStarted()) posthog.startSessionRecording() }
    else if (posthog.sessionRecordingStarted()) posthog.stopSessionRecording()
  }

  useEffect(() => {
    if (SKIP.test(window.location.pathname)) return
    if (getConsent()?.analytics) void start()
    const onConsent = (e: Event) => {
      const c = (e as CustomEvent<Consent>).detail
      if (c?.analytics) void start()
      else if (ph.current) { ph.current.stopSessionRecording(); ph.current.opt_out_capturing(); ph.current = null }
    }
    window.addEventListener(CONSENT_EVENT, onConsent)
    return () => window.removeEventListener(CONSENT_EVENT, onConsent)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  useEffect(() => { record(path) }, [path])
  return null
}
