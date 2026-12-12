'use client'

// Δώρο πλυσίματος — φόρμα + πληρωμή: /gift/new?l=<locationId>&s=<serviceId>&v=car|suv  ή  /gift/new?open=1 (Μέσα & Έξω €15, όποιο πλυντήριο)
import { Suspense, useCallback, useEffect, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, PaymentElement, useElements, useStripe } from '@stripe/react-stripe-js'
import { createClient } from '@/lib/supabase/client'
import { useSwipeBack } from '@/lib/useSwipeBack'
import { GiftWrap, GiftCard } from '@/components/GiftWrap'
import { funnel } from '@/lib/funnel'

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!)
const eur = (n: number) => `${Number(n).toFixed(Number.isInteger(n) ? 0 : 2).replace('.', ',')}€`
const MSG_MAX = 300
type Preview = { serviceName: string; price: number; location: string; address: string; vehicleClass: string; validDays: number }

function PayForm({ clientSecret, email, giftId }: { clientSecret: string; email: string; giftId: string }) {
  const stripe = useStripe()
  const elements = useElements()
  const [busy, setBusy] = useState(false)
  const [ready, setReady] = useState(false)
  const [err, setErr] = useState('')
  const pay = async () => {
    if (!stripe || !elements || busy) return
    setBusy(true); setErr('')
    const { error: se } = await elements.submit()
    if (se) { setErr(se.message || 'Σφάλμα κάρτας'); setBusy(false); return }
    const { error } = await stripe.confirmPayment({
      elements, clientSecret,
      confirmParams: {
        return_url: `${window.location.origin}/gift/sent?g=${giftId}`,
        payment_method_data: { billing_details: { name: email || 'Washio', email: email || undefined, address: { country: 'GR' } } },
      },
    })
    if (error) { setErr(error.message || 'Η πληρωμή απέτυχε'); setBusy(false) }
  }
  return (
    <div>
      <PaymentElement onReady={() => setReady(true)} options={{
        layout: 'tabs',
        wallets: { applePay: 'auto', googlePay: 'auto', link: 'never' },
        terms: { card: 'never', applePay: 'never', googlePay: 'never' },
        fields: { billingDetails: { name: 'never', email: 'never', phone: 'never', address: { country: 'never', postalCode: 'auto' } } },
      }} />
      {err && <p className="mt-3 text-[13px] text-red-600">{err}</p>}
      <button onClick={pay} disabled={busy || !stripe || !ready}
        className="mt-4 w-full rounded-[14px] py-4 text-[16px] font-semibold text-white disabled:opacity-60"
        style={{ background: 'linear-gradient(135deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 10px 22px rgba(142,27,27,0.35)' }}>
        {busy ? 'Πληρωμή…' : '🎁 Πλήρωσε και στείλε το δώρο'}
      </button>
    </div>
  )
}

