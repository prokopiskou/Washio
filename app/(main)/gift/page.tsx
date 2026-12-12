'use client'

// Δώρο πλυσίματος — αρχική σελίδα. Κύρια επιλογή: έτοιμο δώρο Μέσα & Έξω €15 (ο φίλος διαλέγει πλυντήριο).
// Δευτερεύουσα: συγκεκριμένο πλυντήριο/υπηρεσία από τον χάρτη.
import { useCallback, useEffect } from 'react'
import { useRouter } from 'next/navigation'
import { ChevronLeft, MapPin, MessageCircle, Send } from 'lucide-react'
import { useSwipeBack } from '@/lib/useSwipeBack'
import { GiftWrap, GiftCard } from '@/components/GiftWrap'
import { funnel } from '@/lib/funnel'

export default function GiftHome() {
  const router = useRouter()
  const goBack = useCallback(() => { if (window.history.length > 1) router.back(); else router.push('/') }, [router])
  useSwipeBack(goBack)
  useEffect(() => { funnel('gift_view', { meta: { src: new URLSearchParams(window.location.search).get('c') || '' } }) }, [])
  const steps = [
    { icon: MapPin, h: 'Διαλέγει εκείνος πλυντήριο', t: 'Πάνω από 50 πλυντήρια σε Αθήνα και Θεσσαλονίκη. Για ΙΧ και SUV.' },
    { icon: MessageCircle, h: 'Γράψε σε ποιον και μια ευχή', t: 'Κινητό ή email του φίλου σου, και ό,τι θες να του πεις.' },
    { icon: Send, h: 'Το λαμβάνει αμέσως', t: 'SMS και email με το δώρο. Κλείνει ώρα όποτε θέλει και στο πλυντήριο δεν πληρώνει τίποτα.' },
  ]
  return (
    <div className="mx-auto max-w-md px-5 pb-16 pt-[calc(var(--safe-top)+8px)]">
      <button onClick={goBack} aria-label="Πίσω" className="-ml-2 mb-3 w-11 h-11 rounded-full flex items-center justify-center active:bg-gray-100">
        <ChevronLeft size={26} className="text-[#10182A]" />
      </button>

      <GiftWrap>
        <GiftCard>
          <p className="text-[12px] font-bold tracking-[1.4px] uppercase text-[#B91C1C]">Χριστούγεννα με Washio</p>
          <h1 className="mt-1.5 text-[24px] font-bold leading-[1.15] text-[#10182A]">Κάνε δώρο ένα πλύσιμο</h1>
          <p className="mt-2 text-[14px] leading-snug text-gray-600">Πλύσιμο μέσα & έξω, σε όποιο πλυντήριο θέλει. Πληρώνεις εσύ, εκείνος απλώς κλείνει ώρα.</p>
          <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-3">
            <span className="text-[13px] text-gray-500">Ισχύει 2 μήνες</span>
            <span className="text-[24px] font-bold text-[#10182A]">15€</span>
          </div>
        </GiftCard>
      </GiftWrap>

      <div className="mt-6 space-y-3">
        {steps.map((s, i) => (
          <div key={i} className="flex gap-3.5 items-start rounded-2xl border border-gray-200 bg-white px-4 py-3.5">
            <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0" style={{ background: '#FDECEC' }}>
              <s.icon size={18} className="text-[#B91C1C]" strokeWidth={2} />
            </div>
            <div className="min-w-0">
              <p className="text-[15px] font-semibold text-[#10182A]">{s.h}</p>
              <p className="mt-0.5 text-[13px] text-gray-500 leading-snug">{s.t}</p>
            </div>
          </div>
        ))}
      </div>

      <button onClick={() => { funnel('gift_open_pick', { meta: { src: new URLSearchParams(window.location.search).get('c') || '' } }); router.push('/gift/new?open=1') }}
        className="mt-6 w-full rounded-[14px] py-4 text-[16px] font-semibold text-white active:scale-[0.99] transition-transform"
        style={{ background: 'linear-gradient(135deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 10px 22px rgba(142,27,27,0.35)' }}>
        🎁 Στείλε το δώρο · 15€
      </button>
      <p className="mt-3 text-center text-[12px] text-gray-400">Το δώρο ισχύει 2 μήνες · πληρωμή με κάρτα</p>
      <button onClick={() => router.push('/map?gift=1')} className="mt-5 w-full text-center text-[14px] font-semibold text-[#B91C1C] active:opacity-70">
        Θες συγκεκριμένο πλυντήριο ή βιολογικό; Διάλεξε από τον χάρτη →
      </button>
    </div>
  )
}
