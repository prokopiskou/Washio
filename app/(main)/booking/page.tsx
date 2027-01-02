'use client'

import { applyPromo, promoAppliesTo } from '@/lib/promotions'
import { formatDuration } from '@/lib/duration'
import { Suspense, useEffect, useRef, useState, useSyncExternalStore } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft, Lock, Calendar, Sparkles, Mail, Check, Droplet, Car } from 'lucide-react'
import { loadStripe } from '@stripe/stripe-js'
import { Elements, PaymentElement, useStripe, useElements } from '@stripe/react-stripe-js'
import { createClient } from '@/lib/supabase/client'
import { mediumTap, errorHaptic, selectionHaptic } from '@/lib/haptics'
import { track } from '@vercel/analytics'
import { track as trackEvent } from '@/lib/analytics'
import { funnel } from '@/lib/funnel'
import { WashioLoader } from '@/components/WashioLoader'
import { useT, useLocale, Locale } from '@/lib/i18n'
import { translateCatalogName } from '@/lib/catalog-i18n'
import { AddonIcon, addonMeta } from '@/components/AddonIcon'
import { athensToday } from '@/lib/time'
import { computeRedeemable, isCreditEligible, WELCOME_DISCOUNT } from '@/lib/referral'
import { phoneOk } from '@/lib/phone'
import { ensureDeviceId } from '@/lib/device'
import { searchCarModels, sizeOfModel, type CarModel } from '@/lib/car-models'
import { choiceFromModel, addToGarage, useCarChoice } from '@/lib/car-choice'
import { useCouponCredit, couponExpiryLabel } from '@/lib/use-coupon-credit'
import { couponAllowedAt, NO_COUPON_NOTICE } from '@/lib/coupon-locations'
import { cardBonusFor } from '@/lib/card-bonus'
import { isDepositService, isBioService, depositFor } from '@/lib/deposit'
import { giftLabel } from '@/lib/service-gift'
import { flattenRange } from '@/lib/range-price'
import { couponChannelOk, inNativeApp } from '@/lib/app-coupon'
import { AppCouponHint } from '@/components/AppCouponHint'
const noopSub = () => () => {}

const stripePromise = loadStripe(process.env.NEXT_PUBLIC_STRIPE_PUBLISHABLE_KEY!)

// Ποσά όπως γράφονται στα ελληνικά: «12,00 €» (κόμμα, € δεξιά).
const eur2 = (n: number) => `${(Number(n) || 0).toFixed(2).replace('.', ',')} €`
const eurN = (n: number) => {
  const v = Number(n) || 0
  return `${Number.isInteger(v) ? v : v.toFixed(2).replace('.', ',')} €`
}

const MONTHS_SHORT: Record<Locale, string[]> = {
  el: ['Ιαν', 'Φεβ', 'Μαρ', 'Απρ', 'Μαϊ', 'Ιουν', 'Ιουλ', 'Αυγ', 'Σεπ', 'Οκτ', 'Νοε', 'Δεκ'],
  en: ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
}
const WEEKDAYS: Record<Locale, string[]> = {
  el: ['Κυριακή', 'Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο'],
  en: ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'],
}

const T = {
  el: {
    paymentSystemNotReady: 'Το σύστημα πληρωμών δεν είναι έτοιμο. Δοκίμασε ξανά.',
    verifyError: 'Σφάλμα επαλήθευσης.', paymentFailed: 'Η πληρωμή απέτυχε.',
    unknownError: 'Άγνωστο σφάλμα. Δοκίμασε ξανά.',
    payment: 'Πληρωμή', paymentNotLoaded: 'Το σύστημα πληρωμών δεν φόρτωσε',
    paymentNotLoadedHint: 'Έλεγξε τη σύνδεσή σου και απενεργοποίησε τυχόν ad-blocker, VPN ή «Private DNS». Αν συνεχίζει, δοκίμασε σε κανονικό Chrome.',
    tryAgain: 'Δοκίμασε ξανά', processing: 'Επεξεργασία...', pay: 'Πληρωμή',
    securePayment: 'Ασφαλής πληρωμή μέσω Stripe', securePaymentViva: 'Ασφαλής πληρωμή μέσω viva.com',
    couldNotStartPayment: 'Δεν ήταν δυνατή η έναρξη πληρωμής. Δοκίμασε ξανά.',
    couldNotBook: 'Δεν ήταν δυνατή η κράτηση. Δοκίμασε ξανά.',
    somethingWrong: 'Κάτι πήγε στραβά. Δοκίμασε ξανά.',
    loading: 'Φόρτωση...', serviceNotFound: 'Δεν βρέθηκε υπηρεσία.',
    confirm: 'Επιβεβαίωση',
    noMoto: 'Δεν έχεις μοτοσικλέτα καταχωρημένη', noCar: 'Δεν έχεις ΙΧ καταχωρημένο',
    addPlateBelow: 'Πρόσθεσε την πινακίδα παρακάτω για να συνεχίσεις την κράτηση.',
    plate: 'Πινακίδα', vehicleLabel: 'Όχημα', motoLabel: 'Μοτοσικλέτα', newVehicle: '+ Νέο όχημα',
    serviceForA: 'Η υπηρεσία είναι για', vehicleWillBeSavedAs: '. Το όχημα που θα προσθέσεις θα καταχωρηθεί ως',
    plateExampleMoto: 'π.χ. ΑΒ-1234', plateExampleCar: 'π.χ. ΑΒΓ-1234',
    backToMyVehicles: '← Επιστροφή στα οχήματά μου',
    modelRequired: 'Γράψε τη μάρκα και το μοντέλο του αυτοκινήτου σου.', modelShort: 'Συμπλήρωσε μάρκα & μοντέλο', carModel: 'Μάρκα & μοντέλο', carModelPh: 'π.χ. Toyota Yaris, Nissan Qashqai', taxi: 'Ταξί',
    isSuvNote: 'είναι SUV/MPV — εφαρμόζεται τιμή SUV.', isCarNote: 'είναι κανονικό αυτοκίνητο — εφαρμόζεται τιμή ΙΧ.',
    phone: 'Τηλέφωνο', addons: 'Πρόσθετες υπηρεσίες', addonProducts: 'Προϊόντα & εξαρτήματα', addonsShort: 'Πρόσθετα', total: 'Σύνολο', serviceFee: 'Τέλος υπηρεσίας', coupon: 'Κουπόνι',
    clubReward: '💧 4 σταγόνες · δώρο',
    clubNote: 'Μάζεψες 4 σταγόνες σε αυτό το πλυντήριο. Το κουπόνι σου μένει για την επόμενη.',
    clubProgress: (drops: number, need: number, amt: number) => `${drops}/${need} σταγόνες εδώ · μάζεψε ${need} για −${amt} € (μετράει μετά το πλύσιμο)`,
    couponCard: 'Κουπόνι Washio', totalWithCoupon: 'Πληρώνεις', couponNote: (_full: string) => `Ισχύει είτε πληρώσεις στο πλυντήριο είτε με κάρτα.`, couponCardOnly: (a: string) => `Με κάρτα παίρνεις −${a} (κουπόνι Washio). Στα μετρητά δεν ισχύει.`, useCard: 'Πλήρωσε με κάρτα', noCouponCash: 'Χωρίς το −3€', withCoupon: 'με κάρτα', cardBadge: (a: string) => `−${a} με κάρτα`,
    bookPayThere: 'Κλείσε τώρα · πλήρωσε εκεί', orPayCard: 'ή πλήρωσε τώρα με κάρτα', payThereHint: 'Πληρώνεις στο πλυντήριο κατά την επίσκεψη.',
    payMethod: 'Τρόπος πληρωμής', payAtVenue: 'Στο πλυντήριο', payAtVenueSub: 'Μετρητά ή κάρτα', payByCard: 'Κάρτα', payByCardSub: 'Τώρα, online',
    continueCard: 'Συνέχεια με κάρτα', saveCard: 'Αποθήκευση κάρτας για επόμενες πληρωμές', switchToVenue: '💵 Προτιμώ να πληρώσω στο πλυντήριο',
    freeCancel: 'Δωρεάν ακύρωση έως 2 ώρες πριν το ραντεβού.', freeCancelVenue: 'Δωρεάν ακύρωση οποιαδήποτε στιγμή πριν το ραντεβού.',
    or: 'ή', confirming: 'Επιβεβαίωση...', payCash: 'Κλείσε τώρα, πλήρωσε εκεί',
    cashHint: 'Κλείνεις τώρα, πληρώνεις στο κατάστημα κατά την επίσκεψη.',
    fillPlatePhone: 'Συμπλήρωσε το τηλέφωνό σου', fillName: 'Συμπλήρωσε το όνομά σου', fixPhone: 'Διόρθωσε το κινητό (69x xxx xxxx)', fillEmail: 'Συμπλήρωσε σωστό email', pickService: 'Διάλεξε υπηρεσία', optional: 'προαιρετικό',
    estimateRange: 'Τιμή', estimateNote: 'Η τελική τιμή ορίζεται μετά την εκτίμηση στο κατάστημα.',
    bookCash: 'Κράτηση — πληρωμή με μετρητά', cashOnlyHint: 'Πληρώνεις μετρητά στο κατάστημα μετά την εκτίμηση.',
    name: 'Όνομα', namePh: 'Το όνομά σου', emailPh: 'Το email σου',
    guestNote: 'Με το email σου φτιάχνεται αυτόματα ο λογαριασμός σου, χωρίς κωδικό. Εκεί έρχεται και η επιβεβαίωση.',
    fillContact: 'Συμπλήρωσε όνομα, κινητό και email',
    checkingEmail: 'Έλεγχος email…', enterCodeFirst: 'Γράψε πρώτα τον κωδικό που έλαβες στο email',
    phoneCouponUsed: 'Αυτό το κινητό έχει ήδη πάρει την έκπτωση −3 € του πρώτου πλυσίματος.',
    plateCouponUsed: 'Αυτή η πινακίδα έχει ήδη πάρει την έκπτωση −3 € του πρώτου πλυσίματος.',
    deviceCouponUsed: 'Η έκπτωση −3 € του πρώτου πλυσίματος έχει ήδη χρησιμοποιηθεί από αυτή τη συσκευή.',
    phoneInvalid: 'Γράψε σωστό κινητό (69x xxx xxxx).',
    codeTitle: 'Σου στείλαμε κωδικό στο email σου',
    codeSub: (e: string) => `Έχεις ήδη λογαριασμό με το ${e}. Γράψε τον 6ψήφιο κωδικό από το email (δες και στα Ανεπιθύμητα) και η κράτηση συνεχίζει.`,
    codeResend: 'Δεν ήρθε; Ξαναστείλε', codeResent: 'Στάλθηκε ξανά ✓', codeResendIn: (n: number) => `Ξαναστείλε σε ${n}''`, codeChangeEmail: 'Άλλο email',
    codePh: 'Κωδικός από το email', codeVerify: 'Επιβεβαίωση', wrongCode: 'Λάθος κωδικός. Δοκίμασε ξανά.',
  },
  en: {
    paymentSystemNotReady: 'The payment system is not ready. Please try again.',
    verifyError: 'Verification error.', paymentFailed: 'Payment failed.',
    unknownError: 'Unknown error. Please try again.',
    payment: 'Payment', paymentNotLoaded: 'The payment system did not load',
    paymentNotLoadedHint: 'Check your connection and disable any ad-blocker, VPN or "Private DNS". If it persists, try in regular Chrome.',
    tryAgain: 'Try again', processing: 'Processing...', pay: 'Pay',
    securePayment: 'Secure payment via Stripe', securePaymentViva: 'Secure payment via viva.com',
    couldNotStartPayment: 'Could not start the payment. Please try again.',
    couldNotBook: 'Could not complete the booking. Please try again.',
    somethingWrong: 'Something went wrong. Please try again.',
    loading: 'Loading...', serviceNotFound: 'Service not found.',
    confirm: 'Confirmation',
    noMoto: 'You have no motorcycle registered', noCar: 'You have no car registered',
    addPlateBelow: 'Add the plate below to continue with your booking.',
    plate: 'Plate', vehicleLabel: 'Vehicle', motoLabel: 'Motorcycle', newVehicle: '+ New vehicle',
    serviceForA: 'This service is for', vehicleWillBeSavedAs: '. The vehicle you add will be saved as',
    plateExampleMoto: 'e.g. AB-1234', plateExampleCar: 'e.g. ABC-1234',
    backToMyVehicles: '← Back to my vehicles',
    modelRequired: 'Enter your car make and model.', modelShort: 'Add your car make & model', carModel: 'Make & model', carModelPh: 'e.g. Toyota Yaris, Nissan Qashqai', taxi: 'Taxi',
    isSuvNote: 'is an SUV/MPV — SUV price applies.', isCarNote: 'is a regular car — standard price applies.',
    phone: 'Phone', addons: 'Add-on services', addonProducts: 'Products & accessories', addonsShort: 'Add-ons', total: 'Total', serviceFee: 'Service fee', coupon: 'Coupon',
    clubReward: '💧 4 drops · gift',
    clubNote: 'You collected 4 drops at this car wash. Your coupon stays for next time.',
    clubProgress: (drops: number, need: number, amt: number) => `${drops}/${need} drops here · collect ${need} for −${amt} € (counted after the wash)`,
    couponCard: 'Washio coupon', totalWithCoupon: 'You pay', couponNote: (_full: string) => `Applies whether you pay at the car wash or by card.`, couponCardOnly: (a: string) => `Pay by card and get −${a} (Washio coupon). Not valid for cash.`, useCard: 'Pay by card', noCouponCash: 'No −€3', withCoupon: 'by card', cardBadge: (a: string) => `−${a} by card`,
    bookPayThere: 'Book now · pay there', orPayCard: 'or pay now by card', payThereHint: 'You pay at the car wash during your visit.',
    payMethod: 'Payment method', payAtVenue: 'At the car wash', payAtVenueSub: 'Cash or card', payByCard: 'Card', payByCardSub: 'Now, online',
    continueCard: 'Continue with card', saveCard: 'Save card for future payments', switchToVenue: '💵 I prefer to pay at the car wash',
    freeCancel: 'Free cancellation up to 2 hours before your appointment.', freeCancelVenue: 'Free cancellation any time before your appointment.',
    or: 'or', confirming: 'Confirming...', payCash: 'Book now, pay there',
    cashHint: 'Book now, pay at the store during your visit.',
    fillPlatePhone: 'Fill in your phone', fillName: 'Fill in your name', fixPhone: 'Fix your mobile number', fillEmail: 'Enter a valid email', pickService: 'Choose a service', optional: 'optional',
    estimateRange: 'Price', estimateNote: 'The final price is set after the on-site estimate.',
    bookCash: 'Book — pay with cash', cashOnlyHint: 'You pay cash at the store after the estimate.',
    name: 'Name', namePh: 'Your name', emailPh: 'Your email',
    guestNote: 'Your account is created automatically with your email, no code needed. Your confirmation goes there too.',
    fillContact: 'Fill in name, phone and email',
    checkingEmail: 'Checking email…', enterCodeFirst: 'First enter the code you received by email',
    phoneCouponUsed: 'This phone number has already used the −€3 first-wash discount.',
    plateCouponUsed: 'This plate has already used the −€3 first-wash discount.',
    deviceCouponUsed: 'The −€3 first-wash discount has already been used on this device.',
    phoneInvalid: 'Enter a valid mobile number (69x xxx xxxx, or +country code).',
    codeTitle: 'We sent a code to your email',
    codeSub: (e: string) => `You already have an account with ${e}. Enter the 6-digit code from the email (check Spam too) and your booking continues.`,
    codeResend: "Didn't get it? Resend", codeResent: 'Sent again ✓', codeResendIn: (n: number) => `Resend in ${n}s`, codeChangeEmail: 'Different email',
    codePh: 'Code from your email', codeVerify: 'Verify', wrongCode: 'Wrong code. Please try again.',
  },
}

// Προσφορά φαρμακείου (AS Wash&Detailing) έως 31/12/2026.
const KIT_OFFER_LOC = '019bcedf-9092-484a-971a-8b8a68232cd9'
const KIT_OFFER_UNTIL = '2026-12-31'

type Addon = {
  kitOffer?: boolean
  id: string
  name: string
  price: number
  orig?: number      // αρχική τιμή όταν έχει προσφορά (π.χ. υαλοκαθαριστήρες −15%)
  promoTag?: string  // «−15%» / «μόνο €X»
  promoUntil?: string
  note?: string      // σύντομη σημείωση του πλυντηρίου (έως 40 χαρακτήρες)
}

type Vehicle = {
  id: string
  plate: string
  type: string
  car_model?: string | null
  is_taxi?: boolean | null
}

type Service = {
  id: string
  name: string
  price: number
  price_moto?: number
  duration_minutes: number
  display_duration_minutes?: number | null
  // Υπηρεσία εύρους (βιολογικός): min–max ανά όχημα, μετρητά.
  is_range?: boolean
  price_min?: number | null
  price_max?: number | null
  price_min_suv?: number | null
  price_max_suv?: number | null
}

type Location = {
  id: string
  name: string
  address?: string
  city?: string
  photos?: string[] | null
}

// Φωτογραφία πλυντηρίου (πρώτη του προφίλ). Χωρίς φωτογραφία → μικρός χάρτης όπως πριν.
function LocationThumb({ photo, name }: { photo?: string | null; name?: string }) {
  if (photo) {
    return (
      <div className="w-[52px] h-[52px] rounded-[10px] overflow-hidden shrink-0 border border-gray-100 bg-gray-100">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={photo} alt={name || ''} width={52} height={52} decoding="async" className="w-full h-full object-cover" />
      </div>
    )
  }
  return <MapThumb />
}

function MapThumb() {
  return (
    <div
      className="w-[52px] h-[52px] rounded-[10px] overflow-hidden relative shrink-0 border border-gray-100"
      style={{ background: '#EEF0F2' }}
    >
      <svg width="52" height="52" viewBox="0 0 52 52">
        <rect width="52" height="52" fill="#EEF0F2"/>
        <path d="M0 18 L52 22 M0 38 L52 36 M22 0 L24 52" stroke="#fff" strokeWidth="4"/>
        <rect x="6" y="6" width="14" height="10" fill="#F4F5F6" stroke="#E4E6E8"/>
        <rect x="28" y="6" width="18" height="10" fill="#F4F5F6" stroke="#E4E6E8"/>
        <rect x="6" y="28" width="14" height="6" fill="#F4F5F6" stroke="#E4E6E8"/>
        <rect x="6" y="40" width="40" height="10" fill="#DEE6EC"/>
        <circle cx="26" cy="28" r="4" fill="#10182A"/>
      </svg>
    </div>
  )
}

