'use client'

// Banner αρχικής: «Κάνε δώρο ένα πλύσιμο» (Χριστούγεννα) → /gift. Κρύβεται μετά τα Φώτα.
import Link from 'next/link'
import { ChevronRight } from 'lucide-react'

const UNTIL = '2027-01-07'

export function GiftBanner() {
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())
  if (today >= UNTIL) return null
  return (
    <Link href="/gift"
      className="relative overflow-hidden w-full rounded-[22px] px-4 py-4 flex items-center gap-3.5 text-left active:scale-[0.99] transition-transform"
      style={{ background: 'linear-gradient(135deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 10px 24px rgba(142,27,27,0.28)' }}>
      {/* κορδέλα */}
      <span aria-hidden className="absolute inset-y-0 right-[74px] w-[14px]" style={{ background: 'linear-gradient(90deg,#B8912A,#F2D16B,#D4AF37)' }} />
      <span aria-hidden className="absolute right-3 top-1/2 -translate-y-1/2 text-[44px] leading-none">🎁</span>
      <div className="relative flex-1 min-w-0 pr-[84px]">
        <p className="text-[11px] font-bold tracking-[1.3px] uppercase text-[#FDE68A]">Χριστούγεννα</p>
        <p className="mt-0.5 text-[17px] font-bold text-white leading-tight">Κάνε δώρο ένα πλύσιμο</p>
        <p className="mt-1 text-[12.5px] text-white/80 flex items-center gap-0.5">Σε φίλο, με ευχή · το λαμβάνει αμέσως <ChevronRight size={14} /></p>
      </div>
    </Link>
  )
}