function Inner() {
  const sp = useSearchParams()
  const router = useRouter()
  const open = sp.get('open') === '1'
  const l = sp.get('l') || '', s = sp.get('s') || '', v = sp.get('v') === 'suv' ? 'suv' : 'car'
  const selfUrl = open ? '/gift/new?open=1' : `/gift/new?l=${l}&s=${s}&v=${v}`
  const [pv, setPv] = useState<Preview | null>(null)
  const [loadErr, setLoadErr] = useState('')
  const [email, setEmail] = useState('')
  const [senderName, setSenderName] = useState('')
  const [recipientName, setRecipientName] = useState('')
  const [phone, setPhone] = useState('')
  const [remail, setRemail] = useState('')
  const [message, setMessage] = useState('')
  const [err, setErr] = useState('')
  const [busy, setBusy] = useState(false)
  const [pay, setPay] = useState<{ secret: string; cs?: string; giftId: string } | null>(null)

  useEffect(() => {
    fetch(open ? '/api/gifts/intent?open=1' : `/api/gifts/intent?l=${encodeURIComponent(l)}&s=${encodeURIComponent(s)}&v=${v}`)
      .then(async r => { const d = await r.json().catch(() => ({})); if (!r.ok) setLoadErr(d.error || 'Δεν βρέθηκε'); else { setPv(d); funnel('gift_form', { locationId: l || undefined, meta: { price: d.price, open } }) } })
      .catch(() => setLoadErr('Σφάλμα σύνδεσης'))
    const sb = createClient()
    sb.auth.getUser().then(async ({ data }) => {
      if (!data.user) return
      setEmail(data.user.email || '')
      const { data: p } = await sb.from('profiles').select('full_name').eq('id', data.user.id).maybeSingle()
      if (p?.full_name) setSenderName(String(p.full_name))
    })
  }, [l, s, v, open])

  const goBack = useCallback(() => {
    if (pay) { setPay(null); return }
    if (window.history.length > 1) router.back(); else router.push('/gift')
  }, [pay, router])
  useSwipeBack(goBack)

  const proceed = async () => {
    setErr('')
    const { data } = await createClient().auth.getUser()
    if (!data.user) { router.push(`/login?redirect=${encodeURIComponent(selfUrl)}`); return }
    setBusy(true)
    const r = await fetch('/api/gifts/intent', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ open, locationId: l, serviceId: s, vehicleClass: v, senderName, recipientName, recipientPhone: phone, recipientEmail: remail, message }),
    })
    const d = await r.json().catch(() => ({}))
    setBusy(false)
    if (!r.ok || !d.clientSecret) { setErr(d.error || 'Σφάλμα'); return }
    setPay({ secret: d.clientSecret, cs: d.customerSessionClientSecret || undefined, giftId: d.giftId })
    funnel('gift_pay_open', { locationId: l || undefined, meta: { open, price: d.price, phone: !!phone, email: !!remail, msg: !!message } })
    window.scrollTo({ top: 0, behavior: 'smooth' })
  }

  const input = 'w-full rounded-[12px] border border-gray-200 px-3.5 py-3 text-[16px] text-[#10182A] outline-none focus:border-[#B91C1C]'
  const label = 'block text-[13px] font-semibold text-gray-600 mb-1.5'

  return (
    <div className="mx-auto max-w-md px-5 pb-16 pt-[calc(var(--safe-top)+8px)]">
      <button onClick={goBack} aria-label="Πίσω" className="-ml-2 mb-3 w-11 h-11 rounded-full flex items-center justify-center active:bg-gray-100">
        <ChevronLeft size={26} className="text-[#10182A]" />
      </button>

      {loadErr ? (
        <div className="rounded-2xl border border-gray-200 p-5">
          <p className="text-[15px] text-[#10182A]">{loadErr}</p>
          <button onClick={() => router.push('/map?gift=1')} className="mt-4 text-[14px] font-semibold text-[#B91C1C]">← Διάλεξε άλλο πλύσιμο</button>
        </div>
      ) : !pv ? (
        <div className="h-[260px] rounded-[26px] bg-gray-100 animate-pulse" />
      ) : (
        <>
          <GiftWrap compact>
            <GiftCard>
              <p className="text-[12px] font-bold tracking-[1.4px] uppercase text-[#B91C1C]">Δώρο πλυσίματος</p>
              <p className="mt-1 text-[19px] font-bold text-[#10182A] leading-tight">{pv.serviceName}{pv.vehicleClass === 'suv' ? ' · SUV' : ''}</p>
              <p className="mt-0.5 text-[14px] text-gray-500">{pv.location}</p>
              <div className="mt-3 flex items-center justify-between border-t border-gray-100 pt-3">
                <span className="text-[13px] text-gray-500">Ισχύει 2 μήνες</span>
                <span className="text-[22px] font-bold text-[#10182A]">{eur(pv.price)}</span>
              </div>
              {(recipientName || message) && (
                <div className="mt-3 rounded-[14px] px-3.5 py-3" style={{ background: '#FFF7E6', border: '1px solid #F3D38B' }}>
                  {recipientName && <p className="text-[13px] font-semibold text-[#B7791F]">Για: {recipientName}{senderName ? ` · Από: ${senderName}` : ''}</p>}
                  {message && <p className="mt-1 text-[14px] text-[#10182A] whitespace-pre-line leading-snug">{message}</p>}
                </div>
              )}
            </GiftCard>
          </GiftWrap>

          {pay ? (
            <div className="mt-6">
              <p className="mb-3 text-[15px] font-semibold text-[#10182A]">Πληρωμή · {eur(pv.price)}</p>
              <Elements key={pay.secret} stripe={stripePromise} options={{
                mode: 'payment', amount: Math.round(pv.price * 100), currency: 'eur', paymentMethodTypes: ['card'], locale: 'el',
                ...(pay.cs ? { customerSessionClientSecret: pay.cs } : {}),
                appearance: { theme: 'stripe', variables: { colorPrimary: '#B91C1C', colorText: '#10182A', borderRadius: '12px', fontSizeBase: '16px' } },
              }}>
                <PayForm clientSecret={pay.secret} email={email} giftId={pay.giftId} />
              </Elements>
            </div>
          ) : (
            <div className="mt-6 space-y-4">
              <div>
                <label className={label}>Το όνομά σου</label>
                <input className={input} value={senderName} onChange={e => setSenderName(e.target.value)} maxLength={60} placeholder="π.χ. Μαρία" autoComplete="name" />
              </div>
              <div>
                <label className={label}>Σε ποιον το κάνεις δώρο</label>
                <input className={input} value={recipientName} onChange={e => setRecipientName(e.target.value)} maxLength={60} placeholder="Όνομα φίλου" />
              </div>
              <div>
                <label className={label}>Κινητό φίλου</label>
                <input className={input} value={phone} onChange={e => setPhone(e.target.value)} inputMode="tel" maxLength={20} placeholder="69…" autoComplete="off" />
              </div>
              <div>
                <label className={label}>Email φίλου</label>
                <input className={input} value={remail} onChange={e => setRemail(e.target.value)} inputMode="email" maxLength={120} placeholder="φίλος@email.com" autoComplete="off" />
                <p className="mt-1.5 text-[12px] text-gray-400">Βάλε κινητό, email ή και τα δύο. Του στέλνουμε το δώρο αμέσως.</p>
              </div>
              <div>
                <label className={label}>Ευχή <span className="font-normal text-gray-400">(προαιρετικό)</span></label>
                <textarea className={`${input} min-h-[96px] resize-none`} value={message} onChange={e => setMessage(e.target.value.slice(0, MSG_MAX))}
                  placeholder="Καλά Χριστούγεννα! 🎄" />
                <p className="mt-1 text-right text-[11px] text-gray-400">{message.length}/{MSG_MAX}</p>
              </div>
              {err && <p className="text-[14px] text-red-600">{err}</p>}
              <button onClick={proceed} disabled={busy}
                className="w-full rounded-[14px] py-4 text-[16px] font-semibold text-white disabled:opacity-60"
                style={{ background: 'linear-gradient(135deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 10px 22px rgba(142,27,27,0.35)' }}>
                {busy ? '…' : `Συνέχεια στην πληρωμή · ${eur(pv.price)}`}
              </button>
            </div>
          )}
        </>
      )}
    </div>
  )
}

export default function GiftNewPage() {
  return <Suspense fallback={null}><Inner /></Suspense>
}
