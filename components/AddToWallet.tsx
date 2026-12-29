'use client'

// «Πρόσθεσε στο Apple Wallet / Google Wallet» — εμφανίζεται ΜΟΝΟ το κουμπί της συσκευής
// (iPhone → Apple, Android → Google) και μόνο αν ο server έχει ρυθμισμένα κλειδιά (/api/wallet/config).
import { useEffect, useState } from 'react'
import { funnel } from '@/lib/funnel'

type Os = 'ios' | 'android' | 'web'
let cfgCache: Promise<{ apple: boolean; google: boolean }> | null = null
const getCfg = () => (cfgCache ||= fetch('/api/wallet/config').then(r => r.json()).catch(() => ({ apple: false, google: false })))

async function detect(): Promise<{ native: boolean; os: Os }> {
  try {
    const { Capacitor } = await import('@capacitor/core')
    if (Capacitor.isNativePlatform()) return { native: true, os: Capacitor.getPlatform() as Os }
  } catch { /* web */ }
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent : ''
  const iPadOS = typeof navigator !== 'undefined' && /Macintosh/.test(ua) && (navigator.maxTouchPoints || 0) > 1
  return { native: false, os: /android/i.test(ua) ? 'android' : (/iphone|ipad|ipod/i.test(ua) || iPadOS) ? 'ios' : 'web' }
}

export function AddToWallet({ code, locale = 'el', className = '' }: { code: string; locale?: string; className?: string }) {
  const [kind, setKind] = useState<'apple' | 'google' | null>(null)
  const [native, setNative] = useState(false)
  const en = locale === 'en'

  useEffect(() => {
    let alive = true
    Promise.all([getCfg(), detect()]).then(([cfg, d]) => {
      if (!alive) return
      setNative(d.native)
      setKind(d.os === 'ios' && cfg.apple ? 'apple' : d.os === 'android' && cfg.google ? 'google' : null)
    })
    return () => { alive = false }
  }, [])

  if (!kind || !code) return null
  const url = `${typeof window !== 'undefined' ? window.location.origin : 'https://www.washio.gr'}/api/wallet/${kind}?c=${encodeURIComponent(code)}`

  const open = async () => {
    funnel('wallet_add', { meta: { to: kind } })
    if (native) {
      // iPhone app: το in-app Safari δείχνει το φύλλο «Προσθήκη στο Wallet». Android app: ανοίγει το Google Wallet / Chrome.
      try { const { Browser } = await import('@capacitor/browser'); await Browser.open({ url }); return } catch { /* */ }
    }
    window.location.href = url
  }

  return (
    <button type="button" onClick={open}
      className={`w-full h-12 rounded-xl flex items-center justify-center gap-2.5 text-[14px] font-semibold text-white bg-black active:opacity-80 ${className}`}
      style={{ border: '1px solid rgba(255,255,255,0.18)' }}>
      <WalletIcon kind={kind} />
      {kind === 'apple' ? (en ? 'Add to Apple Wallet' : 'Πρόσθεσε στο Apple Wallet') : (en ? 'Add to Google Wallet' : 'Πρόσθεσε στο Google Wallet')}
    </button>
  )
}

function WalletIcon({ kind }: { kind: 'apple' | 'google' }) {
  if (kind === 'apple') {
    return (
      <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden>
        <rect x="1" y="1" width="20" height="16" rx="3" fill="#fff" />
        <rect x="1" y="3" width="20" height="3" fill="#3FA9F5" />
        <rect x="1" y="6" width="20" height="3" fill="#F7B538" />
        <rect x="1" y="9" width="20" height="3" fill="#FF5F57" />
        <path d="M1 12h7a3 3 0 0 0 6 0h7v2a3 3 0 0 1-3 3H4a3 3 0 0 1-3-3z" fill="#222" />
      </svg>
    )
  }
  return (
    <svg width="22" height="18" viewBox="0 0 22 18" aria-hidden>
      <rect x="1" y="1" width="20" height="16" rx="3" fill="#4285F4" />
      <rect x="1" y="5" width="20" height="4" fill="#34A853" />
      <rect x="1" y="9" width="20" height="4" fill="#FBBC04" />
      <rect x="1" y="13" width="20" height="4" rx="2" fill="#EA4335" />
    </svg>
  )
}