function CheckoutForm({ total, baseTotal, appliedCredit, email, phone, service, formattedDate, slotTime, clientSecret, plate, bookingRef, serviceFee, dateIso, durMin, locId, cc, veh, packBuy, onPayStart, deposit = 0, rangeText = '' }: {
  dateIso: string; durMin: number; locId: string; cc?: string
  deposit?: number // προκαταβολή βιολογικού (lib/deposit): total = deposit, baseTotal = πλήρης τιμή
  rangeText?: string
  serviceFee: number
  total: number
  baseTotal: number
  appliedCredit: number
  email: string
  phone: string
  service: { name: string; price: number }
  formattedDate: string
  slotTime: string
  clientSecret: string
  veh?: string
  packBuy?: boolean // πληρώνει πακέτο που κλείνει ΚΑΙ αυτή την ώρα (lib/packs → bookWithPack)
  onPayStart?: () => void // σύγχρονο (χωρίς await — το Apple Pay θέλει το sheet μέσα στο πάτημα)
  plate: string
  bookingRef: string
}) {
  const t = useT(T)
  const { locale: cLocale } = useLocale()
  const stripe = useStripe()
  const elements = useElements()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [stripeFailed, setStripeFailed] = useState(false)
  // «Αποθήκευση κάρτας» — μόνο με συγκατάθεση. Κρύβεται όταν διαλέγει ήδη αποθηκευμένη κάρτα.
  const [saveCard, setSaveCard] = useState(false)
  const [usingSaved, setUsingSaved] = useState(false)
  // Αν σε προηγούμενη (αποτυχημένη) προσπάθεια βάλαμε setup_future_usage στο ίδιο intent.
  const piSaveSetRef = useRef(false)
  // Τι setup_future_usage έχει ΤΩΡΑ το Element. Το elements.update() ξαναφορτώνει το Element·
  // αν γίνει τη στιγμή του «Πληρωμή» (ακριβώς πριν το submit) το Apple Pay sheet ανοίγει πάνω σε
  // Element που φορτώνει → η 1η προσπάθεια αποτυγχάνει χωρίς να φτάσει ποτέ στο Stripe, η 2η περνάει.
  // Γι' αυτό: update ΜΟΝΟ όταν αλλάζει πραγματικά η τιμή, και ποτέ μέσα στο πάτημα για Apple/Google Pay.
  const sfuRef = useRef<'off_session' | null>(null)
  const setSfu = (v: 'off_session' | null): Promise<void> => {
    if (!elements || sfuRef.current === v) return Promise.resolve()
    sfuRef.current = v
    return new Promise<void>(resolve => {
      let done = false
      const fin = () => { if (done) return; done = true; try { (elements as any).off?.('update-end', fin) } catch { /* noop */ } resolve() }
      try { (elements as any).on?.('update-end', fin) } catch { /* noop */ }
      setTimeout(fin, 4000)
      try { elements.update({ setupFutureUsage: v }) } catch { fin() }
    })
  }
  const toggleSave = (v: boolean) => {
    setSaveCard(v)
    selectionHaptic()
  }
  // Το Element ακολουθεί το checkbox/τρόπο πληρωμής ΠΡΙΝ το πάτημα (όχι μέσα σε αυτό).
  useEffect(() => { void setSfu(saveCard && !usingSaved ? 'off_session' : null) }, [saveCard, usingSaved, elements]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    if (stripe) { setStripeFailed(false); return }
    const t = setTimeout(() => setStripeFailed(true), 8000)
    return () => clearTimeout(t)
  }, [stripe])

  const handleSubmit = async () => {
    try { onPayStart?.() } catch { /* tracking only */ }
    if (!stripe || !elements || !clientSecret) {
      setError(t.paymentSystemNotReady)
      errorHaptic()
      return
    }
    mediumTap()
    setLoading(true)
    setError('')
    try {
      // Συγκατάθεση αποθήκευσης → ενημέρωση PaymentIntent + Element ΠΡΙΝ το submit/confirm
      // (setup_future_usage πρέπει να ταιριάζει ανάμεσα σε Element και PaymentIntent).
      const wantSave = saveCard && !usingSaved
      let saveOk = false
      if (wantSave || piSaveSetRef.current) {
        const sr = await fetch('/api/payments/save-card', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ paymentIntentId: clientSecret.split('_secret')[0], save: wantSave }),
        }).catch(() => null)
        const ok = !!sr && sr.ok
        // Ο server λέει αν ΟΝΤΩΣ μπήκε setup_future_usage (π.χ. χωρίς Stripe customer → όχι).
        const applied = ok ? Boolean((await sr!.json().catch(() => ({}))).save) : piSaveSetRef.current
        saveOk = applied
        piSaveSetRef.current = applied
      }
      // Αν δεν αποθηκεύεται (ή απέτυχε το save) → πληρώνει κανονικά, χωρίς αποθήκευση.
      // Συνήθως ΔΕΝ αλλάζει τίποτα εδώ (το Element είναι ήδη συγχρονισμένο) → καμία αναμονή.
      // ΧΩΡΙΣ await όταν δεν αλλάζει κάτι: το Apple Pay θέλει το sheet να ανοίξει μέσα στο ίδιο το πάτημα.
      const wantSfu = saveOk ? 'off_session' as const : null
      if (sfuRef.current !== wantSfu) await setSfu(wantSfu)

      // DEFERRED flow (το Element δημιουργείται με mode/amount, ΧΩΡΙΣ clientSecret):
      // ΠΡΩΤΑ elements.submit() (μαζεύει/validάρει την κάρτα), ΜΕΤΑ confirmPayment
      // με το clientSecret του server. Χωρίς το submit → IntegrationError.
      const { error: submitError } = await elements.submit()
      if (submitError) {
        setError(submitError.message || t.paymentFailed)
        errorHaptic()
        return
      }
      const { error: confirmError } = await stripe.confirmPayment({
        elements,
        clientSecret,
        confirmParams: {
          // Πακέτο: ΧΩΡΙΣ ref στο URL — η επιβεβαίωση ρωτά /api/packs/confirm-book (η ώρα κλείνει μετά την πληρωμή).
          return_url: `${window.location.origin}/booking/confirmed?${packBuy ? 'method=packbuy' : `ref=${encodeURIComponent(bookingRef)}`}&email=${encodeURIComponent(email)}&date=${encodeURIComponent(formattedDate)}&time=${encodeURIComponent(slotTime)}&service=${encodeURIComponent(service.name)}&plate=${encodeURIComponent(plate)}&total=${encodeURIComponent((deposit > 0 ? baseTotal : total).toString())}${deposit > 0 ? `&method=deposit&dep=${deposit}` : ''}&d=${encodeURIComponent(dateIso)}&dur=${durMin}&lid=${encodeURIComponent(locId)}${veh === 'SUV' ? '&v=suv' : ''}${cc ? `&cc=${encodeURIComponent(cc)}` : ''}`,
          // Κρύβουμε τα billing πεδία στο Element (fields: 'never') → ΠΡΕΠΕΙ να τα
          // περάσουμε εδώ, αλλιώς το Stripe πετάει σφάλμα. Δεν εμφανίζεται τίποτα
          // επιπλέον στη φόρμα.
          payment_method_data: {
            billing_details: {
              name: email || 'Washio',
              email: email || undefined,
              phone: phone || undefined,
              // Χώρα κρυφή στη φόρμα (fields.address.country='never') → την περνάμε εδώ.
              // Για GR δεν ζητείται ΤΚ → η φόρμα μένει: αριθμός · λήξη · CVC.
              address: { country: 'GR' },
            },
          },
        },
      })
      if (confirmError) {
        setError(confirmError.message || t.paymentFailed)
        errorHaptic()
      }
    } catch (e) {
      // Δείξε το πραγματικό μήνυμα (βοηθά στο debug WebView) αντί για γενικό.
      const msg = e instanceof Error ? e.message : ''
      setError(msg ? `${t.unknownError} (${msg})` : t.unknownError)
      errorHaptic()
    } finally {
      setLoading(false)
    }
  }

  return (
    <div className="px-5">
      <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">
        {t.payment}
      </p>
      <div className="bg-white border border-washio-border rounded-[18px] p-3.5 mb-4" style={{ boxShadow: '0 6px 20px rgba(16,24,42,0.06)' }}>
        <PaymentElement
          // Το checkbox αφορά μόνο νέα κάρτα — όχι αποθηκευμένη ή Apple/Google Pay.
          onChange={(e) => setUsingSaved(!!e.value?.payment_method || (e.value?.type ? e.value.type !== 'card' : false))}
          options={{
          layout: 'tabs',
          // Κάρτα: αριθμός · λήξη · CVC (χωρίς χώρα/ΤΚ, χωρίς κείμενο εντολής) + Apple Pay /
          // Google Pay όπου υποστηρίζονται. Αποθηκευμένες κάρτες εμφανίζονται από πάνω (customerSession).
          // link: 'never' → ΚΑΘΟΛΟΥ Link (ούτε το «Ασφαλής ολοκλήρωση με Link» ούτε το
          // «Προαιρετικό: αποθήκευση πληροφοριών» με email/κινητό/όνομα).
          wallets: { applePay: 'auto', googlePay: 'auto', link: 'never' },
          terms: { card: 'never', applePay: 'never', googlePay: 'never' },
          fields: {
            billingDetails: {
              name: 'never',
              email: 'never',
              phone: 'never',
              address: { country: 'never', postalCode: 'auto' },
            },
          },
        }} />
        {!usingSaved && (
          <label className="flex items-center gap-2.5 mt-3 px-0.5 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={saveCard}
              onChange={(e) => toggleSave(e.target.checked)}
              className="w-[18px] h-[18px] rounded-[5px] accent-[#078EAD] shrink-0"
            />
            <span className="text-[13px] text-gray-600">{t.saveCard}</span>
          </label>
        )}
      </div>

      {stripeFailed && !stripe && (
        <div className="bg-amber-50 border border-amber-100 rounded-xl px-4 py-3 mb-3">
          <p className="text-[13px] font-semibold text-amber-900">{t.paymentNotLoaded}</p>
          <p className="text-[12px] text-amber-800 mt-1 leading-snug">
            {t.paymentNotLoadedHint}
          </p>
          <button
            onClick={() => window.location.reload()}
            className="mt-2 text-[12px] font-semibold text-amber-900 underline"
          >
            {t.tryAgain}
          </button>
        </div>
      )}

      {error && (
        <div className="bg-red-50 border border-red-100 rounded-xl px-4 py-3 mb-3">
          <p className="text-xs text-red-600">{error}</p>
        </div>
      )}

      {/* Ανάλυση χρέωσης κάρτας — διαφανές τέλος υπηρεσίας */}
      <div className="rounded-[14px] bg-washio-cyan-light/60 border border-washio-border px-3.5 py-2.5 mb-3">
        <div className="flex justify-between items-center text-[12px] text-gray-500">
          <span>{translateCatalogName(service.name, cLocale)}</span>
          <span>{rangeText ? `€${rangeText}` : eur2(baseTotal)}</span>
        </div>
        {deposit > 0 && (
          <div className="flex justify-between items-center text-[12px] text-gray-500 mt-1">
            <span>{cLocale === 'en' ? 'Pay at the car wash' : 'Υπόλοιπο στο πλυντήριο'}</span>
            <span>{rangeText ? (cLocale === 'en' ? 'final price − deposit' : 'τελική τιμή − προκαταβολή') : eur2(Math.max(0, baseTotal - deposit))}</span>
          </div>
        )}
        {appliedCredit > 0 && (
          <div className="flex justify-between items-center text-[12px] font-medium text-green-600 mt-1">
            <span>{t.coupon}</span>
            <span>−{eur2(appliedCredit)}</span>
          </div>
        )}
        {serviceFee > 0 && (
          <div className="flex justify-between items-center text-[12px] text-gray-500 mt-1">
            <span>{t.serviceFee}</span>
            <span>{eur2(serviceFee)}</span>
          </div>
        )}
        <div className="flex justify-between items-center text-[13px] font-bold text-washio-navy mt-1.5 pt-1.5 border-t border-washio-border">
          <span>{deposit > 0 ? (cLocale === 'en' ? 'Deposit now' : 'Προκαταβολή τώρα') : t.total}</span>
          <span>{eur2(total)}</span>
        </div>
        {deposit > 0 && (
          <p className="text-[11px] text-gray-500 mt-1.5">{cLocale === 'en' ? 'Free cancellation up to 24 hours before — the deposit is refunded automatically.' : 'Δωρεάν ακύρωση έως 24 ώρες πριν — η προκαταβολή επιστρέφεται αυτόματα.'}</p>
        )}
      </div>

      <button
        onClick={handleSubmit}
        disabled={loading || !stripe}
        className="w-full h-14 rounded-2xl text-white text-[15px] font-semibold tracking-tight flex items-center justify-center gap-2 disabled:opacity-40 active:scale-[0.99] transition-transform" style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)', boxShadow: '0 10px 24px rgba(25,168,199,0.35)' }}
      >
        {loading ? (
          t.processing
        ) : (
          <>
            <span>{deposit > 0 ? (cLocale === 'en' ? '🔒 Lock your time' : '🔒 Κλείδωσε την ώρα') : t.pay}</span>
            <span className="w-px h-4 bg-white/25" />
            <span>{eur2(total)}</span>
          </>
        )}
      </button>

      <div className="flex items-center justify-center gap-1.5 mt-3">
        <Lock size={12} className="text-gray-400" strokeWidth={1.6} />
        <p className="text-[11px] font-medium text-gray-400 tracking-tight">
          {t.securePayment}
        </p>
      </div>
    </div>
  )
}

