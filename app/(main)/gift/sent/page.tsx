'use client'

// Μετά την πληρωμή δώρου: επιβεβαίωση + link για να το στείλει και ο ίδιος (WhatsApp/Viber κ.λπ.).
import { Suspense, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { GiftWrap, GiftCard } from '@/components/GiftWrap'
import { funnel } from '@/lib/funnel'

type St = { status: string; code: string | null; url: string | null; recipientName: string; hasPhone: boolean; hasEmail: boolean; serviceName: string; location: string }

function Inner() {
  const sp = useSearchParams()
  const router = useRouter()
  const g = sp.get('g') || ''
  const [st, setSt] = useState<St | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    let tries = 0, alive = true
    const load = async () => {
      const r = await fetch(`/api/gifts/confirm?g=${encodeURIComponent(g)}`)
      if (r.status === 401) { router.replace(`/login?redirect=${encodeURIComponent(`/gift/sent?g=${g}`)}`); return }
      const d = await r.json().catch(() => null)
      if (!alive) return
      if (d) setSt(d)
      if (d && d.status !== 'pending') funnel('gift_paid', { meta: { price: d.price, g } })
      // Η πληρωμή μπορεί να επιβεβαιωθεί λίγα δευτερόλεπτα αργότερα.
      if (d && d.status === 'pending' && tries++ < 6) setTimeout(load, 2500)
    }
    load()
    return () => { alive = false }
  }, [g, router])

  const share = async () => {
    if (!st?.url) return
    const text = `Σου έκανα δώρο ένα πλύσιμο αυτοκινήτου 🎁 ${st.url}`
    try {
      if (navigator.share) { await navigator.share({ title: 'Δώρο πλυσίματος', text, url: st.url }); return }
    } catch { /* ακύρωσε */ }
    try { await navigator.clipboard.writeText(st.url); setCopied(true); setTimeout(() => setCopied(false), 2000) } catch { /* ignore */ }
  }

  const ok = st && st.status !== 'pending'
  return (
    <div className="mx-auto max-w-md px-5 pb-16 pt-[calc(var(--safe-top)+24px)]">
      <GiftWrap>
        <GiftCard>
          {!st ? <p className="text-[15px] text-gray-500">Φόρτωση…</p> : ok ? (
            <>
              <p className="text-[12px] font-bold tracking-[1.4px] uppercase text-[#B91C1C]">Έτοιμο 🎄</p>
              <h1 className="mt-1 text-[22px] font-bold text-[#10182A] leading-tight">Το δώρο σου στάλθηκε 🎁</h1>
              <p className="mt-1 text-[14px] font-semibold text-[#10182A]">Για: {st.recipientName}</p>
              <p className="mt-2 text-[14px] text-gray-600 leading-snug">
                {st.serviceName} {st.location ? `στο ${st.location}` : 'σε όποιο πλυντήριο θέλει'}. Του στείλαμε {st.hasPhone ? 'SMS' : ''}{st.hasPhone && st.hasEmail ? ' και ' : ''}{st.hasEmail ? 'email' : ''} με το δώρο.
              </p>
            </>
          ) : (
            <>
              <p className="text-[18px] font-bold text-[#10182A]">Επιβεβαιώνουμε την πληρωμή…</p>
              <p className="mt-1 text-[14px] text-gray-500">Λίγα δευτερόλεπτα. Αν δεν προχωρήσει, γράψε μας στο support@washio.gr.</p>
            </>
          )}
        </GiftCard>
      </GiftWrap>

      {ok && st.url && (
        <div className="mt-6 rounded-2xl border border-gray-200 p-4">
          <p className="text-[14px] font-semibold text-[#10182A]">Θες να του το στείλεις και εσύ;</p>
          <p className="mt-1 text-[13px] text-gray-500">Στείλ&apos; του το link σε Viber, WhatsApp ή Messenger.</p>
          <button onClick={share} className="mt-3 w-full rounded-[12px] py-3 text-[15px] font-semibold text-white" style={{ background: '#10182A' }}>
            {copied ? 'Αντιγράφηκε ✓' : 'Στείλε το link'}
          </button>
        </div>
      )}
      <button onClick={() => router.push('/')} className="mt-5 w-full text-center text-[14px] font-semibold text-gray-500">Αρχική</button>
    </div>
  )
}

export default function GiftSentPage() {
  return <Suspense fallback={null}><Inner /></Suspense>
}
