'use client'

// Χριστουγεννιάτικο «περιτύλιγμα» δώρου: κόκκινο κουτί με χρυσή κορδέλα, φιόγκο και χιόνι.
// Χρησιμοποιείται στη σελίδα δώρου (/gift), στην προεπισκόπηση πριν την πληρωμή και στη σελίδα του φίλου.
import type { ReactNode } from 'react'

const SNOW = [
  [8, 12, 3], [22, 30, 2], [36, 8, 2.5], [55, 22, 2], [70, 10, 3], [86, 26, 2], [92, 6, 2.5],
  [14, 62, 2], [30, 78, 2.5], [62, 70, 2], [78, 84, 3], [90, 58, 2], [46, 90, 2],
]

export function GiftWrap({ children, compact = false }: { children?: ReactNode; compact?: boolean }) {
  return (
    <div className="relative overflow-hidden rounded-[26px]"
      style={{ background: 'linear-gradient(160deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 16px 34px rgba(142,27,27,0.35)' }}>
      {/* χιόνι */}
      {SNOW.map(([x, y, r], i) => (
        <span key={i} aria-hidden className="absolute rounded-full bg-white/70"
          style={{ left: `${x}%`, top: `${y}%`, width: r * 2, height: r * 2, filter: 'blur(0.3px)' }} />
      ))}
      {/* κορδέλα: κάθετη + οριζόντια */}
      <div aria-hidden className="absolute inset-y-0 left-1/2 -translate-x-1/2 w-[34px]"
        style={{ background: 'linear-gradient(90deg, #B8912A 0%, #F2D16B 45%, #D4AF37 100%)' }} />
      <div aria-hidden className={`absolute inset-x-0 ${compact ? 'top-[46px]' : 'top-[64px]'} h-[30px]`}
        style={{ background: 'linear-gradient(180deg, #B8912A 0%, #F2D16B 45%, #D4AF37 100%)' }} />
      {/* φιόγκος */}
      <div aria-hidden className={`absolute left-1/2 -translate-x-1/2 ${compact ? 'top-[26px]' : 'top-[40px]'} text-[44px] leading-none select-none`}
        style={{ filter: 'drop-shadow(0 4px 6px rgba(0,0,0,0.25))' }}>🎀</div>
      <div className={`relative ${compact ? 'pt-[96px]' : 'pt-[124px]'} px-5 pb-5`}>
        {children}
      </div>
    </div>
  )
}

/** Λευκή «κάρτα» πάνω στο περιτύλιγμα. */
export function GiftCard({ children }: { children: ReactNode }) {
  return <div className="relative rounded-[20px] bg-white px-4 py-4" style={{ boxShadow: '0 10px 24px rgba(0,0,0,0.18)' }}>{children}</div>
}