function BookingPageContent() {
  const router = useRouter()
  const t = useT(T)
  const { locale } = useLocale()
  const params = useSearchParams()
  const [sessionLoading, setSessionLoading] = useState(true)
  const [service, setService] = useState<Service | null>(null)
  const [location, setLocation] = useState<Location | null>(null)
  const [addons, setAddons] = useState<Addon[]>([])
  const [email, setEmail] = useState('')
  const [plate, setPlate] = useState('')
  const [phone, setPhone] = useState('')
  const [selectedAddons, setSelectedAddons] = useState<string[]>([])
  // Υπενθύμιση φαρμακείου (νόμος: νέο φαρμακείο υποχρεωτικό από 1/1/2027) στο τελευταίο βήμα — μία φορά.
  const [kitModal, setKitModal] = useState<null | 'cash' | 'card'>(null)
  // Πρώτη κράτηση με μετρητά: κωδικός SMS στο κινητό (lib/phone-verify) → μετά ξαναστέλνει την κράτηση.
  const [phoneCode, setPhoneCode] = useState<null | { masked: string }>(null)
  const [pcValue, setPcValue] = useState('')
  const [pcBusy, setPcBusy] = useState(false)
  const [pcErr, setPcErr] = useState('')
  const [pcCooldown, setPcCooldown] = useState(0)
  const kitAskedRef = useRef(false)
  const [kitResume, setKitResume] = useState<null | 'cash' | 'card'>(null)
  // Έχει ήδη ενεργό ραντεβού στο ίδιο πλυντήριο/υπηρεσία → «Μετέφερέ το εδώ» αντί για νέα κράτηση + ακύρωση.
  type ExistingBk = { id: string; booking_ref: string; slot_date: string; slot_start_time: string; stripe_payment_status: string | null; total_amount: number | null; coupon_amount: number | null; car_plate: string | null }
  const [existingBk, setExistingBk] = useState<ExistingBk | null>(null)
  const [moveBusy, setMoveBusy] = useState(false)
  const [moveDismissed, setMoveDismissed] = useState(false)
  const [showPayment, setShowPayment] = useState(false)
  const [clientSecret, setClientSecret] = useState('')
  const [customerSessionClientSecret, setCustomerSessionClientSecret] = useState<string | undefined>(undefined)
  const [appliedCredit, setAppliedCredit] = useState(0)
  // Υπόλοιπο κουπονιών του χρήστη — για να φαίνεται το −3€ ΗΔΗ στη σύνοψη (πριν την κάρτα).
  const [walletCredit, setWalletCredit] = useState(0)
  // Washio Club — σφραγίδες σε αυτό το πλυντήριο (μόνο για συνδεδεμένους).
  const [loyalty, setLoyalty] = useState<{ drops: number; need: number; rewardNext: boolean; amount: number } | null>(null)
  // Τρόπος πληρωμής: 'venue' (Κλείσε τώρα, πλήρωσε εκεί — default) ή 'card'.
  // Προεπιλογή πληρωμής + τέλος κάρτας: από το admin (app_settings → /api/checkout-config).
  const [payMethod, setPayMethodRaw] = useState<'venue' | 'card' | 'deposit'>('card')
  const [serviceFee, setServiceFee] = useState(0)
  const [payDefault, setPayDefault] = useState<'venue' | 'card'>('card')
  // Πάροχος κάρτας (admin → Checkout → Πάροχος): 'stripe' (φόρμα μέσα στη σελίδα) ή 'viva' (Smart Checkout).
  const [cardProvider, setCardProvider] = useState<'stripe' | 'viva'>('stripe')
  const [vivaLoading, setVivaLoading] = useState(false)
  // ── Πακέτα (πλυντήρια με ραντεβού, lib/pack-booking) ──
  // owned: πακέτα του χρήστη για αυτή την υπηρεσία (reason = γιατί ΔΕΝ ταιριάζει) · offers: για την πρόταση.
  type OwnedPackT = { id: string; name: string; available: number; reason: string | null; days?: string; expiresAt: string; serviceId?: string; upgrade?: boolean; due?: number }
  type OfferPackT = { id: string; name: string; washes: number; price: number; perWash: number; single: number; save: number; serviceId?: string; serviceName?: string; upgrade?: boolean; fromName?: string; fromPrice?: number; validDays: number; days: string; fitsDate: boolean }
  const [packInfo, setPackInfo] = useState<{ owned: OwnedPackT[]; offers: OfferPackT[] } | null>(null)
  const [usePackId, setUsePackId] = useState<string | null>(null)
  // «Πάρε το πακέτο» ΜΕΣΑ στο checkout: πληρώνει το πακέτο και αυτή η ώρα κλείνει ως 1ο πλύσιμο.
  const [buyPackId, setBuyPackIdRaw] = useState<string | null>(null)
  const [packBusy, setPackBusy] = useState(false)
  const payTouchedRef = useRef(false)
  const setPayMethod = (m: 'venue' | 'card' | 'deposit') => { payTouchedRef.current = true; setPayMethodRaw(m) }
  // Δεν ήρθε σε προηγούμενο ραντεβού → μόνο κάρτα (api/bookings/pay-rules · ελέγχεται και στον server).
  const [cardOnly, setCardOnly] = useState(false)
  useEffect(() => {
    let alive = true
    fetch('/api/bookings/pay-rules', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (alive && j?.cardOnly) { setCardOnly(true); payTouchedRef.current = true; setPayMethodRaw('card') }
    }).catch(() => {})
    return () => { alive = false }
  }, [])
  useEffect(() => {
    let alive = true
    fetch('/api/checkout-config', { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (!alive) return
      setServiceFee(Number(j?.fee) || 0)
      const d = j?.defaultPay === 'venue' ? 'venue' : 'card'
      setPayDefault(d)
      setCardProvider(j?.provider === 'viva' ? 'viva' : 'stripe')
      if (!payTouchedRef.current) setPayMethodRaw(d)
    }).catch(() => {})
    return () => { alive = false }
  }, [])
  const [bookingRef, setBookingRef] = useState('')
  const [checkinCc, setCheckinCc] = useState('') // QR check-in → στο return_url (εμφανίζεται αμέσως)
  const [cashLoading, setCashLoading] = useState(false)
  // Guest checkout: χωρίς σελίδα εγγραφής. Ο λογαριασμός φτιάχνεται τη στιγμή της κράτησης
  // (/api/auth/guest) και ο χρήστης συνδέεται αυτόματα. Email που υπάρχει → κωδικός εδώ μέσα.
  const [isGuest, setIsGuest] = useState(false)
  const guestRef = useRef(false)
  const [name, setName] = useState('')
  // Συνδεδεμένος χωρίς όνομα (π.χ. Apple / email κωδικός) → ζητάμε όνομα μία φορά.
  const [needName, setNeedName] = useState(false)
  const [otpStep, setOtpStep] = useState(false)
  const [otpCode, setOtpCode] = useState('')
  const [otpBusy, setOtpBusy] = useState(false)
  const [otpError, setOtpError] = useState('')
  const [otpCooldown, setOtpCooldown] = useState(0)   // δευτερόλεπτα μέχρι να επιτραπεί «Ξαναστείλε»
  const [otpResent, setOtpResent] = useState(false)
  const otpBoxRef = useRef<HTMLDivElement | null>(null)
  const [emailChecking, setEmailChecking] = useState(false)
  // Το −3€ πρώτου πλυσίματος έχει ήδη δοθεί (ίδιο κινητό / συσκευή / πινακίδα) ή το κινητό δεν
  // είναι ελληνικό κινητό → εκτός σύνοψης ΑΜΕΣΩΣ (ίδιος κανόνας με τον server: lib/coupon-guard).
  const [couponBlock, setCouponBlock] = useState<null | 'phone' | 'device' | 'plate' | 'phone_invalid'>(null)
  const pendingRef = useRef<'cash' | 'card' | null>(null)
  const paymentAnchorRef = useRef<HTMLDivElement>(null)

  // Με το που εμφανίζεται το payment ΑΠΟ ΠΑΤΗΜΑ, κατεβάζουμε την οθόνη στο σημείο της κάρτας.
  // (Όταν η φόρμα ανοίγει μόνη της στην είσοδο, ΔΕΝ πηδάμε κάτω — ο πελάτης βλέπει πρώτα τη σύνοψη.)
  const wantScrollRef = useRef(false)
  useEffect(() => {
    if (showPayment && clientSecret && wantScrollRef.current) {
      wantScrollRef.current = false
      const id = setTimeout(() => {
        paymentAnchorRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
      }, 350)
      return () => clearTimeout(id)
    }
  }, [showPayment, clientSecret])
  const [vehicles, setVehicles] = useState<Vehicle[]>([])
  const [selectedVehicleId, setSelectedVehicleId] = useState<string>('')
  // Όχημα: το διάλεξε ήδη στη σελίδα του πλυντηρίου → φαίνεται στην κάρτα της κράτησης, όχι ως πεδίο.
  // Πεδίο μόνο αν λείπει ή αν πατήσει «Αλλαγή».
  const [editVehicle, setEditVehicle] = useState(false)
  const [carChoiceNow] = useCarChoice()
  // Καταγραφή «γιατί έφυγε»: χρόνος στη σελίδα, πόσο έκανε scroll, τελευταίο πράγμα που άγγιξε, πόσα αγγίγματα.
  const trk = useRef({ start: 0, maxScroll: 0, last: 'none', touches: 0, blocked: 0 })
  const mark = (what: string) => { trk.current.last = what; trk.current.touches++ }
  const [vehicleFormType, setVehicleFormType] = useState('ΙΧ')
  const [servicePrice, setServicePrice] = useState(0)
  const [listPrice, setListPrice] = useState(0) // τιμή πριν την προώθηση (0 = καμία προώθηση)
  const couponInfo = useCouponCredit() // λήξη κουπονιού (coupon_expires_at)
  const channelOk = useSyncExternalStore(noopSub, couponChannelOk, () => false)
  const fromApp = useSyncExternalStore(noopSub, inNativeApp, () => false)
  const [rangeFixed, setRangeFixed] = useState(false) // βιολογικός με προσφορά σταθερής τιμής

  const serviceId = params.get('service') || ''
  const locationId = params.get('location') || ''
  useEffect(() => {
    if (!locationId) return
    let alive = true
    fetch(`/api/loyalty?location=${encodeURIComponent(locationId)}`).then(r => r.json()).then(j => { if (alive && typeof j?.drops === 'number') setLoyalty(j) }).catch(() => {})
    return () => { alive = false }
  }, [locationId])
  const dateStr = params.get('date') || athensToday()
  const slotTime = decodeURIComponent(params.get('slot') || '09:00')
  const urlVehicleType = decodeURIComponent(params.get('vehicleType') || 'ΙΧ')
  const urlCarModel = (params.get('carModel') || '').slice(0, 60)
  // Κατηγορία τιμής: ξεκινά από την επιλογή του χάρτη, αλλά την ορίζει το μοντέλο (lib/car-models) όταν είναι γνωστό.
  const [vehicleType, setVehicleType] = useState(urlVehicleType)
  const [carModel, setCarModel] = useState(urlCarModel)
  const [isTaxi, setIsTaxi] = useState(false)
  const [modelOpen, setModelOpen] = useState(false)
  const [sizeNote, setSizeNote] = useState<{ model: string; size: string } | null>(null)
  const promoRef = useRef<Parameters<typeof applyPromo>[1] | null>(null)
  const packBoughtRef = useRef(params.get('packBought') === '1')
  useEffect(() => {
    const sid = params.get('service') || '', lid = params.get('location') || '', d = params.get('date') || ''
    if (!sid || !lid) return
    let alive = true
    const pi = packBoughtRef.current ? (params.get('payment_intent') || '') : ''
    const q = new URLSearchParams({ serviceId: sid, locationId: lid, slotDate: d, vehicleType, ...(pi ? { pi } : {}) })
    const load = (attempt: number) => fetch(`/api/packs/for-booking?${q}`, { cache: 'no-store' }).then(r => r.json()).then(j => {
      if (!alive) return
      const owned = (j?.owned || []) as OwnedPackT[]
      // Μόλις αγόρασε πακέτο και το webhook αργεί → ξαναρωτά λίγες φορές.
      if (pi && !owned.length && attempt < 4) { setTimeout(() => load(attempt + 1), 1500); return }
      setPackInfo({ owned, offers: (j?.offers || []) as OfferPackT[] })
      const fit = owned.find(o => !o.reason)
      setUsePackId(prev => prev && owned.some(o => o.id === prev && !o.reason) ? prev : (fit ? fit.id : null))
    }).catch(() => {})
    load(0)
    return () => { alive = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [vehicleType, sessionLoading])

  const date = new Date(dateStr)
  const formattedDate = `${date.getDate()} ${MONTHS_SHORT[locale][date.getMonth()]}`
  const fullFormattedDate = `${WEEKDAYS[locale][date.getDay()]}, ${date.getDate()} ${MONTHS_SHORT[locale][date.getMonth()]}`

  // ── PREFETCH PaymentIntent ──────────────────────────────────────────
  // Το intent στήνεται στο ΠΑΡΑΣΚΗΝΙΟ μόλις σταθεροποιηθούν οι επιλογές,
  // ώστε το «Πληρωμή» να ανοίγει το Stripe σχεδόν ακαριαία.
  const intentCacheRef = useRef<{
    key: string
    promise: Promise<{ clientSecret?: string; customerSessionClientSecret?: string; error?: string }>
  } | null>(null)

  type IntentResult = { clientSecret?: string; customerSessionClientSecret?: string; bookingRef?: string; checkin?: string; appliedCredit?: number; error?: string }

  const fetchIntent = (serviceArg: Service, plateArg: string, addonsArg: string[]): Promise<IntentResult> => {
    const dep = payMethod === 'deposit'
    const key = JSON.stringify([serviceArg.id, locationId, dateStr, slotTime, plateArg, vehicleType, carModel, isTaxi, [...addonsArg].sort(), dep])
    if (intentCacheRef.current?.key === key) return intentCacheRef.current.promise
    const promise: Promise<IntentResult> = fetch('/api/payments/create-intent', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        serviceId: serviceArg.id,
        locationId,
        slotId: null,
        slotDate: dateStr,
        slotStartTime: slotTime,
        carPlate: plateArg,
        serviceName: serviceArg.name,
        vehicleType,
        carModel,
        isTaxi,
        addonIds: addonsArg,
        fromApp,
        ...(dep ? { deposit: true } : {}),
      }),
    })
      .then(async res => {
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.clientSecret) {
          // Μην κρατάς αποτυχία στο cache — το επόμενο κάλεσμα ξαναδοκιμάζει.
          if (intentCacheRef.current?.key === key) intentCacheRef.current = null
          return { error: data.error || 'Αποτυχία εκκίνησης πληρωμής' }
        }
        return data as IntentResult
      })
      .catch(() => {
        if (intentCacheRef.current?.key === key) intentCacheRef.current = null
        return { error: 'Πρόβλημα σύνδεσης' }
      })
    intentCacheRef.current = { key, promise }
    return promise
  }

  // Αν αλλάξουν addons ΕΝΩ φαίνεται η πληρωμή, το intent έχει παλιό ποσό →
  // κλείσε την πληρωμή ώστε να ξαναπατήσει «Πληρωμή» με σωστό ποσό.
  // (Πριν: εμφανιζόμενο σύνολο ≠ πραγματική χρέωση.)
  useEffect(() => {
    if (!showPayment) return
    setShowPayment(false)
    setClientSecret('')
    intentCacheRef.current = null
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedAddons])

  // Prefetch ΜΟΝΟ όταν αλλάζει κάτι που επηρεάζει το ποσό (υπηρεσία, addons).
  // Η πινακίδα δεν αλλάζει το ποσό — πριν, κάθε παύση στην πληκτρολόγηση
  // δημιουργούσε ΝΕΟ PaymentIntent (ορφανά στο Stripe, γραμμές checkout_attempts).
  // Στο «Πληρωμή» ζητείται intent με την τελική πινακίδα (το πολύ 1 επιπλέον).
  useEffect(() => {
    // Επισκέπτης: δεν υπάρχει ακόμα λογαριασμός → το intent φτιάχνεται μετά τη σύνδεση.
    // ΜΟΝΟ όταν έχει επιλέξει «Κάρτα»: πριν, κάθε συνδεδεμένος που άνοιγε τη σελίδα (και όσοι
    // πλήρωναν στο πλυντήριο) άνοιγε PaymentIntent → ψεύτικες «προσπάθειες πληρωμής» στο Stripe,
    // φουσκωμένα checkout_attempts και emails «δεν ολοκλήρωσες» σε όσους απλώς κοίταζαν.
    if (!service || sessionLoading || showPayment || isGuest || (payMethod !== 'card' && payMethod !== 'deposit') || (cardProvider === 'viva' && payMethod !== 'deposit') || buyPackId) return
    const t = setTimeout(() => { fetchIntent(service, plate, selectedAddons) }, 800)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [service, selectedAddons, sessionLoading, showPayment, isGuest, payMethod, cardProvider, buyPackId])
  // ────────────────────────────────────────────────────────────────────

  useEffect(() => {
    const loadData = async () => {
      const supabase = createClient()
      const { data } = await supabase.auth.getSession()
      const user = data.session?.user

      // Χωρίς λογαριασμό: ΔΕΝ πάμε πια στη σελίδα εγγραφής — μένει εδώ ως επισκέπτης
      // (όνομα + κινητό + email) και ο λογαριασμός φτιάχνεται τη στιγμή της κράτησης.
      if (!user) {
        guestRef.current = true
        setIsGuest(true)
        setWalletCredit(WELCOME_DISCOUNT) // το −3€ καλωσορίσματος ήδη στη σύνοψη
        setSelectedVehicleId('new')
        setVehicleFormType(vehicleType)
      }

      track('checkout_started')
      // AddToCart = έφτασε στο checkout (5/12). Από 28/11 έως 5/12 μετρούσε το άνοιγμα πλυντηρίου στον
      // χάρτη → η local_booking βελτιστοποιούσε για πατήματα πινέζας, όχι για κρατήσεις. Μία φορά ανά πλυντήριο/συνεδρία.
      try {
        const k = 'ws_atc_co_' + locationId
        if (!sessionStorage.getItem(k)) { sessionStorage.setItem(k, '1'); trackEvent('AddToCart', { content_type: 'wash', content_ids: [locationId || serviceId] }) }
      } catch { trackEvent('AddToCart', { content_type: 'wash', content_ids: [locationId || serviceId] }) }
      // InitiateCheckout στο «Πληρωμή» (παρακάτω).
      funnel('booking_page', { locationId, meta: { guest: !user } })

      // ΟΛΑ τα queries ΠΑΡΑΛΛΗΛΑ (πριν: 5 διαδοχικά round-trips).
      const none = Promise.resolve({ data: null as any })
      const [
        { data: serviceDataRaw },
        { data: locationData },
        { data: addonsData },
        { data: profileData },
        { data: vehiclesData },
      ] = await Promise.all([
        serviceId
          ? supabase.from('services').select('id, name, price, price_moto, price_suv, duration_minutes, display_duration_minutes, is_range, price_min, price_max, price_min_suv, price_max_suv')
              .eq('id', serviceId).single()
          : none,
        locationId
          ? supabase.from('locations').select('id, name, address, city, photos').eq('id', locationId).single()
          : none,
        locationId
          // note = σύντομη σημείωση του πλυντηρίου για το πρόσθετο (π.χ. «με κρυσταλλοποίηση»). Στήλη: supabase/addon_note.sql — αν λείπει, χωρίς σημείωση.
          ? supabase.from('location_addons').select('addon_id, price_override, note, addons(name, price, sort_order)').eq('location_id', locationId)
              .then(r => r.error ? supabase.from('location_addons').select('addon_id, price_override, addons(name, price, sort_order)').eq('location_id', locationId) : r)
          : none,
        user ? supabase.from('profiles').select('phone, referral_credit, full_name').eq('id', user.id).single() : none,
        user ? supabase.from('vehicles').select('id, plate, type, car_model, is_taxi').eq('user_id', user.id).order('created_at', { ascending: false })
          .then(r => r.error ? supabase.from('vehicles').select('id, plate, type').eq('user_id', user.id).order('created_at', { ascending: false }) : r) : none,
      ])

      // Εύρος χωρίς διακύμανση (π.χ. 120–120) = κανονική υπηρεσία: σταθερή τιμή, και με κάρτα.
      const serviceData = serviceDataRaw ? flattenRange(serviceDataRaw as Service) : serviceDataRaw
      {
        if (serviceData) {
          setService(serviceData)
          if (serviceData.is_range) {
            // Υπηρεσία εύρους: το servicePrice = μέσος όρος εύρους (βάση προμήθειας).
            const min = vehicleType === 'SUV' ? serviceData.price_min_suv : serviceData.price_min
            const max = vehicleType === 'SUV' ? serviceData.price_max_suv : serviceData.price_max
            setServicePrice(((Number(min) || 0) + (Number(max) || 0)) / 2)
            // Προσφορά σταθερής τιμής (π.χ. «μόνο 120€»): σβήνει το εύρος → κανονική κράτηση με αυτή την τιμή.
            if (locationId) {
              fetch(`/api/promotions?location=${locationId}`).then(r => r.json()).then(j => {
                const pr = (j.promotions || []).find((p: { service_id: string; discount_type: string; starts_on: string; ends_on: string; by_booking_date?: boolean }) =>
                  p.service_id === serviceData.id && p.discount_type === 'fixed' && promoAppliesTo(p, dateStr, athensToday()))
                if (pr) { promoRef.current = pr; setRangeFixed(true); setServicePrice(applyPromo(0, pr)) }
              }).catch(() => {})
            }
          } else {
            const price = vehicleType === 'Μοτοσικλέτα' && serviceData.price_moto
              ? serviceData.price_moto
              : vehicleType === 'SUV' && serviceData.price_suv
              ? serviceData.price_suv
              : serviceData.price
            setServicePrice(price)
            // Προώθηση πλυντηρίου για την ημέρα του ραντεβού (ίδια λογική με τον server).
            if (locationId) {
              fetch(`/api/promotions?location=${locationId}`).then(r => r.json()).then(j => {
                const pr = (j.promotions || []).find((p: { service_id: string; starts_on: string; ends_on: string; by_booking_date?: boolean }) =>
                  p.service_id === serviceData.id && promoAppliesTo(p, dateStr, athensToday()))
                if (pr) { promoRef.current = pr; setListPrice(Number(price) || 0); setServicePrice(applyPromo(Number(price) || 0, pr)) }
              }).catch(() => {})
            }
          }
        }
      }

      if (locationId) {
        if (locationData) setLocation(locationData)

        setAddons((addonsData || []).map((a: any) => ({
          id: a.addon_id,
          name: a.addons?.name || '',
          price: a.price_override ?? a.addons?.price ?? 0,
          set: a.price_override != null,
          note: String(a.note || '').trim().slice(0, 40) || undefined,
        }))
        // Χωρίς τιμή από το πλυντήριο → δεν εμφανίζεται. Τιμή 0 που ΕΒΑΛΕ το πλυντήριο → «Δωρεάν».
        .filter((a: any) => Number(a.price) > 0 || (a.set && Number(a.price) === 0))
        .sort((a: any, b: any) => (a.sort_order || 0) - (b.sort_order || 0))
        // AS Wash: νέο φαρμακείο 12€ ως ΠΡΟΣΦΟΡΑ έως 31/12 (νόμος 1/1/2027) — πρώτο στη λίστα, χρυσό.
        .map((a: any) => (locationId === KIT_OFFER_LOC && /φαρμακ/i.test(a.name) && athensToday() <= KIT_OFFER_UNTIL
          ? { ...a, promoTag: `μόνο ${eurN(a.price)}`, promoUntil: KIT_OFFER_UNTIL, kitOffer: true } : a))
        .sort((a: any, b: any) => (b.kitOffer ? 1 : 0) - (a.kitOffer ? 1 : 0)))
        // Προσφορές σε πρόσθετα (μόνο εμφάνιση — η τελική τιμή υπολογίζεται στον server).
        if (locationId) {
          fetch(`/api/promotions?location=${locationId}`).then(r => r.json()).then(j => {
            const ps = ((j.promotions || []) as { addon_id?: string | null; discount_type: 'percent' | 'amount' | 'fixed'; discount_value: number; starts_on: string; ends_on: string; by_booking_date?: boolean }[])
              .filter(p => p.addon_id && promoAppliesTo(p, dateStr, athensToday()))
            if (!ps.length) return
            setAddons(prev => prev.map(a => {
              const p = ps.find(x => x.addon_id === a.id)
              if (!p || !(a.price > 0)) return a
              const np = applyPromo(a.price, p)
              if (!(np < a.price)) return a
              const tag = p.discount_type === 'percent' ? `−${Math.round(Number(p.discount_value))}%` : p.discount_type === 'fixed' ? `μόνο ${eurN(np)}` : `−${eurN(Number(p.discount_value))}`
              return { ...a, price: np, orig: a.price, promoTag: tag, promoUntil: p.ends_on }
            }))
          }).catch(() => {})
        }
      }

      if (!user) { setSessionLoading(false); return }

      if (user.email) setEmail(user.email)
      // Ενεργό μελλοντικό ραντεβού στο ίδιο πλυντήριο + υπηρεσία (π.χ. έκλεισε και θέλει άλλη ώρα).
      if (locationId && serviceId) {
        supabase.from('bookings')
          .select('id, booking_ref, slot_date, slot_start_time, stripe_payment_status, total_amount, coupon_amount, car_plate')
          .eq('user_id', user.id).eq('location_id', locationId).eq('service_id', serviceId)
          .in('status', ['confirmed', 'pending']).is('checked_in_at', null).gte('slot_date', athensToday())
          .order('created_at', { ascending: false }).limit(1)
          .then(({ data }) => { const b = (data || [])[0] as ExistingBk | undefined; if (b) setExistingBk(b) }, () => {})
      }

      setWalletCredit(Number((profileData as { referral_credit?: number } | null)?.referral_credit) || 0)
      if (profileData?.phone) setPhone(profileData.phone)
      else if (user.user_metadata?.phone) setPhone(user.user_metadata.phone as string)
      {
        const m = user.user_metadata || {}
        const known = String((profileData as { full_name?: string } | null)?.full_name || m.full_name || m.name ||
          [m.given_name, m.family_name].filter(Boolean).join(' ') || '').trim()
        if (known.length >= 2) setName(known)
        else setNeedName(true)
      }

      const vList = (vehiclesData as Vehicle[]) || []
      // Μηχανή → μόνο μηχανές · αυτοκίνητο (ΙΧ ή SUV) → όλα τα αυτοκίνητα.
      const filteredVehicles = vList.filter(v => vehicleType === 'Μοτοσικλέτα' ? v.type === 'Μοτοσικλέτα' : v.type !== 'Μοτοσικλέτα')
      setVehicles(filteredVehicles)

      // Αυτοκίνητο που διάλεξε ΤΩΡΑ στον χάρτη/σελίδα (?carModel=) → προτεραιότητα έναντι του τελευταίου αποθηκευμένου.
      // (Bug 12/11: διάλεξε Fiat Panda, η κράτηση πήρε το παλιό αποθηκευμένο Porsche 911.)
      const urlModelKey = urlCarModel.trim().toLowerCase()
      const urlVehicle = urlModelKey ? filteredVehicles.find(v => (v.car_model || '').trim().toLowerCase() === urlModelKey) : undefined
      if (urlModelKey && !urlVehicle) {
        setSelectedVehicleId('new')
        setVehicleFormType(vehicleType)
        setCarModel(urlCarModel)
        if (serviceData) applyModelSize(urlCarModel, serviceData, false)
      } else if (filteredVehicles.length > 0) {
        const matchingVehicle = urlVehicle || filteredVehicles.find(v => v.type === vehicleType) || filteredVehicles[0]
        setSelectedVehicleId(matchingVehicle.id)
        setVehicleFormType(matchingVehicle.type)
        setCarModel(matchingVehicle.car_model || urlCarModel); setIsTaxi(!!matchingVehicle.is_taxi)
        if (serviceData) applyModelSize(matchingVehicle.car_model, serviceData, false)
      } else {
        setSelectedVehicleId('new')
        setVehicleFormType(vehicleType)
      }

      setSessionLoading(false)
    }
    loadData()
  }, [])

  // Έλεγχος email ΚΑΙ χωρίς blur: αυτόματη συμπλήρωση (autofill) ή όταν σταματήσει να
  // πληκτρολογεί (0,9''). Το onBlur μένει για άμεσο έλεγχο. Ίδιο email → μία φορά (lastCheckedRef).
  useEffect(() => {
    if (!isGuest || !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())) return
    const tm = setTimeout(() => { checkExistingEmail() }, 900)
    return () => clearTimeout(tm)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [email, isGuest])

  // Ζωντανός έλεγχος κουπονιού: συσκευή αμέσως, κινητό μόλις έχει 10+ ψηφία, πινακίδα όταν γραφτεί.
  useEffect(() => {
    if (sessionLoading) return
    ensureDeviceId()
    const digits = phone.replace(/\D/g, '')
    let alive = true
    const tm = setTimeout(() => {
      fetch('/api/coupon/check', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ phone: digits.length >= 10 ? phone : '', plate }),
      }).then(r => r.json()).then(d => { if (alive) setCouponBlock(d?.blocked || null) }).catch(() => {})
    }, 500)
    return () => { alive = false; clearTimeout(tm) }
  }, [phone, plate, sessionLoading])

  const toggleAddon = (id: string) => {
    mark('addon')
    setSelectedAddons(prev => prev.includes(id) ? prev.filter(a => a !== id) : [...prev, id])
  }

  const addonTotal = addons.filter(a => selectedAddons.includes(a.id)).reduce((sum, a) => sum + a.price, 0)
  const total = servicePrice + addonTotal
  // Υπηρεσία εύρους (βιολογικός): μετρητά μόνο, εκτίμηση επιτόπου. Ο πελάτης βλέπει
  // εύρος (min–max) — η τελική τιμή λέγεται στο κατάστημα. Καμία χρέωση κάρτας.
  const isRange = service?.is_range === true && !rangeFixed
  // Βιολογικός (και με προσφορά): ποτέ κουπόνι/loyalty — ίδιος κανόνας με τον server.
  const noCredit = service?.is_range === true
  const rangeMin = service ? Number(vehicleType === 'SUV' ? service.price_min_suv : service.price_min) || 0 : 0
  const rangeMax = service ? Number(vehicleType === 'SUV' ? service.price_max_suv : service.price_max) || 0 : 0
  // Προκαταβολή βιολογικού (lib/deposit): αντί για «Στο πλυντήριο» → «Κλείδωσε με €X» (κάρτα), υπόλοιπο εκεί.
  const isBioDeposit = isDepositService(service)
  const depositBase = isRange ? (rangeMin + rangeMax) / 2 : total
  const depositAmt = isBioDeposit ? depositFor(depositBase) : 0
  const depositRest = Math.max(0, total - depositAmt)
  useEffect(() => {
    if (!isBioDeposit) { if (payMethod === 'deposit') setPayMethodRaw('card'); return }
    if (payMethod === 'venue' || (isRange && payMethod === 'card') || (!payTouchedRef.current && payMethod === 'card')) setPayMethodRaw('deposit')
  }, [isBioDeposit, isRange, payMethod])
  // Χρέωση κάρτας = (τιμή − κουπόνι) + τέλος υπηρεσίας (μόνο κάρτα). Τα μετρητά
  // πληρώνουν την καθαρή τιμή στο κατάστημα. Το appliedCredit το γυρίζει το
  // create-intent (ισχύει μόνο σε Μέσα-Έξω ≥12€) — 0 μέχρι να απαντήσει.
  // Έκπτωση πληρωμής με κάρτα σε συγκεκριμένες υπηρεσίες (lib/card-bonus): λειτουργεί σαν «αρνητικό τέλος» κάρτας.
  const cardBonus = cardBonusFor(service?.id)
  const cardFee = serviceFee - cardBonus
  const cardTotal = Math.max(0, total - appliedCredit) + cardFee
  // Πρόβλεψη κουπονιού για τη σύνοψη (ίδιοι κανόνες με τον server: ≥12€, έως 3€ — κάρτα ΚΑΙ μετρητά).
  // Washio Club (5ο πλύσιμο στο ίδιο πλυντήριο −3€) έχει προτεραιότητα και ΔΕΝ ξοδεύει το κουπόνι.
  const couponOk = couponAllowedAt(locationId) // lib/coupon-locations
  const loyaltyNow = !noCredit && !!loyalty?.rewardNext && isCreditEligible(total)
  // Κουπόνι −3€: ΜΟΝΟ με κάρτα. Washio Club (σταγόνες): και στους δύο τρόπους.
  // −3€ μόνο από την εφαρμογή (lib/app-coupon): στο web 0 + «Κατέβασε την εφαρμογή».
  const couponWouldApply = !loyaltyNow && !noCredit && couponOk && !couponBlock && isCreditEligible(total) ? computeRedeemable(walletCredit, total) : 0
  const couponPreview = channelOk ? couponWouldApply : 0
  // Κουπόνι ΚΑΙ στους δύο τρόπους πληρωμής (επαναφορά 20/11).
  // Βιολογικός (σταθερή τιμή): −3€ / Club ΜΟΝΟ με κάρτα — όχι στο πλυντήριο (ίδιο με τον server, 2/1/2027).
  const bioCardOnlyCredit = isBioService(service)
  const creditFor = (m: 'venue' | 'card' | 'deposit') => (bioCardOnlyCredit && m !== 'card') ? 0 : loyaltyNow ? Math.min(loyalty!.amount, total) : couponPreview
  const previewCredit = creditFor(payMethod)
  // Έχει κουπόνι και δεν έχει αγγίξει τον τρόπο πληρωμής → προεπιλογή η κάρτα (μόνο εκεί ισχύει το −3€).
  // (20/11) Όχι αυτόματη αλλαγή σε κάρτα όταν υπάρχει κουπόνι: ο πελάτης διαλέγει μόνος του —
  // το −3€ με κάρτα φαίνεται καθαρά πάνω στην επιλογή «Κάρτα» (σήμα + τιμή).
  // Έχει κουπόνι που ΘΑ έμπαινε, αλλά το πλυντήριο δεν το δέχεται → ειδοποίηση στη σύνοψη.
  const couponExcludedHere = !couponOk && !noCredit && !loyaltyNow && isCreditEligible(total) && (walletCredit > 0 || isGuest)
  // Η πινακίδα είναι ΠΡΟΑΙΡΕΤΙΚΗ (λιγότερη τριβή στο checkout) — αρκεί τηλέφωνο + email.
  const emailOk = /^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(email.trim())
  // Όσο ελέγχεται το email ή περιμένουμε κωδικό (υπάρχων λογαριασμός) → ΟΧΙ κράτηση.
  const awaitingCode = isGuest && (otpStep || emailChecking)
  // Κινητό: ελληνικό 69xxxxxxxx (ή ξένο με +). «1234567890», σταθερά κλπ → όχι.
  const phoneValid = phoneOk(phone)
  // Μάρκα & μοντέλο ΥΠΟΧΡΕΩΤΙΚΑ για αυτοκίνητο (ορίζει ΙΧ/SUV + το βλέπει το πλυντήριο).
  const modelMissing = vehicleType !== 'Μοτοσικλέτα' && carModel.trim().length < 2
  // Επισκέπτης: ΜΟΝΟ κινητό + email (23/11 — χωρίς όνομα).
  const canProceed = !!(phone.trim() && email.trim() && service) && !awaitingCode && phoneValid && !modelMissing &&
    (!isGuest || emailOk)
  // Συνδεδεμένος χωρίς όνομα στο προφίλ: το όνομα ζητείται αλλά ΔΕΝ μπλοκάρει την κράτηση (20/11: κόλλαγε το checkout).

  // Γιατί είναι κλειδωμένο το κουμπί — ΣΥΓΚΕΚΡΙΜΕΝΑ (bug 19/11: συνδεδεμένος χωρίς όνομα στο προφίλ έβλεπε
  // «Συμπλήρωσε το τηλέφωνό σου» ενώ το κινητό ήταν σωστό· έλειπε το ΟΝΟΜΑ).
  const blockReason = modelMissing ? t.modelShort
    : isGuest && otpStep ? t.enterCodeFirst
    : isGuest && emailChecking ? t.checkingEmail
    : !phone.trim() ? t.fillPlatePhone
    : !phoneValid ? t.fixPhone
    : !email.trim() || (isGuest && !emailOk) ? t.fillEmail
    : !service ? t.pickService
    : isGuest ? t.fillContact : t.fillPlatePhone

  // Όχημα από την επιλογή του χάρτη/πλυντηρίου όταν δεν ήρθε στο URL ούτε υπάρχει αποθηκευμένο.
  useEffect(() => {
    if (sessionLoading || carModel.trim() || vehicleType === 'Μοτοσικλέτα') return
    if (carChoiceNow?.kind === 'car' && carChoiceNow.label) { setCarModel(carChoiceNow.label); applyModelSize(carChoiceNow.label, service, false) }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLoading, carChoiceNow])
  const vehicleSet = vehicleType === 'Μοτοσικλέτα' || carModel.trim().length >= 2
  const showVehicleField = editVehicle || !vehicleSet

  // ── Μέτρηση ανά πεδίο (πού σταματάει ο πελάτης στο checkout) ──
  const coMeta = () => ({ guest: isGuest, phoneOk: phoneValid, emailOk: !isGuest || emailOk, modelOk: !modelMissing, vehicleField: showVehicleField })
  const bookedRef = useRef(false)
  useEffect(() => {
    if (sessionLoading) return
    trk.current.start = Date.now()
    funnel('co_view', { locationId, meta: { guest: isGuest, hasPhone: !!phone.trim(), hasEmail: !!email.trim(), hasModel: vehicleSet, total, range: isRange } })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sessionLoading])
  useEffect(() => { if (!sessionLoading && phoneValid) funnel('co_phone_ok', { locationId, meta: { guest: isGuest } }) }, [phoneValid, sessionLoading]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (phone.replace(/\D/g, '').length >= 10 && !phoneValid) funnel('co_phone_bad', { locationId }) }, [phone, phoneValid]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!sessionLoading && isGuest && emailOk) funnel('co_email_ok', { locationId }) }, [emailOk, isGuest, sessionLoading]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (otpStep) funnel('co_email_exists', { locationId }) }, [otpStep]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (!sessionLoading && canProceed) funnel('co_ready', { locationId, meta: { guest: isGuest } }) }, [canProceed, sessionLoading]) // eslint-disable-line react-hooks/exhaustive-deps
  // Φεύγει χωρίς κράτηση → σε ποιο σημείο ήταν (ποιο πεδίο έλειπε).
  const leaveRef = useRef<() => void>(() => {})
  leaveRef.current = () => {
    if (bookedRef.current || sessionLoading) return
    const k = trk.current
    funnel('co_leave', { locationId, meta: {
      reason: canProceed ? 'ready' : blockReason, guest: isGuest,
      secs: k.start ? Math.round((Date.now() - k.start) / 1000) : 0, scroll: k.maxScroll, last: k.last, touches: k.touches, blocked: k.blocked,
      payOpen: showPayment, sms: !!phoneCode, total, range: isRange,
      filled: `p${phoneValid ? 1 : phone.trim() ? 'x' : 0}e${!isGuest || emailOk ? 1 : email.trim() ? 'x' : 0}m${modelMissing ? 0 : 1}`,
    } })
  }
  // Μέγιστο scroll (% της σελίδας που είδε).
  useEffect(() => {
    const onScroll = () => {
      const h = document.documentElement.scrollHeight || 1
      const pct = Math.min(100, Math.round(((window.scrollY + window.innerHeight) / h) * 100))
      if (pct > trk.current.maxScroll) trk.current.maxScroll = pct
    }
    onScroll()
    window.addEventListener('scroll', onScroll, { passive: true })
    return () => window.removeEventListener('scroll', onScroll)
  }, [sessionLoading])
  useEffect(() => {
    const onHide = () => { if (document.visibilityState === 'hidden') leaveRef.current() }
    document.addEventListener('visibilitychange', onHide)
    return () => { document.removeEventListener('visibilitychange', onHide); leaveRef.current() }
  }, [])

  // Επισκέπτης → φτιάξε λογαριασμό + σύνδεση ΤΩΡΑ (πριν την κράτηση). true = συνδεδεμένος.
  // Email που υπάρχει ήδη → στέλνουμε κωδικό και περιμένουμε (false).
  const ensureAccount = async (action: 'cash' | 'card'): Promise<boolean> => {
    if (!guestRef.current) return true
    const res = await fetch('/api/auth/guest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: email.trim().toLowerCase(), name: name.trim(), phone: phone.trim() }),
    }).catch(() => null)
    const data = res ? await res.json().catch(() => ({})) : {}
    if (data.exists) {
      const supabase = createClient()
      pendingRef.current = action
      setOtpCode(''); setOtpError('')
      setOtpStep(true)
      funnel('login_wall', { locationId, meta: { guest_exists: true } })
      await supabase.auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: false } }).catch(() => {})
      return false
    }
    if (!res || !res.ok || !data.tokenHash) {
      errorHaptic()
      alert(data.error || t.somethingWrong)
      return false
    }
    const supabase = createClient()
    const { error } = await supabase.auth.verifyOtp({ token_hash: data.tokenHash, type: 'email' })
    if (error) { errorHaptic(); alert(t.somethingWrong); return false }
    // «Αυτό είναι το guest session» — αν αργότερα συνδεθεί ο πραγματικός κάτοχος του email
    // από αλλού, αυτό το session αποσυνδέεται (προστασία από ξένο email).
    fetch('/api/auth/verified', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ bind: true }),
    }).catch(() => {})
    guestRef.current = false
    setIsGuest(false)
    if (data.welcome === false) setWalletCredit(0) // το κινητό έχει ήδη πάρει −3€
    return true
  }

  // Μόλις γράψει email (blur): αν υπάρχει ήδη λογαριασμός → κωδικός στο email ΑΜΕΣΩΣ
  // (shouldCreateUser:false = στέλνει μόνο σε υπάρχοντα· για νέο email επιστρέφει σφάλμα
  // και συνεχίζει κανονικά ως επισκέπτης, χωρίς κανένα email).
  const lastCheckedRef = useRef('')
  const checkExistingEmail = async () => {
    const e = email.trim().toLowerCase()
    if (!guestRef.current || !/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(e) || lastCheckedRef.current === e) return
    lastCheckedRef.current = e
    setEmailChecking(true)
    const supabase = createClient()
    const { error } = await supabase.auth.signInWithOtp({ email: e, options: { shouldCreateUser: false } })
    setEmailChecking(false)
    if (error) {
      // Rate limit = ο λογαριασμός υπάρχει (μόλις στάλθηκε κωδικός) → δείξε το πεδίο κωδικού.
      const rate = (error as { status?: number }).status === 429 || /security purposes|rate limit/i.test(error.message)
      if (!rate) return
    }
    pendingRef.current = null
    setOtpCode(''); setOtpError('')
    setOtpStep(true)
    funnel('login_wall', { locationId, meta: { guest_exists: true, on: 'blur' } })
  }

  // Κωδικός: αντίστροφη μέτρηση για «Ξαναστείλε» (60'' από την αποστολή).
  useEffect(() => { if (otpStep) { setOtpCooldown(60); setOtpResent(false) } }, [otpStep])
  useEffect(() => {
    if (!otpStep || otpCooldown <= 0) return
    const tm = window.setTimeout(() => setOtpCooldown(c => c - 1), 1000)
    return () => window.clearTimeout(tm)
  }, [otpStep, otpCooldown])
  const handleResendCode = async () => {
    if (otpCooldown > 0) return
    setOtpError(''); setOtpCooldown(60)
    try {
      await createClient().auth.signInWithOtp({ email: email.trim().toLowerCase(), options: { shouldCreateUser: false } })
      setOtpResent(true)
      funnel('login_wall', { locationId, meta: { guest_exists: true, on: 'resend' } })
    } catch { /* το όριο αποστολής του auth προστατεύει */ }
  }

  // Υπάρχων λογαριασμός: κωδικός από το email → σύνδεση → συνεχίζει η κράτηση.
  const handleVerifyCode = async () => {
    const code = otpCode.replace(/\D/g, '')
    if (code.length < 6 || otpBusy) return
    setOtpBusy(true); setOtpError('')
    const supabase = createClient()
    const { data, error } = await supabase.auth.verifyOtp({ email: email.trim().toLowerCase(), token: code, type: 'email' })
    if (error || !data.session) { setOtpBusy(false); setOtpError(t.wrongCode); errorHaptic(); return }
    guestRef.current = false
    setIsGuest(false)
    setOtpStep(false)
    // Πραγματικό υπόλοιπο κουπονιών του λογαριασμού (μπορεί να μην έχει −3€).
    try {
      const { data: prof } = await supabase.from('profiles').select('referral_credit').eq('id', data.session.user.id).single()
      setWalletCredit(Number((prof as { referral_credit?: number } | null)?.referral_credit) || 0)
    } catch { /* ignore */ }
    setOtpBusy(false)
    pendingRef.current = null
    // Συνδέθηκε → ξαναφόρτωσε ως συνδεδεμένος (κινητό/οχήματα/κουπόνια από το προφίλ του)
    // και πατάει «Κλείσε» με τα σωστά στοιχεία.
    window.location.reload()
  }

  // Αποθήκευση οχήματος + κινητού στο προφίλ — ΚΑΙ για κάρτα ΚΑΙ για «πλήρωσε εκεί»
  // (το πλυντήριο βλέπει το κινητό από το προφίλ για να καλέσει τον πελάτη).
  const saveContact = async () => {
    const supabase = createClient()
    const { data: { session } } = await supabase.auth.getSession()

    // Αποθήκευση οχήματος με ΜΑΡΚΑ & ΜΟΝΤΕΛΟ (χωρίς πινακίδα). Ίδιο μοντέλο → ενημέρωση, όχι διπλό.
    if (session?.user?.id && carModel.trim()) {
      const model = carModel.trim()
      const same = vehicles.find(v => (v.car_model || '').toLowerCase() === model.toLowerCase())
      if (!same) {
        await supabase.from('vehicles').insert({ user_id: session.user.id, plate: '', type: vehicleType === 'Μοτοσικλέτα' ? 'Μοτοσικλέτα' : vehicleType, car_model: model })
      } else if (vehicleType !== 'Μοτοσικλέτα' && same.type !== vehicleType) {
        await supabase.from('vehicles').update({ type: vehicleType }).eq('id', same.id)
      }
    }

    if (phone.trim() && session?.user?.id) {
      await supabase.from('profiles').update({ phone: phone.trim() }).eq('id', session.user.id)
    }
    if (needName && name.trim().length >= 2 && session?.user?.id) {
      const n = name.trim()
      await supabase.from('profiles').update({ full_name: n }).eq('id', session.user.id).then(() => null, () => null)
      await supabase.auth.updateUser({ data: { full_name: n } }).then(() => null, () => null)
    }
  }

  const handleProceedToPayment = async () => {
    if (!canProceed || !service) return
    if (guestRef.current) {
      setCashLoading(true)
      const ok = await ensureAccount('card')
      setCashLoading(false)
      if (!ok) return
      intentCacheRef.current = null
    }
    await saveContact()

    // ── Πακέτο μέσα στο checkout: ΜΙΑ πληρωμή (Stripe) για το πακέτο → η ώρα κλείνει ως 1ο πλύσιμο ──
    if (buyPack) {
      setVivaLoading(true)
      try {
        const res = await fetch('/api/packs/intent', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ packId: buyPack.id, book: {
            serviceId: (buyPack.upgrade && buyPack.serviceId) || service.id, locationId, slotDate: dateStr, slotStartTime: slotTime,
            carPlate: plate, vehicleType, carModel, isTaxi,
          } }),
        })
        const d = await res.json().catch(() => ({}))
        setVivaLoading(false)
        if (!res.ok || !d.clientSecret) { errorHaptic(); alert(d.error || t.couldNotStartPayment); return }
        setClientSecret(d.clientSecret)
        setCustomerSessionClientSecret(d.customerSessionClientSecret)
        setAppliedCredit(0)
        setBookingRef(d.bookRef || '')
        setCheckinCc(String(d.checkin || ''))
        setShowPayment(true)
        trackEvent('InitiateCheckout', { value: buyPack.price, currency: 'EUR', content_ids: [locationId || serviceId] })
        funnel('pay_click', { locationId, meta: { method: 'card', pack: buyPack.id, total: buyPack.price } })
      } catch { setVivaLoading(false); errorHaptic(); alert(t.couldNotStartPayment) }
      return
    }

    // ── Viva: παραγγελία στον server → Smart Checkout (κάρτα / Apple Pay) → /pay/viva/ok ──
    if (cardProvider === 'viva' && payMethod !== 'deposit') {
      setVivaLoading(true)
      const durMin = Number(service.duration_minutes) || 60
      // Παράμετροι εμφάνισης για την επιβεβαίωση (ίδιες με το return_url της Stripe, χωρίς ref:
      // το ref το προσθέτει ο server ΜΟΝΟ αφού επαληθεύσει την πληρωμή).
      const ret = new URLSearchParams({
        email, date: formattedDate, time: slotTime, service: service.name, plate,
        total: String(Math.max(0, total - previewCredit) + cardFee), d: dateStr, dur: String(durMin), lid: String(locationId || ''), v: vehicleType === 'SUV' ? 'suv' : 'car',
      }).toString()
      try {
        const res = await fetch('/api/payments/viva/order', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            serviceId: service.id, locationId, slotId: null, slotDate: dateStr, slotStartTime: slotTime,
            carPlate: plate, vehicleType, carModel, isTaxi, addonIds: selectedAddons, fromApp, ret,
          }),
        })
        const data = await res.json().catch(() => ({}))
        if (!res.ok || !data.checkoutUrl) {
          setVivaLoading(false)
          errorHaptic()
          alert(data.error || t.couldNotStartPayment)
          return
        }
        trackEvent('InitiateCheckout', { value: total, currency: 'EUR', content_ids: [locationId || serviceId] })
        funnel('pay_click', { locationId, meta: { method: 'card', provider: 'viva', total, def: payDefault, fee: serviceFee } })
        // Αν η πληρωμή αποτύχει, η σελίδα /pay/viva/fail γυρίζει εδώ.
        try { sessionStorage.setItem('ws_viva_back', window.location.href) } catch { /* ignore */ }
        window.location.href = data.checkoutUrl
      } catch {
        setVivaLoading(false)
        errorHaptic()
        alert(t.couldNotStartPayment)
      }
      return
    }

    wantScrollRef.current = true
    await openStripeForm(false)
  }

  // Φόρμα κάρτας (Stripe). auto=true: ανοίγει μόνη της όταν είναι επιλεγμένη η «Κάρτα» (χωρίς πάτημα,
  // χωρίς alert σε σφάλμα, χωρίς pay_click — αυτό μετράει στο «Πληρωμή»).
  const openStripeForm = async (auto: boolean) => {
    if (!service) return
    autoOpenKeyRef.current = payKey
    // Χρησιμοποίησε το ΗΔΗ προετοιμασμένο intent (prefetch) — αλλιώς φτιάξ' το τώρα.
    let data = await fetchIntent(service, plate, selectedAddons)
    if (data.error) {
      // Δεύτερη προσπάθεια με φρέσκο intent (π.χ. αν το πρώτο έπεσε σε στιγμιαίο σφάλμα).
      intentCacheRef.current = null
      data = await fetchIntent(service, plate, selectedAddons)
    }
    if (data.error || !data.clientSecret) {
      if (auto) return
      errorHaptic()
      alert(data.error || t.couldNotStartPayment)
      return
    }
    setClientSecret(data.clientSecret)
    setCustomerSessionClientSecret(data.customerSessionClientSecret)
    setAppliedCredit(Number(data.appliedCredit) || 0)
    setBookingRef(data.bookingRef || '')
    setCheckinCc(String(data.checkin || ''))
    setShowPayment(true)
    if (!auto) trackCardStart()
  }
  // «Ξεκίνησε πληρωμή με κάρτα» (Meta InitiateCheckout + funnel pay_click): σε πάτημα «Κάρτα»/«Συνέχεια»
  // ή —όταν η φόρμα άνοιξε μόνη της— στο «Πληρωμή».
  const cardStartTrackedRef = useRef('')
  const trackCardStart = () => {
    if (cardStartTrackedRef.current === payKey) return
    cardStartTrackedRef.current = payKey
    trackEvent('InitiateCheckout', { value: total, currency: 'EUR', content_ids: [locationId || serviceId] })
    mark('pay_card'); funnel('pay_click', { locationId, meta: { method: 'card', total, def: payDefault, fee: serviceFee } })
  }

  // Πάτημα «Κάρτα» → η φόρμα κάρτας ανοίγει ΑΜΕΣΩΣ (χωρίς δεύτερο πάτημα «Συνέχεια με κάρτα»).
  // «Στο πλυντήριο» → κλείνει η φόρμα. Επισκέπτης/ελλιπή στοιχεία → μόνο επιλογή (το κουμπί κάνει τα υπόλοιπα).
  const pickPayMethod = (m: 'venue' | 'card' | 'deposit') => {
    setPayMethod(m)
    if (m === 'venue' && buyPackId) setBuyPackIdRaw(null)
    if (m === 'venue') { if (showPayment) { setShowPayment(false); setClientSecret('') } return }
    // Viva = μετάβαση σε άλλη σελίδα → ΜΟΝΟ με το κουμπί, όχι με την επιλογή «Κάρτα».
    if ((cardProvider === 'viva' && m !== 'deposit') || buyPackId) return
    if (!showPayment && canProceed && service && !guestRef.current && !cashLoading) { wantScrollRef.current = true; void openStripeForm(false) }
  }



  // Πακέτο: ισχύει χωρίς πρόσθετα (τα πρόσθετα δεν περιλαμβάνονται). Ο server ξαναελέγχει τα πάντα.
  const packActive = !!usePackId && selectedAddons.length === 0 && !!packInfo?.owned.some(o => o.id === usePackId && !o.reason)
  const usedPack = packInfo?.owned.find(o => o.id === usePackId) || null

  // ── Η «Κάρτα» είναι επιλεγμένη → η φόρμα κάρτας φαίνεται ΑΜΕΣΩΣ (όχι μετά από 2ο πάτημα). ──
  // Αν αλλάξει κάτι που αλλάζει το ποσό ή τα στοιχεία της κράτησης (υπηρεσία, πρόσθετα, όχημα, πινακίδα),
  // η φόρμα ξαναστήνεται με νέο intent (debounce για την πληκτρολόγηση).
  const payKey = JSON.stringify([service?.id || '', [...selectedAddons].sort(), vehicleType, carModel, isTaxi, plate.trim().toUpperCase(), payMethod === 'deposit'])
  const autoOpenKeyRef = useRef('')
  useEffect(() => {
    const stripeOk = payMethod === 'deposit' || (payMethod === 'card' && cardProvider === 'stripe')
    if (!stripeOk || buyPackId || packActive || (isRange && payMethod !== 'deposit') || isGuest || sessionLoading || !service || !canProceed || cashLoading) return
    if (showPayment && autoOpenKeyRef.current === payKey) return
    if (!showPayment && autoOpenKeyRef.current === payKey) return // ήδη δοκιμάστηκε (π.χ. σφάλμα) — όχι βρόχος
    const tm = setTimeout(() => {
      if (showPayment) { setShowPayment(false); setClientSecret(''); intentCacheRef.current = null }
      void openStripeForm(true)
    }, showPayment ? 900 : 250)
    return () => clearTimeout(tm)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [payKey, payMethod, cardProvider, buyPackId, packActive, isRange, isGuest, sessionLoading, service, canProceed, cashLoading, showPayment])
  const handlePackBooking = async () => {
    if (!service || !usePackId || packBusy || !canProceed) return
    mediumTap()
    setPackBusy(true)
    try {
      try { await saveContact() } catch { /* best-effort */ }
      funnel('pay_click', { locationId, meta: { method: 'pack', total } })
      const res = await fetch('/api/bookings/create-pack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          // Αναβάθμιση (π.χ. διάλεξε «Έξω», έχει πακέτο «Μέσα & Έξω») → το ραντεβού γίνεται η υπηρεσία του πακέτου.
          purchaseId: usePackId, serviceId: (usedPack?.upgrade && usedPack.serviceId) || service.id, locationId, slotDate: dateStr, slotStartTime: slotTime,
          carPlate: plate, vehicleType, carModel, isTaxi,
        }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.ref) {
        errorHaptic(); alert(data.error || t.couldNotBook); setPackBusy(false); return
      }
      const q = new URLSearchParams({
        email, date: formattedDate, time: slotTime, service: `${(usedPack?.upgrade && packInfo?.offers.find(o => o.serviceId === usedPack.serviceId)?.serviceName) || service.name} · από πακέτο`,
        plate, total: '0', ref: data.ref, method: 'pack',
        d: dateStr, dur: String(Number(service.duration_minutes) || 60), lid: String(locationId || ''),
        ...(data.checkin ? { cc: String(data.checkin) } : {}),
      })
      bookedRef.current = true; router.push(`/booking/confirmed?${q.toString()}`)
    } catch {
      errorHaptic(); alert(t.somethingWrong); setPackBusy(false)
    }
  }
  // Πρόταση πακέτου (όταν ΔΕΝ έχει ήδη κατάλληλο): το 5άρι χωρίς περιορισμό ημερών, αλλιώς το πρώτο που ταιριάζει στη μέρα.
  const packOffer = !packActive && !isRange && selectedAddons.length === 0 && packInfo && !packInfo.owned.some(o => !o.reason)
    // Ραντεβού Δευτ–Πέμ → προτείνεται το πακέτο Δευτ–Πέμ (μεγαλύτερη έκπτωση, γεμίζει τις ήσυχες μέρες).
    // Παρ–Κυρ → το κλασικό 5άρι (το Δευτ–Πέμ δεν μπορεί να καλύψει αυτό το ραντεβού).
    ? (packInfo.offers.find(o => o.days && o.fitsDate) || packInfo.offers.find(o => o.washes === 5 && !o.days && o.fitsDate) || packInfo.offers.find(o => o.fitsDate) || null) : null
  const buyPack = buyPackId && packOffer && packInfo ? (packInfo.offers.find(o => o.id === buyPackId && o.fitsDate) || null) : null
  const setBuyPackId = (id: string | null) => {
    setBuyPackIdRaw(id)
    // Αλλάζει το ποσό → η φόρμα κάρτας ξαναστήνεται με το σωστό intent.
    if (showPayment) { setShowPayment(false); setClientSecret('') }
    intentCacheRef.current = null
    if (id) { setPayMethodRaw('card'); funnel('pack_upsell_click', { locationId, meta: { from: 'checkout', packId: id } }) }
  }

  // Πλυντήριο με «φαρμακείο» στα πρόσθετα → πριν την κράτηση/πληρωμή: «Πρόσθεσέ το με ένα κλικ».
  const firstAid = addons.find(a => /φαρμακ/i.test(a.name) && a.price > 0) || null
  const withKit = (method: 'cash' | 'card') => {
    // 22/12/2026: ΚΛΕΙΣΤΟ. Σε 18 μέρες έφερε 2 φαρμακεία σε ~116 κρατήσεις — ένα βήμα παραπάνω για το τίποτα.
    // Το φαρμακείο μένει στα πρόσθετα της κράτησης. Για επαναφορά: KIT_PROMPT = true.
    const KIT_PROMPT = false
    const show = KIT_PROMPT && !!firstAid && !kitAskedRef.current && !selectedAddons.includes(firstAid.id)
      && !packActive && !buyPack && !isRange && athensToday() <= '2026-12-31'
    if (show) { setKitModal(method); return }
    if (method === 'cash') void handleCashBooking(); else void handleProceedToPayment()
  }
  const kitAnswer = (add: boolean) => {
    const m = kitModal
    kitAskedRef.current = true
    setKitModal(null)
    if (!m) return
    if (add && firstAid) {
      selectionHaptic()
      setSelectedAddons(prev => prev.includes(firstAid.id) ? prev : [...prev, firstAid.id])
      setKitResume(m) // συνεχίζει ΜΕΤΑ το render, με το νέο ποσό (φρέσκο state)
    } else if (m === 'cash') void handleCashBooking(); else void handleProceedToPayment()
  }

  // Μεταφορά του υπάρχοντος ραντεβού σε αυτή την ώρα (api/bookings/reschedule) — ίδιος κωδικός, χωρίς ακύρωση.
  const existingSameSlot = !!existingBk && existingBk.slot_date === dateStr && String(existingBk.slot_start_time).slice(0, 5) === slotTime.slice(0, 5)
  const showMove = !!existingBk && !moveDismissed && !existingSameSlot
  const moveExisting = async () => {
    if (!existingBk || moveBusy || !service) return
    mediumTap()
    setMoveBusy(true)
    try {
      const res = await fetch('/api/bookings/reschedule', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: existingBk.id, slotDate: dateStr, slotStartTime: slotTime }),
      })
      const data = await res.json().catch(() => ({}))
      if (!res.ok || !data.success) { errorHaptic(); alert(data.error || t.somethingWrong); setMoveBusy(false); return }
      funnel('rescheduled', { locationId, once: false, meta: { ref: existingBk.booking_ref, from: 'checkout' } })
      const ps = existingBk.stripe_payment_status
      const q = new URLSearchParams({
        email, date: formattedDate, time: slotTime, service: service.name, plate: existingBk.car_plate || plate,
        total: String(Math.max(0, (Number(existingBk.total_amount) || 0) - (Number(existingBk.coupon_amount) || 0))),
        ref: existingBk.booking_ref, d: dateStr, dur: String(Number(service.duration_minutes) || 60), lid: String(locationId || ''),
        moved: '1', ...(ps === 'pay_at_venue' ? { method: 'cash' } : ps === 'pack' ? { method: 'pack' } : {}),
      })
      bookedRef.current = true; router.push(`/booking/confirmed?${q.toString()}`)
    } catch { errorHaptic(); alert(t.somethingWrong); setMoveBusy(false) }
  }

  const handleCashBooking = async () => {
    if (!service || cashLoading || !canProceed) return
    mediumTap()
    setCashLoading(true)
    try {
      if (guestRef.current) {
        const ok = await ensureAccount('cash')
        if (!ok) { setCashLoading(false); return }
      }
      try { await saveContact() } catch { /* best-effort — δεν μπλοκάρει την κράτηση */ }
      trackEvent('InitiateCheckout', { value: total - previewCredit, currency: 'EUR', content_ids: [locationId || serviceId] })
      mark('pay_cash'); funnel('pay_click', { locationId, meta: { method: 'cash', total, def: payDefault, fee: serviceFee } })
      const res = await fetch('/api/bookings/create-cash', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          serviceId: service.id,
          locationId,
          slotId: null,
          slotDate: dateStr,
          slotStartTime: slotTime,
          carPlate: plate,
          serviceName: service.name,
          vehicleType,
          carModel,
          isTaxi,
          addonIds: selectedAddons,
          fromApp,
        }),
      })
      const data = await res.json()
      if (res.status === 428 && data.needPhoneCode) {
        // Επιβεβαίωση κινητού: παράθυρο με κωδικό SMS. Η κράτηση ξαναστέλνεται μόλις μπει σωστός κωδικός.
        setCashLoading(false)
        setPcValue(''); setPcErr('')
        setPhoneCode({ masked: String(data.masked || '') })
        funnel('phone_code_open', { locationId })
        void sendPhoneCode()
        return
      }
      if (res.status === 409 && data.cardOnly) {
        // Δεν ήρθε σε προηγούμενο ραντεβού → μόνο κάρτα: αλλάζουμε σε κάρτα και του το λέμε.
        errorHaptic()
        setCardOnly(true); setPayMethod('card')
        alert(locale === 'en' ? 'You missed a previous appointment, so this booking needs card payment.' : String(data.error))
        setCashLoading(false)
        return
      }
      if (!res.ok || !data.bookingRef) {
        errorHaptic()
        alert(data.error || t.couldNotBook)
        setCashLoading(false)
        return
      }
      const q = new URLSearchParams({
        email, date: formattedDate, time: slotTime, service: service.name,
        plate, total: String(data.payable ?? total), ref: data.bookingRef, method: 'cash',
        d: dateStr, dur: String(Number(service.duration_minutes) || 60), lid: String(locationId || ''), v: vehicleType === 'SUV' ? 'suv' : 'car',
        ...(data.checkin ? { cc: String(data.checkin) } : {}),
        ...(isRange ? { range: `${rangeMin.toFixed(0)}–${rangeMax.toFixed(0)}` } : {}),
      })
      bookedRef.current = true
      router.push(`/booking/confirmed?${q.toString()}`)
    } catch {
      errorHaptic()
      alert(t.somethingWrong)
      setCashLoading(false)
    }
  }

  const sendPhoneCode = async () => {
    setPcErr(''); setPcCooldown(60)
    const r = await fetch('/api/phone/code', { method: 'POST' }).catch(() => null)
    const d = r ? await r.json().catch(() => ({})) : {}
    if (!r || !r.ok) { setPcErr(d.error || t.somethingWrong); setPcCooldown(0); return }
    if (d.masked) setPhoneCode({ masked: String(d.masked) })
  }
  useEffect(() => {
    if (!phoneCode || pcCooldown <= 0) return
    const tm = window.setTimeout(() => setPcCooldown(c => c - 1), 1000)
    return () => window.clearTimeout(tm)
  }, [phoneCode, pcCooldown])
  const verifyPhoneCode = async () => {
    const code = pcValue.replace(/\D/g, '')
    if (code.length !== 6 || pcBusy) return
    setPcBusy(true); setPcErr('')
    const r = await fetch('/api/phone/verify', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ code }) }).catch(() => null)
    const d = r ? await r.json().catch(() => ({})) : {}
    setPcBusy(false)
    if (!r || !r.ok) { errorHaptic(); setPcErr(d.error || t.somethingWrong); return }
    funnel('phone_code_ok', { locationId })
    setPhoneCode(null)
    void handleCashBooking()
  }

  useEffect(() => {
    if (!kitResume) return
    const m = kitResume
    setKitResume(null)
    if (m === 'cash') void handleCashBooking(); else void handleProceedToPayment()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kitResume, selectedAddons])

  const handleVehicleChange = (value: string) => {
    setSelectedVehicleId(value)
    if (value === 'new') {
      setPlate(''); setCarModel(''); setIsTaxi(false); setSizeNote(null)
      setVehicleFormType(vehicleType)
    } else {
      const v = vehicles.find(v => v.id === value)
      setPlate(v?.plate || '')
      setVehicleFormType(v?.type || vehicleType)
      setCarModel(v?.car_model || ''); setIsTaxi(!!v?.is_taxi)
      applyModelSize(v?.car_model)
    }
  }

  // Μοντέλο → κατηγορία τιμής (ΙΧ / SUV). Άγνωστο μοντέλο ή μηχανή → μένει η επιλογή του χάρτη.
  function applyModelSize(model: string | null | undefined, svc: Service | null = service, note = true) {
    if (vehicleType === 'Μοτοσικλέτα' || !svc) return
    const size = sizeOfModel(model)
    if (!size || size === 'Μοτοσικλέτα') { setSizeNote(null); return }
    if (note) setSizeNote({ model: String(model), size })
    if (size === vehicleType) return
    setVehicleType(size)
    const s = svc as Service & Record<string, unknown>
    if (s.is_range) {
      const min = size === 'SUV' ? s.price_min_suv : s.price_min
      const max = size === 'SUV' ? s.price_max_suv : s.price_max
      setServicePrice(((Number(min) || 0) + (Number(max) || 0)) / 2)
    } else {
      const base = Number(size === 'SUV' && s.price_suv ? s.price_suv : s.price) || 0
      if (promoRef.current) { setListPrice(base); setServicePrice(applyPromo(base, promoRef.current)) }
      else setServicePrice(base)
    }
    // Άλλο ποσό → παλιό intent άκυρο
    intentCacheRef.current = null
    if (showPayment) { setShowPayment(false); setClientSecret('') }
  }
  const pickModel = (c: CarModel) => { setCarModel(c.label); setModelOpen(false); applyModelSize(c.label); const ch = choiceFromModel(c.label); if (ch) addToGarage(ch) }

  if (sessionLoading) {
    return <main className="min-h-screen bg-gray-50 flex items-center justify-center"><WashioLoader /></main>
  }

  if (!service) {
    return <main className="min-h-screen bg-gray-50 flex items-center justify-center"><p className="text-xs text-gray-400">{t.serviceNotFound}</p></main>
  }

  return (
    <main className="min-h-screen flex flex-col items-center" style={{ background: 'linear-gradient(180deg, #EAF8FB 0%, #F7FAFC 260px)' }}>
      <div className="w-full max-w-md md:max-w-4xl pb-32">

        {/* Header */}
        <div className="px-5 pt-[calc(var(--safe-top)+14px)] pb-4 flex items-center gap-3.5">
          <button
            onClick={() => router.back()}
            className="w-10 h-10 rounded-full bg-white border border-washio-border flex items-center justify-center text-washio-navy" style={{ boxShadow: '0 2px 8px rgba(16,24,42,0.06)' }}
          >
            <ChevronLeft size={18} />
          </button>
          <h1 className="text-[19px] font-bold tracking-tight text-washio-navy">{t.confirm}</h1>
        </div>

        <div className="px-5 pb-5 md:flex md:gap-6 md:items-start">

          {/* LEFT (desktop): σύνοψη κράτησης */}
          <div className="mb-5 md:mb-0 md:w-[340px] md:shrink-0 md:sticky md:top-6">
          {/* Summary card */}
          <div
            className="bg-white rounded-[20px] p-4 border border-washio-border"
            style={{ boxShadow: '0 6px 20px rgba(16,24,42,0.06)' }}
          >
            <div className="flex gap-3.5 items-start">
              <LocationThumb photo={location?.photos?.[0]} name={location?.name} />
              <div className="flex-1 min-w-0">
                <p className="text-[16px] font-bold tracking-tight text-washio-navy">{location?.name}</p>
                {location?.address && (
                  <p className="text-xs text-gray-500 mt-0.5">{location.address}{location.city ? `, ${location.city}` : ''}</p>
                )}
              </div>
            </div>

            <div className="h-px bg-washio-border my-3.5" />

            <div className="flex flex-col gap-2.5">
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <Calendar size={14} className="text-washio-cyan-dark" />
                  <span className="text-[13px] text-gray-500">{fullFormattedDate}</span>
                </div>
                <span className="text-[13px] font-semibold text-washio-navy">{slotTime}</span>
              </div>
              <div className="flex justify-between items-center">
                <div className="flex items-center gap-2">
                  <Sparkles size={14} className="text-washio-cyan-dark" />
                  <span className="text-[13px] text-gray-500">{translateCatalogName(service.name, locale)} · {vehicleType}</span>
                </div>
                {/* Ενημερωτική διάρκεια που δήλωσε ο πλυντηριάς· fallback στη διάρκεια slot. */}
                <span className="text-[13px] font-semibold text-washio-navy">
                  ~{formatDuration(service.display_duration_minutes && service.display_duration_minutes > 0 ? service.display_duration_minutes : service.duration_minutes, locale)}
                </span>
              </div>
              {vehicleSet && (
                <div className="flex justify-between items-center gap-3">
                  <div className="flex items-center gap-2 min-w-0">
                    <Car size={14} className="text-washio-cyan-dark shrink-0" />
                    <span className="text-[13px] font-semibold text-washio-navy truncate">{carModel || t.motoLabel}</span>
                  </div>
                  {vehicleType !== 'Μοτοσικλέτα' && !editVehicle && (
                    <button type="button" onClick={() => { setEditVehicle(true); mark('vehicle'); funnel('co_vehicle_change', { locationId }) }}
                      className="shrink-0 text-[12px] font-semibold text-washio-cyan-dark">Αλλαγή</button>
                  )}
                </div>
              )}
            </div>
          </div>
          </div>

          {/* RIGHT (desktop): φόρμα κράτησης */}
          <div className="flex flex-col gap-5 md:flex-1">

          {/* Όχημα: ΜΟΝΟ μάρκα & μοντέλο (χωρίς πινακίδα) — ορίζει ΙΧ/SUV και το βλέπει το πλυντήριο.
              Αν το διάλεξε ήδη (σελίδα πλυντηρίου) → φαίνεται στην κάρτα πάνω· εδώ μόνο αν λείπει ή πάτησε «Αλλαγή». */}
          {showVehicleField && <div>
            <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">
              {t.vehicleLabel}
            </p>
            {vehicleType === 'Μοτοσικλέτα' && (
              <div className="bg-white rounded-[14px] h-[52px] border border-washio-border px-4 flex items-center text-[15px] text-gray-900">
                {carModel || t.motoLabel}
              </div>
            )}
            {/* Μάρκα & μοντέλο → ορίζει την κατηγορία τιμής (ΙΧ / SUV). (Ταξί: κρυφό προς το παρόν) */}
            {vehicleType !== 'Μοτοσικλέτα' && (
              <div className="mt-2.5">
                <div className="flex gap-2">
                  <div className="relative flex-1">
                    <input
                      type="text"
                      value={carModel}
                      onChange={e => { setCarModel(e.target.value); setModelOpen(true); setSizeNote(null) }}
                      onFocus={() => { setModelOpen(true); mark('model'); funnel('co_model_focus', { locationId, meta: { guest: isGuest } }) }}
                      onBlur={() => setTimeout(() => { setModelOpen(false); applyModelSize(carModel) }, 150)}
                      placeholder={t.carModelPh}
                      aria-label={t.carModel}
                      className="w-full bg-white border border-washio-border rounded-[14px] h-[52px] px-4 text-[15px] text-gray-900 placeholder-gray-300 focus:outline-none focus:border-washio-cyan"
                    />
                    {modelOpen && searchCarModels(carModel, 30, 'car').length > 0 && (
                      <div className="absolute z-20 left-0 right-0 mt-1 bg-white border border-washio-border rounded-[14px] max-h-[300px] overflow-y-auto" style={{ boxShadow: '0 8px 24px rgba(16,24,42,0.12)' }}>
                        {searchCarModels(carModel, 30, 'car').map(c => (
                          <button key={c.label} type="button" onMouseDown={e => e.preventDefault()} onClick={() => pickModel(c)}
                            className="w-full text-left px-4 py-2.5 text-[14px] text-gray-900 flex justify-between items-center hover:bg-gray-50">
                            <span>{c.label}</span>
                            <span className="text-[11px] font-semibold text-gray-400">{c.size}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
                {modelMissing && (
                  <p className="mt-1.5 text-[12px] leading-snug text-red-600">{t.modelRequired}</p>
                )}
                {sizeNote && (
                  <p className={`mt-1.5 text-[12px] leading-snug ${sizeNote.size === 'SUV' ? 'text-amber-700' : 'text-green-700'}`}>
                    {sizeNote.model} {sizeNote.size === 'SUV' ? t.isSuvNote : t.isCarNote}
                  </p>
                )}
              </div>
            )}
          </div>}

          {/* Επισκέπτης: όνομα (το βλέπει το πλυντήριο) */}
          {/* (23/11) Όνομα: ΔΕΝ ζητείται πια — μόνο κινητό + email */}
          {false && needName && (
            <div>
              <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">
                {t.name}
              </p>
              <input
                type="text"
                autoComplete="name"
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder={t.namePh}
                className="w-full bg-white border border-washio-border rounded-[14px] h-[52px] px-4 text-[15px] text-gray-900 placeholder-gray-300 focus:outline-none focus:border-washio-cyan"
              />
            </div>
          )}

          {/* Email */}
          <div>
            <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">
              Email
            </p>
            {isGuest ? (
              <>
                <input
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  value={email}
                  onChange={e => { setEmail(e.target.value.trim()); setOtpStep(false) }}
                  onFocus={() => { mark('email'); funnel('co_email_focus', { locationId }) }}
                  onBlur={checkExistingEmail}
                  placeholder={t.emailPh}
                  className="w-full bg-white border border-washio-border rounded-[14px] h-[52px] px-4 text-[15px] text-gray-900 placeholder-gray-300 focus:outline-none focus:border-washio-cyan"
                />
                {emailChecking ? (
                  <p className="text-[11px] text-washio-cyan-dark mt-1.5 flex items-center gap-1.5">
                    <span className="w-3 h-3 rounded-full border-2 border-washio-cyan border-t-transparent animate-spin" />
                    {t.checkingEmail}
                  </p>
                ) : (
                  <p className="text-[11px] text-gray-400 mt-1.5">{t.guestNote}</p>
                )}
              </>
            ) : (
              <div className="bg-white rounded-[14px] h-[52px] border border-washio-border px-4 flex items-center gap-2.5">
                <Mail size={16} className="text-washio-cyan-dark" />
                <span className="text-[15px] text-gray-900">{email}</span>
              </div>
            )}
          </div>

          {/* Υπάρχων λογαριασμός με αυτό το email → κωδικός εδώ, χωρίς να φύγει από τη σελίδα */}
          {otpStep && (
            <div ref={otpBoxRef} className="bg-washio-cyan-light border-2 border-washio-cyan rounded-[16px] px-4 py-4">
              <p className="text-[16px] font-bold text-washio-navy">✉️ {t.codeTitle}</p>
              <p className="text-[12px] text-gray-600 mt-1 leading-snug">{t.codeSub(email)}</p>
              <input
                type="text"
                inputMode="numeric"
                autoComplete="one-time-code"
                maxLength={8}
                value={otpCode}
                onFocus={() => mark('email_code')}
                onChange={e => { const v = e.target.value.replace(/\D/g, ''); setOtpCode(v); if (v.length === 6) window.setTimeout(() => document.getElementById('ws-otp-verify')?.click(), 0) }}
                autoFocus
                placeholder={t.codePh}
                className="w-full mt-3 bg-white border border-washio-border rounded-[12px] h-[56px] px-4 text-[24px] font-semibold tracking-[8px] text-center text-gray-900 placeholder-gray-300 placeholder:tracking-normal placeholder:text-[14px] focus:outline-none focus:border-washio-cyan"
              />
              {otpError && <p className="text-[12px] text-red-600 mt-1.5">{otpError}</p>}
              <button
                id="ws-otp-verify"
                onClick={handleVerifyCode}
                disabled={otpBusy || otpCode.length < 6}
                className="w-full h-12 mt-2.5 rounded-xl text-white text-[14px] font-semibold disabled:opacity-40"
                style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)' }}
              >
                {otpBusy ? t.confirming : t.codeVerify}
              </button>
              <div className="flex justify-between items-center mt-2.5 text-[13px]">
                <button type="button" onClick={handleResendCode} disabled={otpCooldown > 0} className="font-semibold text-washio-cyan-dark disabled:text-gray-400">
                  {otpResent && otpCooldown > 0 ? t.codeResent : otpCooldown > 0 ? t.codeResendIn(otpCooldown) : t.codeResend}
                </button>
                <button type="button" onClick={() => { setOtpStep(false); setOtpCode(''); setEmail(''); lastCheckedRef.current = '' }} className="text-gray-500 underline">{t.codeChangeEmail}</button>
              </div>
            </div>
          )}

          {/* Phone */}
          <div>
            <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">
              {t.phone}
            </p>
            <input
              type="tel"
              autoComplete="tel"
              value={phone}
              onFocus={() => { mark('phone'); funnel('co_phone_focus', { locationId, meta: { guest: isGuest } }) }}
              onChange={e => setPhone(e.target.value)}
              placeholder="69x xxx xxxx"
              className="w-full bg-white border border-washio-border rounded-[14px] h-[52px] px-4 text-[15px] text-gray-900 placeholder-gray-300 focus:outline-none focus:border-washio-cyan"
            />
            {phone.replace(/\D/g, '').length >= 10 && !phoneValid ? (
              <p className="text-[11px] text-red-600 mt-1.5 leading-snug">{t.phoneInvalid}</p>
            ) : (couponBlock === 'phone' || couponBlock === 'device') && !noCredit && isCreditEligible(total) && walletCredit > 0 ? (
              <p className="text-[11px] text-amber-700 mt-1.5 leading-snug">
                {couponBlock === 'phone' ? t.phoneCouponUsed : t.deviceCouponUsed}
              </p>
            ) : null}
          </div>

          {/* Addons — όχι σε υπηρεσία εύρους (τιμή επιτόπου). Δύο ομάδες: υπηρεσίες / προϊόντα. */}
          {!isRange && addons.length > 0 && (
            <div className="flex flex-col gap-5">
              {([
                { cat: 'service' as const, title: t.addons },
                { cat: 'product' as const, title: t.addonProducts },
              ]).map(group => {
                const items = addons.filter(a => addonMeta(a.name).cat === group.cat)
                if (!items.length) return null
                return (
                  <div key={group.cat}>
                    <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">
                      {group.title}
                    </p>
                    <div className="bg-white rounded-[18px] border border-washio-border overflow-hidden divide-y divide-washio-border/70">
                      {items.map(addon => {
                        const selected = selectedAddons.includes(addon.id)
                        return (
                          <button
                            key={addon.id}
                            onClick={() => toggleAddon(addon.id)}
                            className={`w-full flex items-center gap-3 px-3.5 py-3 text-left transition-colors ${selected ? 'bg-washio-cyan-light' : (addon.orig || addon.kitOffer) ? 'bg-[#FFFBEF] active:bg-[#FFF6DC]' : 'bg-white active:bg-gray-50'}`}
                            style={(addon.orig || addon.kitOffer) ? { boxShadow: 'inset 0 0 0 1.5px rgba(201,162,39,0.45)', borderRadius: 12 } : undefined}
                          >
                            <AddonIcon name={addon.name} selected={selected} />
                            <span className={`flex-1 min-w-0 text-[14px] leading-snug ${selected ? 'text-washio-navy font-semibold' : 'text-washio-navy font-medium'}`}>
                              {translateCatalogName(addon.name, locale)}
                              {addon.note && <span className="block text-[11.5px] font-normal text-gray-500 mt-0.5 truncate">{addon.note}</span>}
                              {(addon.orig || addon.kitOffer) && (
                                <span className="block text-[10.5px] font-bold tracking-wide mt-0.5" style={{ color: '#8A6A0C' }}>
                                  ★ {locale === 'en' ? 'OFFER' : 'ΠΡΟΣΦΟΡΑ'} {addon.promoTag}{addon.promoUntil ? ` · ${locale === 'en' ? 'until' : 'έως'} ${Number(addon.promoUntil.slice(8, 10))}/${Number(addon.promoUntil.slice(5, 7))}` : ''}
                                </span>
                              )}
                            </span>
                            {/* Επιλεγμένο: ✓ + τιμή (όχι «−€4», που διαβαζόταν σαν έκπτωση). */}
                            <span className={`inline-flex items-center gap-1.5 text-[14px] font-bold shrink-0 ${selected ? 'text-washio-cyan-dark' : 'text-washio-navy'}`}>
                              {/* Τιμή 0 → «Δωρεάν» (όχι «+0€») */}
                              {addon.orig && <span className="line-through text-gray-400 font-medium text-[12px]">{eurN(addon.orig)}</span>}
                              {selected
                                ? <><Check size={15} strokeWidth={3} />{addon.price > 0 ? eurN(addon.price) : (locale === 'en' ? 'Free' : 'Δωρεάν')}</>
                                : <>{addon.price > 0 ? `+ ${eurN(addon.price)}` : <span className="text-green-600">{locale === 'en' ? 'Free' : 'Δωρεάν'}</span>}</>}
                            </span>
                          </button>
                        )
                      })}
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* Total breakdown */}
          <div
            className="bg-white rounded-[20px] border border-washio-border px-4"
            style={{ boxShadow: '0 6px 20px rgba(16,24,42,0.06)' }}
          >
            {isRange ? (
              <>
                <div className="flex justify-between items-center py-3.5">
                  <span className="text-[15px] font-bold text-washio-navy">{t.estimateRange}</span>
                  <span className="text-[22px] font-bold tracking-tight text-washio-cyan-dark">
                    {locale === 'en' ? 'from' : 'από'} {rangeMin.toFixed(0)} €
                  </span>
                </div>
                <p className="text-[11px] text-gray-400 pb-3 leading-snug">{t.estimateNote}</p>
              </>
            ) : (
              <>
                {giftLabel(service.id, locale) && (
                  <div className="flex justify-between items-center py-2.5 border-b border-washio-border">
                    <span className="text-[13px] font-semibold text-green-700">🎁 {giftLabel(service.id, locale)}</span>
                    <span className="text-[13px] font-bold text-green-700">{locale === 'en' ? 'FREE' : 'ΔΩΡΟ'}</span>
                  </div>
                )}
                <div className="flex justify-between items-center py-3 border-b border-washio-border">
                  <span className="text-[13px] text-gray-500">{translateCatalogName(service.name, locale)}</span>
                  <span className="text-[14px] font-medium text-gray-900">
                    {!rangeFixed && listPrice > servicePrice && <span className="line-through text-gray-400 mr-1.5 text-[12px]">{eur2(listPrice)}</span>}
                    {eur2(servicePrice)}{rangeFixed && <span className="ml-1 text-[11px] font-semibold text-washio-cyan-dark">{locale === 'en' ? 'offer' : 'προσφορά'}</span>}
                  </span>
                </div>
                {selectedAddons.length > 0 && (
                  <div className="flex justify-between items-center py-3 border-b border-washio-border">
                    <span className="text-[13px] text-gray-500">{t.addonsShort}</span>
                    <span className="text-[14px] font-medium text-gray-900">{eur2(addonTotal)}</span>
                  </div>
                )}
                {previewCredit > 0 && (
                  <div className="flex justify-between items-center py-3 border-b border-washio-border">
                    <span className="text-[13px] font-semibold text-green-600">{loyaltyNow ? t.clubReward : t.couponCard}{!loyaltyNow && (() => { const ex = couponExpiryLabel(couponInfo.expiresAt, locale); return ex ? <span className={`ml-1 text-[11px] font-semibold ${ex.urgent ? 'text-red-600' : 'text-gray-400'}`}>· {ex.text}</span> : null })()}</span>
                    <span className="text-[14px] font-semibold text-green-600">−{eur2(previewCredit)}</span>
                  </div>
                )}
                {bioCardOnlyCredit && payMethod === 'venue' && (loyaltyNow || couponPreview > 0) && (
                  <button type="button" onClick={() => { setPayMethod('card'); selectionHaptic() }}
                    className="w-full text-left text-[12px] font-semibold text-green-700 bg-green-50 border border-green-200 rounded-lg px-3 py-2 my-2.5 leading-snug">
                    {t.couponCardOnly(eur2(loyaltyNow ? Math.min(loyalty!.amount, total) : couponPreview))} <span className="underline">{t.useCard}</span>
                  </button>
                )}
                <AppCouponHint show={!channelOk && couponWouldApply > 0} src="checkout" locale={locale} amount={couponWouldApply} />
                {couponExcludedHere && (
                  <p className="text-[12px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-3 py-2 my-2.5 leading-snug">{locale === 'en' ? NO_COUPON_NOTICE.en : NO_COUPON_NOTICE.el}</p>
                )}
                {/* Κάρτα: το τέλος υπηρεσίας φαίνεται ξεκάθαρα ΜΕΣΑ στο σύνολο */}
                {payMethod === 'card' && cardBonus > 0 && (
                  <div className="flex justify-between items-center py-3 border-b border-washio-border">
                    <span className="text-[13px] text-green-700 font-medium">{locale === 'en' ? 'Card payment discount' : 'Έκπτωση πληρωμής με κάρτα'}</span>
                    <span className="text-[14px] font-semibold text-green-700">−{eur2(cardBonus)}</span>
                  </div>
                )}
                {payMethod === 'card' && serviceFee > 0 && (
                  <div className="flex justify-between items-center py-3 border-b border-washio-border">
                    <span className="text-[13px] text-gray-500">{t.serviceFee}</span>
                    <span className="text-[14px] font-medium text-gray-900">{eur2(serviceFee)}</span>
                  </div>
                )}
                <div className="flex justify-between items-center py-3.5">
                  <span className="text-[15px] font-bold text-washio-navy">{previewCredit > 0 ? t.totalWithCoupon : t.total}</span>
                  <span className="text-[22px] font-bold tracking-tight text-washio-cyan-dark">{eur2(total - previewCredit + (payMethod === 'card' ? cardFee : 0))}</span>
                </div>
                {previewCredit > 0 && (
                  <p className="text-[11px] text-gray-400 -mt-2 pb-3 leading-snug">{bioCardOnlyCredit ? (locale === 'en' ? 'For deep cleaning the discount applies only when paying by card.' : 'Στον βιολογικό η έκπτωση ισχύει μόνο με πληρωμή με κάρτα.') : loyaltyNow ? t.clubNote : t.couponNote(total.toFixed(2))}</p>
                )}
                {!loyaltyNow && loyalty && !isGuest && (
                  <div className="flex items-center gap-2 pb-3">
                    <div className="flex gap-0.5">
                      {Array.from({ length: loyalty.need }).map((_, i) => (
                        <Droplet key={i} size={14} strokeWidth={2} className={i < loyalty.drops ? 'text-washio-cyan fill-washio-cyan' : 'text-gray-300'} />
                      ))}
                    </div>
                    <span className="text-[11px] text-gray-500">{t.clubProgress(loyalty.drops, loyalty.need, loyalty.amount)}</span>
                  </div>
                )}
              </>
            )}
          </div>

          {payMethod === 'deposit' && depositAmt > 0 && (
            <div className="mt-3 mb-2 rounded-[14px] bg-washio-cyan-light/60 border border-washio-border px-3.5 py-2.5">
              <div className="flex justify-between items-center text-[13px] font-bold text-washio-navy">
                <span>🔒 {locale === 'en' ? 'Deposit now' : 'Προκαταβολή τώρα'}</span><span>{eur2(depositAmt)}</span>
              </div>
              <div className="flex justify-between items-center text-[12px] text-gray-500 mt-1">
                <span>{locale === 'en' ? 'Pay at the car wash' : 'Υπόλοιπο στο πλυντήριο'}</span>
                <span>{isRange ? (locale === 'en' ? 'final price − deposit' : 'τελική τιμή − προκαταβολή') : eur2(depositRest)}</span>
              </div>
            </div>
          )}
          <p className="text-[11px] text-gray-400 text-center">
            {payMethod === 'deposit'
              ? (locale === 'en' ? 'Free cancellation up to 24 hours before — the deposit is refunded automatically.' : 'Δωρεάν ακύρωση έως 24 ώρες πριν — η προκαταβολή επιστρέφεται αυτόματα.')
              : payMethod === 'venue' ? t.freeCancelVenue : t.freeCancel}
          </p>

          {/* ── Έχει ήδη ραντεβού εδώ → «Μετέφερέ το σε αυτή την ώρα» (όχι νέα κράτηση + ακύρωση) ── */}
          {showMove && existingBk && (
            <div className="mt-5 rounded-[16px] border-[1.5px] border-[#078EAD] bg-washio-cyan-light/40 px-3.5 py-3">
              <p className="text-[14px] font-bold text-washio-navy">🔁 Έχεις ήδη ραντεβού εδώ</p>
              <p className="text-[13px] text-gray-600 mt-0.5">
                {(() => { const d0 = new Date(existingBk.slot_date + 'T12:00:00'); return `${WEEKDAYS[locale][d0.getDay()]} ${d0.getDate()} ${MONTHS_SHORT[locale][d0.getMonth()]}, ${String(existingBk.slot_start_time).slice(0, 5)}` })()}
                {' '}· {existingBk.booking_ref}. Θες να το μεταφέρεις σε <b>{fullFormattedDate}, {slotTime.slice(0, 5)}</b>;
              </p>
              <button type="button" onClick={moveExisting} disabled={moveBusy}
                className="mt-2.5 w-full h-11 rounded-xl text-[14px] font-semibold text-white disabled:opacity-50" style={{ background: '#10182A' }}>
                {moveBusy ? t.confirming : 'Μετέφερε το ραντεβού μου εδώ'}
              </button>
              <button type="button" onClick={() => setMoveDismissed(true)} className="mt-1.5 w-full text-[12px] font-medium text-gray-500">
                Όχι, θέλω ακόμα μία κράτηση
              </button>
            </div>
          )}

          {/* ── Πακέτο: «Από το πακέτο σου» (έχει) ή πρόταση αγοράς (δεν έχει) ── */}
          {!isRange && packInfo && packInfo.owned.length > 0 && (
            <div className="mt-5">
              {packInfo.owned.map(o => {
                const ok = !o.reason && selectedAddons.length === 0
                const active = ok && usePackId === o.id
                return (
                  <button key={o.id} type="button" disabled={!ok}
                    onClick={() => { setUsePackId(active ? null : o.id); if (!active && showPayment) { setShowPayment(false); setClientSecret('') } selectionHaptic() }}
                    className={`w-full text-left rounded-[16px] border px-3.5 py-3 mb-2 relative ${active ? 'border-[#0F7A5C]' : 'border-washio-border bg-white'} ${ok ? '' : 'opacity-70'}`}
                    style={active ? { background: '#E7F6EF', boxShadow: '0 0 0 1.5px #0F7A5C inset' } : undefined}>
                    <span className={`absolute top-3 right-3 w-[18px] h-[18px] rounded-full border flex items-center justify-center ${active ? 'border-[#0F7A5C] bg-[#0F7A5C]' : 'border-gray-300 bg-white'}`}>
                      {active && <Check size={11} strokeWidth={3} className="text-white" />}
                    </span>
                    <p className="text-[14px] font-bold text-washio-navy">{ok ? '🎟 Από το πακέτο σου' : '🎟 Πληρωμή με πακέτο · μη διαθέσιμη'}</p>
                    <p className="text-[12px] text-gray-600 mt-0.5">{o.name} · έμειναν {o.available}{o.days ? ` · ${o.days}` : ''}</p>
                    {ok && o.upgrade && <p className="text-[12px] mt-0.5 font-semibold text-washio-navy">Το ραντεβού γίνεται {packInfo.offers.find(x => x.serviceId === o.serviceId)?.serviceName || 'η υπηρεσία του πακέτου'}.</p>}
                    {!ok && <p className="text-[12px] mt-1 font-medium text-amber-700">{o.reason || 'Τα πρόσθετα δεν περιλαμβάνονται στο πακέτο. Βγάλε τα πρόσθετα για να κλείσεις από το πακέτο.'}</p>}
                    {active && <p className="text-[12px] mt-1 font-semibold" style={{ color: '#0F7A5C' }}>{(o.due || 0) > 0 ? `Το δώρο καλύπτει τα 15€. Πληρώνεις μόνο τη διαφορά ${eur2(o.due || 0)} στο πλυντήριο.` : 'Δεν πληρώνεις τίποτα, ούτε στο πλυντήριο.'}</p>}
                    {!active && ok && (o.due || 0) > 0 && <p className="text-[12px] mt-0.5 text-gray-600">Διαφορά {eur2(o.due || 0)} στο πλυντήριο</p>}
                  </button>
                )
              })}
            </div>
          )}
          {packOffer && (() => {
            // Τύπου WashBoost/Wolt+: η έκπτωση φαίνεται ΤΩΡΑ, σε αυτό το πλύσιμο. Ένα πάτημα = επιλογή.
            const shown = buyPack || packOffer
            const off = Math.max(0, shown.single > 0 ? shown.single - shown.perWash : shown.save / shown.washes)
            const on = !!buyPack
            const choices = (packInfo?.offers || []).filter(o => o.fitsDate)
            return (
              <div className="mt-5">
                <button type="button" onClick={() => { setBuyPackId(on ? null : packOffer.id); selectionHaptic() }}
                  className="w-full text-left rounded-[16px] border px-3.5 py-3 relative transition-all"
                  style={on ? { background: '#E7F6EF', borderColor: '#0F7A5C', boxShadow: '0 0 0 1.5px #0F7A5C inset' } : { background: '#fff', borderColor: '#0F7A5C', borderStyle: 'dashed' }}>
                  <span className={`absolute top-3 right-3 w-[20px] h-[20px] rounded-full border flex items-center justify-center ${on ? 'border-[#0F7A5C] bg-[#0F7A5C]' : 'border-gray-300 bg-white'}`}>
                    {on && <Check size={12} strokeWidth={3} className="text-white" />}
                  </span>
                  {shown.upgrade ? (<>
                    <p className="text-[15px] font-bold pr-7" style={{ color: '#0F7A5C' }}>🎟 Με πακέτο, {shown.serviceName} {eur2(shown.perWash)}</p>
                    <p className="text-[13px] font-semibold text-washio-navy mt-0.5">{shown.perWash > (shown.fromPrice || 0)
                      ? `Μόνο ${eur2(shown.perWash - (shown.fromPrice || 0))} παραπάνω από το ${shown.fromName} που διάλεξες`
                      : `Πλήρες πλύσιμο φθηνότερα από το ${shown.fromName} που διάλεξες (−${eur2((shown.fromPrice || 0) - shown.perWash)})`}{shown.days ? ` · ${shown.days}` : ''}</p>
                  </>) : (<>
                    <p className="text-[15px] font-bold pr-7" style={{ color: '#0F7A5C' }}>🎟 Εξοικονόμησε {eur2(shown.save)} τώρα</p>
                    <p className="text-[13px] font-semibold text-washio-navy mt-0.5">−{eur2(off)} σε αυτό το πλύσιμο και στα {shown.washes - 1} επόμενα{shown.days ? ` (${shown.days})` : ''}</p>
                  </>)}
                  <p className="text-[12px] text-gray-500 mt-1">
                    {shown.name} · {eur2(shown.price)} · ισχύει για {Math.round(shown.validDays / 30)} μήνες{shown.days ? ` · ${shown.days}` : ''} · και για τα άλλα αυτοκίνητά σου
                  </p>
                </button>
                {on && choices.length > 1 && (
                  <div className="flex gap-1.5 mt-2 overflow-x-auto">
                    {choices.map(o => (
                      <button key={o.id} type="button" onClick={() => { setBuyPackId(o.id); selectionHaptic() }}
                        className={`shrink-0 rounded-full px-3 h-8 text-[12px] font-semibold border ${buyPack?.id === o.id ? 'bg-[#0F7A5C] border-[#0F7A5C] text-white' : 'bg-white border-washio-border text-washio-navy'}`}>
                        {o.washes}{o.days ? ` ${o.days}` : ''} · {eur2(o.price)}
                      </button>
                    ))}
                  </div>
                )}
                {on && (
                  <p className="text-[11.5px] text-gray-500 mt-2 leading-snug">
                    Πληρώνεις τώρα {eur2(shown.price)} με κάρτα. Αυτό το ραντεβού {shown.upgrade ? `γίνεται ${shown.serviceName} και ` : ''}είναι το 1ο πλύσιμο. Τα υπόλοιπα {shown.washes - 1} τα κλείνεις από την εφαρμογή και στο πλυντήριο δεν πληρώνεις τίποτα.
                  </p>
                )}
              </div>
            )
          })()}

          {/* Τρόπος πληρωμής — καθαρή επιλογή: στο πλυντήριο ή κάρτα */}
          {/* Μένει ορατό και όταν είναι ανοιχτή η φόρμα κάρτας → αλλαγή σε «Στο πλυντήριο» με ένα πάτημα. */}
          {(!isRange || isBioDeposit) && !packActive && !buyPack && (
            <div className="mt-5">
              <p className="text-[11px] font-bold text-washio-navy/70 tracking-[1.4px] uppercase mb-2">{t.payMethod}</p>
              <div className="grid grid-cols-2 gap-2.5">
                {(isBioDeposit
                  ? ([
                    ['deposit', '🔒', locale === 'en' ? `Lock with ${eur2(depositAmt)}` : `Κλείδωσε με ${eur2(depositAmt)}`, locale === 'en' ? 'Rest at the car wash' : 'Υπόλοιπο στο πλυντήριο'] as const,
                    ...(isRange ? [] : [['card', '💳', locale === 'en' ? 'Card · full amount' : 'Κάρτα · όλο το ποσό', t.payByCardSub] as const]),
                  ])
                  : ([
                    ['venue', '💵', t.payAtVenue, t.payAtVenueSub] as const,
                    ['card', '💳', t.payByCard, t.payByCardSub] as const,
                  ])).map(([key, icon, label, sub]) => {
                  const active = payMethod === key
                  const locked = cardOnly && key === 'venue'
                  return (
                    <button
                      key={key}
                      type="button"
                      disabled={locked} aria-disabled={locked}
                      onClick={() => { if (locked) return; pickPayMethod(key); selectionHaptic() }}
                      className={`relative text-left rounded-[16px] border px-3.5 py-3 transition-all ${
                        active ? 'border-[#078EAD] bg-washio-cyan-light/60' : 'border-washio-border bg-white'
                      }`}
                      style={active ? { boxShadow: '0 0 0 1.5px #078EAD inset' } : undefined}
                    >
                      <span className={`absolute top-3 right-3 w-[18px] h-[18px] rounded-full border flex items-center justify-center ${
                        active ? 'border-[#078EAD] bg-[#078EAD]' : 'border-gray-300 bg-white'
                      }`}>
                        {active && <Check size={11} strokeWidth={3} className="text-white" />}
                      </span>
                      {false && key === 'card' && couponPreview > 0 && (
                        <span className="absolute -top-2.5 left-3 px-2 py-0.5 rounded-full bg-green-600 text-white text-[11px] font-bold shadow-sm">{t.cardBadge(eur2(couponPreview))}</span>
                      )}
                      <span className="text-[18px] leading-none">{icon}</span>
                      <p className="text-[14px] font-bold text-washio-navy mt-1.5">{label}</p>
                      <p className="text-[11px] text-gray-500 mt-0.5">{locked ? (locale === 'en' ? 'Not available' : 'Μη διαθέσιμο') : sub}</p>
                      {key === 'card' && cardBonus > 0 && (
                        <p className="mt-1.5 text-[12px] font-bold text-green-700"><span className="inline-block px-1.5 py-0.5 rounded-md bg-green-100 mr-1">−{eur2(cardBonus)}</span>{eur2(total - previewCredit + cardFee)}</p>
                      )}
                      {false && couponPreview > 0 && (
                        key === 'card' ? (
                          <p className="mt-1.5 text-[12px] font-bold text-green-700">
                            <span className="inline-block px-1.5 py-0.5 rounded-md bg-green-100 mr-1">−{eur2(couponPreview)}</span>
                            {eur2(total - couponPreview + serviceFee)} <span className="font-medium text-green-700/80">{t.withCoupon}</span>
                          </p>
                        ) : (
                          <p className="mt-1.5 text-[12px] font-semibold text-gray-500">{eur2(total)} · {t.noCouponCash}</p>
                        )
                      )}
                    </button>
                  )
                })}
              </div>
              {cardOnly && (
                <p className="mt-2 text-[12px] text-gray-600 leading-snug">
                  {locale === 'en' ? 'You missed a previous appointment, so bookings are by card only.' : 'Σε προηγούμενο ραντεβού δεν ήρθες, οπότε οι κρατήσεις γίνονται μόνο με κάρτα.'}
                </p>
              )}
            </div>
          )}
          </div>
        </div>

        {/* Επιβεβαίωση κινητού (πρώτη κράτηση με μετρητά) — κωδικός SMS */}
        {phoneCode && (
          <div className="fixed inset-0 z-[85] flex items-end justify-center bg-black/40" onClick={() => setPhoneCode(null)}>
            <div className="w-full max-w-md rounded-t-[24px] bg-white px-5 pt-5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }} onClick={e => e.stopPropagation()}>
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-gray-200" />
              <p className="text-[28px] leading-none">📱</p>
              <h3 className="mt-2 text-[18px] font-bold text-washio-navy">Επιβεβαίωσε το κινητό σου</h3>
              <p className="mt-1.5 text-[14px] leading-snug text-gray-600">
                Στείλαμε κωδικό 6 ψηφίων με SMS{phoneCode.masked ? <> στο <b>{phoneCode.masked}</b></> : ''}. Γράψ’ τον για να κλείσει το ραντεβού σου.
              </p>
              <input value={pcValue} onChange={e => { setPcValue(e.target.value.replace(/\D/g, '').slice(0, 6)); setPcErr('') }}
                onKeyDown={e => { if (e.key === 'Enter') void verifyPhoneCode() }}
                inputMode="numeric" autoComplete="one-time-code" placeholder="••••••" autoFocus onFocus={() => mark('sms_code')}
                className="mt-4 w-full rounded-2xl border border-gray-200 px-4 py-3.5 text-center text-[24px] font-bold tracking-[10px] text-washio-navy outline-none focus:border-[#19A8C7]" />
              {pcErr && <p className="mt-2 text-[13px] text-red-600">{pcErr}</p>}
              <button onClick={() => void verifyPhoneCode()} disabled={pcBusy || pcValue.length !== 6}
                className="mt-4 w-full rounded-2xl text-white text-[15px] font-semibold disabled:opacity-50" style={{ height: 52, background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)' }}>
                {pcBusy ? '…' : 'Επιβεβαίωση και κράτηση'}
              </button>
              <div className="mt-2 flex items-center justify-between">
                <button onClick={() => { if (pcCooldown <= 0) void sendPhoneCode() }} disabled={pcCooldown > 0}
                  className="h-11 text-[13px] font-semibold text-[#078EAD] disabled:text-gray-400">
                  {pcCooldown > 0 ? `Ξαναστείλε σε ${pcCooldown}''` : 'Ξαναστείλε κωδικό'}
                </button>
                <button onClick={() => setPhoneCode(null)} className="h-11 text-[13px] font-medium text-gray-500">Άλλαξε κινητό</button>
              </div>
              <p className="mt-1 text-[11.5px] text-gray-400">Μόνο την πρώτη φορά. Προστατεύει τα πλυντήρια από ψεύτικες κρατήσεις.</p>
            </div>
          </div>
        )}

        {/* Υπενθύμιση φαρμακείου (νόμος 1/1/2027) — ένα κλικ = μπαίνει στο καλάθι, συνεχίζει με το νέο ποσό. */}
        {kitModal && firstAid && (
          <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/40" onClick={() => kitAnswer(false)}>
            <div className="w-full max-w-md rounded-t-[24px] bg-white px-5 pt-5" style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 20px)' }} onClick={e => e.stopPropagation()}>
              <div className="mx-auto mb-4 h-1 w-10 rounded-full bg-gray-200" />
              <p className="text-[28px] leading-none">🩹</p>
              <h3 className="mt-2 text-[18px] font-bold text-washio-navy">Έχεις το νέο φαρμακείο αυτοκινήτου;</h3>
              <p className="mt-1.5 text-[14px] leading-snug text-gray-600">
                Από <b>1/1/2027</b> το νέο φαρμακείο (16 είδη) είναι υποχρεωτικό σε κάθε αυτοκίνητο. Πάρ’ το μαζί με το πλύσιμο. Σου το δίνουν στο πλυντήριο.
              </p>
              <div className="mt-3 flex items-center justify-between rounded-2xl border px-3.5 py-3"
                style={firstAid.kitOffer ? { background: '#FFFBEF', borderColor: 'rgba(201,162,39,0.45)' } : { borderColor: '#E5EAF0' }}>
                <span className="text-[14px] font-semibold text-washio-navy">
                  {firstAid.name}
                  {firstAid.kitOffer && <span className="block text-[10.5px] font-bold tracking-wide mt-0.5" style={{ color: '#8A6A0C' }}>★ ΠΡΟΣΦΟΡΑ ΕΩΣ 31/12</span>}
                </span>
                <span className="text-[16px] font-bold text-washio-navy">{eur2(firstAid.price)}</span>
              </div>
              <button onClick={() => kitAnswer(true)}
                className="mt-4 w-full h-13 rounded-2xl text-white text-[15px] font-semibold" style={{ height: 52, background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)' }}>
                Πρόσθεσέ το · +{eur2(firstAid.price)}
              </button>
              <button onClick={() => kitAnswer(false)} className="mt-2 w-full h-11 text-[14px] font-medium text-gray-500">Όχι, ευχαριστώ</button>
            </div>
          </div>
        )}

        {/* Payment */}
        {showPayment && clientSecret && !packActive ? (
          <>
          <div ref={paymentAnchorRef} className="scroll-mt-4" />
          <Elements stripe={stripePromise} options={{
            // DEFERRED: mode/amount/currency ΑΝΤΙ για clientSecret. Το clientSecret
            // δίνεται μόνο στο confirmPayment. (Το hybrid clientSecret+submit έσκαγε.)
            mode: 'payment',
            amount: Math.round((buyPack ? buyPack.price : cardTotal) * 100),
            currency: 'eur',
            paymentMethodTypes: ['card'], // ίδιο με το PaymentIntent (κάρτα + wallets)
            ...(customerSessionClientSecret ? { customerSessionClientSecret } : {}),
            locale,
            appearance: {
              theme: 'stripe',
              // 16px: κάτω από αυτό το iOS Safari/WebView κάνει auto-zoom στο
              // πεδίο κάρτας (και το user-scalable=no αγνοείται) → κολλάει zoomed.
              variables: { colorPrimary: '#078EAD', colorText: '#10182A', borderRadius: '12px', fontSizeBase: '16px' }
            }
          }}>
            <CheckoutForm
              total={buyPack ? buyPack.price : payMethod === 'deposit' ? depositAmt : cardTotal} baseTotal={payMethod === 'deposit' && isRange ? depositBase : total} appliedCredit={buyPack || payMethod === 'deposit' ? 0 : appliedCredit} packBuy={!!buyPack} onPayStart={buyPack ? undefined : trackCardStart} email={email} phone={phone} service={buyPack?.upgrade && buyPack.serviceName ? { ...service, name: buyPack.serviceName } : service}
              formattedDate={formattedDate} slotTime={slotTime}
              clientSecret={clientSecret} plate={plate} bookingRef={bookingRef} serviceFee={payMethod === 'deposit' ? 0 : serviceFee}
              dateIso={dateStr} durMin={Number(service.duration_minutes) || 60} locId={String(locationId || '')} cc={checkinCc} veh={vehicleType}
              deposit={payMethod === 'deposit' && !buyPack ? depositAmt : 0} rangeText={payMethod === 'deposit' && isRange ? `${rangeMin.toFixed(0)}–${rangeMax.toFixed(0)}` : ''}
            />
          </Elements>

          </>
        ) : (
          <div
            className="fixed bottom-0 left-1/2 -translate-x-1/2 w-full max-w-md px-5 pt-3.5 pb-8"
            style={{
              background: 'linear-gradient(180deg, rgba(247,250,252,0) 0%, #F7FAFC 28%)',
              paddingBottom: 'calc(env(safe-area-inset-bottom) + 28px)',
            }}
          >
            {!canProceed ? (
              <div onClick={() => { trk.current.blocked++; mark('blocked'); funnel('checkout_blocked', { locationId, meta: { reason: blockReason, guest: isGuest, phoneLen: phone.replace(/\D/g, '').length, emailOk } }); if (otpStep) otpBoxRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' }) }}
                className="w-full h-14 bg-gray-100 text-gray-400 text-[14px] font-medium rounded-xl flex items-center justify-center">
                {blockReason}
              </div>
            ) : isRange && !isBioDeposit ? (
              <button
                onClick={handleCashBooking}
                disabled={cashLoading}
                className="w-full h-14 rounded-2xl text-white text-[15px] font-semibold tracking-tight flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition-transform" style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)', boxShadow: '0 10px 24px rgba(25,168,199,0.35)' }}
              >
                {cashLoading ? t.confirming : t.bookCash}
              </button>
            ) : (
              // «Κλείσε τώρα, πλήρωσε εκεί»: κύρια επιλογή = πληρωμή στο πλυντήριο (με κουπόνι).
              // Η κάρτα μένει ως δεύτερη επιλογή (link κάτω από το κουμπί).
              <button
                onClick={packActive ? handlePackBooking : buyPack ? handleProceedToPayment : payMethod === 'venue' ? () => withKit('cash') : () => withKit('card')}
                disabled={cashLoading || vivaLoading || packBusy}
                className="w-full h-14 rounded-2xl text-white text-[15px] font-semibold tracking-tight flex items-center justify-center gap-2 disabled:opacity-50 active:scale-[0.99] transition-transform" style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)', boxShadow: '0 10px 24px rgba(25,168,199,0.35)' }}
              >
                {cashLoading || vivaLoading || packBusy ? t.confirming : packActive ? (
                  <span>🎟 Κλείσε με το πακέτο</span>
                ) : buyPack ? (
                  <>
                    <span>🎟 Πάρε το πακέτο</span>
                    <span className="w-px h-4 bg-white/25" />
                    <span>{eur2(buyPack.price)}</span>
                  </>
                ) : (
                  <>
                    <span>{payMethod === 'deposit' ? (locale === 'en' ? '🔒 Lock with deposit' : '🔒 Κλείδωσε με προκαταβολή') : payMethod === 'venue' ? t.bookPayThere : t.continueCard}</span>
                    <span className="w-px h-4 bg-white/25" />
                    <span>{eur2(payMethod === 'deposit' ? depositAmt : payMethod === "venue" ? total - previewCredit : total - previewCredit + cardFee)}</span>
                  </>
                )}
              </button>
            )}
            <div className="flex items-center justify-center gap-1.5 mt-3">
              {isRange && !isBioDeposit ? (
                <p className="text-[11px] font-medium text-gray-400 text-center">{t.cashOnlyHint}</p>
              ) : payMethod === 'venue' && canProceed ? (
                <p className="text-[11px] font-medium text-gray-400 text-center">{t.payThereHint}</p>
              ) : (
                <>
                  <Lock size={12} className="text-gray-400" strokeWidth={1.6} />
                  <p className="text-[11px] font-medium text-gray-400">{cardProvider === 'viva' ? t.securePaymentViva : t.securePayment}</p>
                </>
              )}
            </div>
          </div>
        )}

      </div>
    </main>
  )
}

export default function BookingPage() {
  return (
    <Suspense fallback={<main className="min-h-screen bg-gray-50 flex items-center justify-center"><WashioLoader /></main>}>
      <BookingPageContent />
    </Suspense>
  )
}