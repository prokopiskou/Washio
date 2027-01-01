'use client'

import { useState, useEffect, useRef } from 'react'
import { SUPPORT_PHONE, SUPPORT_PHONE_LABEL } from '@/lib/support'
import { useRouter, useParams } from 'next/navigation'
import { createClient } from '@/lib/supabase/client'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'
import { ChevronLeft, MapPin, Calendar, Clock, Car, CreditCard, AlertTriangle, X, ChevronRight, ExternalLink, CalendarClock, Droplet, Star, RotateCw } from 'lucide-react'
import { useT, useLocale } from '@/lib/i18n'
import { funnel } from '@/lib/funnel'
import { translateCatalogName } from '@/lib/catalog-i18n'
import { WashioLoader } from '@/components/WashioLoader'
import { CheckinQR, cachedQr, storeQr } from '@/components/CheckinQR'
import { AddToCalendar } from '@/components/AddToCalendar'
import { AddToWallet } from '@/components/AddToWallet'
import { PushReminderButton } from '@/components/PushReminderPrompt'
import { openDirections, directionsWebUrl } from '@/lib/open-directions'
import { INACTIVE_STATUS_FILTER } from '@/lib/slots'
import { ymdFromLocalDate, weekdayMon1FromYmd, athensToday, athensMinutesOfDay } from '@/lib/time'
import { computeSlots, toMinutes, type HoursException, type OccupancyBooking } from '@/lib/availability'
import { rangeLabel, RANGE_SVC_COLS, type RangeSvc } from '@/lib/range-price'

const T = {
  el: {
    confirmed: 'Επερχόμενη', completed: 'Ολοκληρώθηκε', cancelled: 'Ακυρώθηκε', pending: 'Εκκρεμεί',
    loading: 'Φόρτωση...',
    notFound: 'Η κράτηση δεν βρέθηκε.', back: 'Επιστροφή',
    booking: 'Κράτηση', bookingRef: 'Κωδικός κράτησης', map: 'Χάρτης',
    qrTitle: 'Δείξε το στο πλυντήριο', qrSub: 'Σκανάρεται όταν φτάσεις — και είσαι έτοιμος.',
    date: 'Ημερομηνία', time: 'Ώρα', service: 'Υπηρεσία', plate: 'Πινακίδα', total: 'Σύνολο',
    changeDate: 'Αλλαγή ώρας/μέρας', cancelBooking: 'Ακύρωση κράτησης',
    reason1: 'Άλλαξαν τα σχέδιά μου',
    reason2: 'Βρήκα φθηνότερη επιλογή',
    reason3: 'Δεν είμαι σίγουρος για την ώρα',
    reason4: 'Λάθος κράτηση',
    reason5: 'Άλλος λόγος',
    reasonWasher: 'Το πλυντήριο ήταν κλειστό / δεν με εξυπηρέτησε',
    lateSaveTitle: 'Αργείς; Μη χάσεις την κράτηση',
    lateSaveSub: 'Μετάφερέ την σε άλλη ώρα σήμερα ή άλλη μέρα — χωρίς χρέωση, με ένα πάτημα.',
    reasonReviews: 'Δεν με έπεισαν οι κριτικές',
    saveTitle: 'Άλλαξε ώρα αντί να ακυρώσεις',
    saveSub: 'Κράτα την κράτησή σου και διάλεξε άλλη μέρα ή ώρα. Χωρίς χρέωση.',
    saveBtn: 'Αλλαγή ώρας/μέρας',
    commentsRequired: 'Πες μας τον λόγο (υποχρεωτικό)',
    cancelNotPossible: 'Δεν είναι δυνατή η ακύρωση',
    cancelNotPossibleSub1: 'Δεν επιτρέπεται ακύρωση για κρατήσεις που ξεκινούν τις επόμενες ',
    hours2: '2 ώρες', cancelStarted: 'Η ώρα του ραντεβού έχει περάσει.',
    cancelNotPossibleSub2: '.',
    supportNote1: 'Για οποιοδήποτε άλλο θέμα, επικοινώνησε με το support στο ',
    understood: 'Κατάλαβα',
    changeNotPossible: 'Δεν είναι δυνατή η αλλαγή',
    changeNotPossibleSub1: 'Δεν επιτρέπεται αλλαγή ημερομηνίας για κρατήσεις που ξεκινούν τις επόμενες ',
    reschedulePick: 'Επίλεξε νέα ημερομηνία και ώρα.',
    availableTimes: 'Διαθέσιμες ώρες',
    noSlots: 'Δεν υπάρχουν διαθέσιμες ώρες αυτή τη μέρα.',
    cancelBtn: 'Άκυρο', change: 'Αλλαγή', changing: 'Αλλαγή...',
    whyCancel: 'Γιατί ακυρώνεις;', whyCancelSub: 'Η απάντησή σου μας βοηθάει να βελτιωθούμε.',
    comments: 'Σχόλια (προαιρετικό)', tellMore: 'Πες μας περισσότερα...',
    backBtn: 'Πίσω', continue: 'Συνέχεια',
    sure: 'Είσαι σίγουρος;',
    importantLabel: 'Σημαντικό:',
    trackNote: ' Παρακολουθούμε τη συμπεριφορά ακυρώσεων. Συχνές ακυρώσεις μπορεί να οδηγήσουν σε:',
    consequence1: 'Περιορισμό κρατήσεων στο σημείο',
    consequence2: 'Προσωρινή αναστολή λογαριασμού',
    consequence3: 'Μη επιστροφή χρημάτων σε επόμενες ακυρώσεις',
    acknowledge: 'Κατανοώ ότι οι συχνές ακυρώσεις μπορούν να επηρεάσουν τον λογαριασμό μου και αποδέχομαι τους όρους ακύρωσης.',
    finalConfirm: 'Τελική επιβεβαίωση',
    finalConfirmSub1: 'Πάτα ', finalConfirmSub2: ' για να ολοκληρωθεί η ακύρωση.',
    refundNote1: '• Η επιστροφή χρημάτων θα γίνει εντός ', refundDays: '5-7 εργάσιμων ημερών',
    cashCancelNote: '• Δεν υπάρχει χρέωση — η κράτηση απλώς ακυρώνεται',
    refundNote2: '• Θα λάβεις email επιβεβαίωσης',
    refundNote3: '• Η ενέργεια είναι μη αναστρέψιμη',
    keepIt: 'Όχι, κράτα την', yesCancel: 'Ναι, ακύρωσε', cancelling: 'Ακύρωση...',
    rateTitle: 'Βαθμολόγησε την εμπειρία σου',
    rateComment: 'Πώς ήταν το πλύσιμο; Τι σου άρεσε;', rateExpLabel: 'Γράψε την εμπειρία σου', rateNameNote: 'Η κριτική εμφανίζεται με το μικρό σου όνομα και το αρχικό του επωνύμου.',
    rateSubmit: 'Υποβολή',
    rateSubmitting: 'Υποβολή...',
    rateThanks: 'Ευχαριστούμε!',
    rateAlready: 'Έχεις ήδη βαθμολογήσει',
    rateYours: 'Η κριτική σου', rateEdit: 'Αλλαγή κριτικής',
    bookAgain: 'Κλείσε ραντεβού ξανά',
  },
  en: {
    confirmed: 'Upcoming', completed: 'Completed', cancelled: 'Cancelled', pending: 'Pending',
    loading: 'Loading...',
    notFound: 'Booking not found.', back: 'Back',
    booking: 'Booking', bookingRef: 'Booking reference', map: 'Map',
    qrTitle: 'Show this at the car wash', qrSub: 'They scan it when you arrive — that’s it.',
    date: 'Date', time: 'Time', service: 'Service', plate: 'Plate', total: 'Total',
    changeDate: 'Change time/day', cancelBooking: 'Cancel booking',
    reason1: 'My plans changed',
    reason2: 'I found a cheaper option',
    reason3: "I'm not sure about the time",
    reason4: 'Wrong booking',
    reason5: 'Other reason',
    reasonWasher: 'The car wash was closed / couldn\'t serve me',
    lateSaveTitle: 'Running late? Don\'t lose your booking',
    lateSaveSub: 'Move it to another time today or another day — free, one tap.',
    reasonReviews: "The reviews didn't convince me",
    saveTitle: 'Change the time instead of cancelling',
    saveSub: 'Keep your booking and pick another day or time. No charge.',
    saveBtn: 'Change time/day',
    commentsRequired: 'Tell us the reason (required)',
    cancelNotPossible: 'Cancellation not possible',
    cancelNotPossibleSub1: 'Cancellation is not allowed for bookings starting within the next ',
    hours2: '2 hours', cancelStarted: 'The appointment time has passed.',
    cancelNotPossibleSub2: '.',
    supportNote1: 'For any other issue, contact support at ',
    understood: 'Got it',
    changeNotPossible: 'Change not possible',
    changeNotPossibleSub1: 'Date changes are not allowed for bookings starting within the next ',
    reschedulePick: 'Pick a new date and time.',
    availableTimes: 'Available times',
    noSlots: 'No available times on this day.',
    cancelBtn: 'Cancel', change: 'Change', changing: 'Changing...',
    whyCancel: 'Why are you cancelling?', whyCancelSub: 'Your answer helps us improve.',
    comments: 'Comments (optional)', tellMore: 'Tell us more...',
    backBtn: 'Back', continue: 'Continue',
    sure: 'Are you sure?',
    importantLabel: 'Important:',
    trackNote: ' We monitor cancellation behavior. Frequent cancellations may lead to:',
    consequence1: 'Booking restrictions at this location',
    consequence2: 'Temporary account suspension',
    consequence3: 'No refunds on future cancellations',
    acknowledge: 'I understand that frequent cancellations can affect my account and I accept the cancellation terms.',
    finalConfirm: 'Final confirmation',
    finalConfirmSub1: 'Press ', finalConfirmSub2: ' to complete the cancellation.',
    refundNote1: '• The refund will be issued within ', refundDays: '5-7 business days',
    cashCancelNote: '• No charge was made — the booking is simply cancelled',
    refundNote2: '• You will receive a confirmation email',
    refundNote3: '• This action is irreversible',
    keepIt: 'No, keep it', yesCancel: 'Yes, cancel', cancelling: 'Cancelling...',
    rateTitle: 'Rate your experience',
    rateComment: 'How was the wash? What did you like?', rateExpLabel: 'Tell us about your experience', rateNameNote: 'Your review is shown with your first name and last initial.',
    rateSubmit: 'Submit',
    rateSubmitting: 'Submitting...',
    rateThanks: 'Thank you!',
    rateAlready: 'You already rated',
    rateYours: 'Your review', rateEdit: 'Edit review',
    bookAgain: 'Book again',
  },
}

type Booking = {
  id: string
  booking_ref: string
  slot_date: string
  slot_start_time: string
  status: string
  total_amount: number
  coupon_amount?: number | null
  car_plate: string | null
  stripe_payment_intent_id: string | null
  created_at: string
  location_id: string
  service_id: string
  duration_minutes?: number | null
  locations: {
    id: string
    slug: string
    name: string
    address: string
    city: string
    lat?: number | null
    lng?: number | null
  } | null
  services: {
    name: string
  } | null
}

function effectiveStatus(status: string, slotDate: string, slotStartTime: string): 'cancelled' | 'completed' | 'confirmed' | 'pending' {
  if (status === 'cancelled') return 'cancelled'
  const dt = new Date(`${slotDate}T${(slotStartTime || '00:00').slice(0, 5)}:00`)
  if (!isNaN(dt.getTime()) && dt.getTime() < Date.now()) return 'completed'
  return status === 'pending' ? 'pending' : 'confirmed'
}

function StatusPill({ status }: { status: string }) {
  const t = useT(T)
  const config = {
    confirmed: { bg: '#EAF2FD', fg: '#1A6FD4', label: t.confirmed },
    completed: { bg: '#E7F6EF', fg: '#0F7A5C', label: t.completed },
    cancelled: { bg: '#FCEAEA', fg: '#B43C3C', label: t.cancelled },
    pending: { bg: '#F7F7F7', fg: '#666666', label: t.pending },
  }[status] || { bg: '#F7F7F7', fg: '#666666', label: status }

  return (
    <span
      className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold tracking-tight"
      style={{ background: config.bg, color: config.fg }}
    >
      <span className="w-1.5 h-1.5 rounded-full" style={{ background: config.fg }} />
      {config.label}
    </span>
  )
}

function InfoRow({
  icon,
  label,
  value,
  mono,
  isLast,
}: {
  icon: React.ReactNode
  label: string
  value: string
  mono?: boolean
  isLast?: boolean
}) {
  return (
    <div className={`flex items-center gap-3.5 py-4 ${isLast ? '' : 'border-b border-gray-100'}`}>
      <div className="w-6 flex items-center text-gray-500">{icon}</div>
      <p className="flex-1 text-[13px] text-gray-500">{label}</p>
      <p
        className="text-[14px] font-semibold text-gray-900"
        style={{
          fontFamily: mono ? 'ui-monospace, "SF Mono", monospace' : undefined,
          letterSpacing: mono ? '0.6px' : '-0.1px',
        }}
      >
        {value}
      </p>
    </div>
  )
}

export default function BookingDetailPage() {
  const router = useRouter()
  const params = useParams()
  const bookingId = params.id as string
  const t = useT(T)
  const { locale } = useLocale()
  const CANCELLATION_REASONS = [t.reason1, t.reason2, t.reasonReviews, t.reason3, t.reason4, t.reasonWasher, t.reason5]

  const [booking, setBooking] = useState<Booking | null>(null)
  const [loading, setLoading] = useState(true)

  // Cancel state
  const [showCancelLate, setShowCancelLate] = useState(false)
  const [showCancelFlow, setShowCancelFlow] = useState(false)
  const [step, setStep] = useState<1 | 2 | 3>(1)
  const [reason, setReason] = useState('')
  const [details, setDetails] = useState('')
  const [acknowledged, setAcknowledged] = useState(false)
  const [cancelling, setCancelling] = useState(false)
  // Funnel: η αλλαγή ώρας ξεκίνησε από την πρόταση μέσα στην ακύρωση;
  const fromCancelRef = useRef(false)
  // Σταθερός κωδικός λόγου (ανεξάρτητος γλώσσας) για το funnel.
  const reasonCode = (r: string) => (
    { [t.reason1]: 'plans', [t.reason2]: 'cheaper', [t.reasonReviews]: 'reviews', [t.reason3]: 'time', [t.reason4]: 'wrong', [t.reasonWasher]: 'washer', [t.reason5]: 'other' } as Record<string, string>
  )[r] || 'unknown'
  // «Άλλος λόγος» → σχόλιο υποχρεωτικό (αλλιώς δεν μαθαίνουμε τίποτα).
  const otherNeedsText = (reason === t.reason5 || reason === t.reasonWasher) && details.trim().length < 3

  // Reschedule state
  const [showRescheduleLate, setShowRescheduleLate] = useState(false)
  const [showReschedule, setShowReschedule] = useState(false)
  const [newDate, setNewDate] = useState('')
  const [newTime, setNewTime] = useState('')
  const [availableSlots, setAvailableSlots] = useState<string[]>([])
  const [rescheduling, setRescheduling] = useState(false)
  const [slotsLoading, setSlotsLoading] = useState(false)

  // Rating state
  const [showRating, setShowRating] = useState(false)

  // iOS fix: κλείδωμα body όσο είναι ανοιχτό sheet.
  useBodyScrollLock(showCancelLate || showCancelFlow || showRescheduleLate || showReschedule || showRating)
  const [ratingValue, setRatingValue] = useState(0)
  const [ratingComment, setRatingComment] = useState('')
  const [submittingRating, setSubmittingRating] = useState(false)
  const [ratingSubmitted, setRatingSubmitted] = useState(false)
  const [alreadyRated, setAlreadyRated] = useState(false)
  // QR check-in: ο κωδικός που σκανάρει το πλυντήριο.
  const [qrCode, setQrCode] = useState<string | null>(() => cachedQr('id_' + String(params.id || '')))

  useEffect(() => {
    const loadBooking = async () => {
      const supabase = createClient()
      const { data: sessionData } = await supabase.auth.getSession()
      if (!sessionData.session?.user) {
        router.replace('/login')
        return
      }

      const { data } = await supabase
        .from('bookings')
        .select(`id, booking_ref, slot_date, slot_start_time, status, total_amount, service_price, coupon_amount, car_plate, stripe_payment_intent_id, stripe_payment_status, deposit_amount, created_at, location_id, service_id, duration_minutes, locations(id, slug, name, address, city, lat, lng, extra_instructions), services(name, ${RANGE_SVC_COLS})`)
        .eq('id', bookingId)
        .single()

      setBooking(data as unknown as Booking)
      setLoading(false)

      if (data) {
        const { data: existingReview } = await supabase
          .from('reviews')
          .select('id, rating, comment')
          .eq('booking_id', (data as unknown as Booking).id)
          .maybeSingle()
        if (existingReview) {
          // Υπάρχει κριτική → φαίνεται και μπορεί να την αλλάξει (ίδια κριτική, όχι δεύτερη).
          setAlreadyRated(true)
          setRatingValue(Number(existingReview.rating) || 0)
          setRatingComment(String(existingReview.comment || ''))
        }
      }
    }
    loadBooking()
  }, [bookingId, router])

  // QR: ξεκινά ΜΑΖΙ με τη φόρτωση της κράτησης (όχι μετά) · από την τοπική μνήμη αν υπάρχει → αμέσως.
  useEffect(() => {
    if (!bookingId) return
    let alive = true
    fetch(`/api/bookings/checkin-code?id=${bookingId}`).then(r => r.ok ? r.json() : null)
      .then(j => { if (alive && j?.code) { setQrCode(j.code as string); storeQr('id_' + bookingId, j.code as string) } }).catch(() => {})
    return () => { alive = false }
  }, [bookingId])

  const handleSubmitRating = async () => {
    if (!booking || ratingValue < 1) return
    setSubmittingRating(true)

    // Μέσω API (service role): το RLS του reviews επιτρέπει μόνο ανάγνωση από τον browser.
    const res = await fetch('/api/review', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ ref: booking.booking_ref, rating: ratingValue, comment: ratingComment.trim() || undefined }),
    }).catch(() => null)
    const error = !res || !res.ok

    setSubmittingRating(false)
    if (!error) {
      setShowRating(false)
      setRatingSubmitted(true)
    }
  }

  const getHoursUntilSlot = () => {
    if (!booking) return 0
    const slotDateTime = new Date(`${booking.slot_date}T${booking.slot_start_time}`)
    const now = new Date()
    return (slotDateTime.getTime() - now.getTime()) / (1000 * 60 * 60)
  }

  // === CANCEL ===
  // Πληρωμή στο πλυντήριο (μετρητά) → ακύρωση οποιαδήποτε στιγμή πριν το ραντεβού · κάρτα → έως 2 ώρες (ίδιο με τον server).
  // Προκαταβολή βιολογικού: ακύρωση έως την ώρα (όπως τα μετρητά) — επιστροφή μόνο ≥ 24 ώρες πριν.
  const depositPaid = Number((booking as { deposit_amount?: number | null } | null)?.deposit_amount) || 0
  const isDepositBk = !!booking && (booking as { stripe_payment_status?: string | null }).stripe_payment_status === 'deposit'
  const depositRefundable = isDepositBk && !!booking && (new Date(`${booking.slot_date}T${String(booking.slot_start_time || '00:00').slice(0, 5)}:00+02:00`).getTime() - Date.now()) >= 24 * 3600_000
  const payAtVenue = !!booking && ((booking as { stripe_payment_status?: string | null }).stripe_payment_status === 'pay_at_venue' || isDepositBk || !booking.stripe_payment_intent_id)
  const cancelLimitH = payAtVenue ? 0 : 2
  const handleCancelClick = () => {
    if (!booking) return
    if (booking.status === 'cancelled' || booking.status === 'completed') return

    const hoursLeft = getHoursUntilSlot()
    if (payAtVenue ? hoursLeft <= 0 : hoursLeft < cancelLimitH) {
      setShowCancelLate(true)
    } else {
      setShowCancelFlow(true)
      setStep(1)
      funnel('cancel_open', { locationId: booking.location_id, meta: { ref: booking.booking_ref } })
    }
  }

  const handleConfirmCancel = async () => {
    if (!booking || !reason || !acknowledged || otherNeedsText) return
    setCancelling(true)

    // ΜΟΝΟ το API αλλάζει status: κάνει το Stripe refund, γράφει cancelled,
    // στέλνει email. (Πριν, το client έγραφε cancelled ΠΡΙΝ το API → το API
    // το έβλεπε ως «ήδη ακυρωμένο» και δεν έκανε ποτέ refund.)
    try {
      const res = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: booking.id, reason, details }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        setCancelling(false)
        alert(json.error || 'Η ακύρωση δεν ολοκληρώθηκε. Δοκίμασε ξανά ή επικοινώνησε μαζί μας.')
        return
      }
      funnel('cancelled', { locationId: booking.location_id, meta: { ref: booking.booking_ref, r: reasonCode(reason) } })
      setBooking({ ...booking, status: 'cancelled', cancellation_reason: reason } as typeof booking)
      setShowCancelFlow(false)
    } catch (e) {
      console.error('Cancel API error:', e)
      alert('Πρόβλημα σύνδεσης. Η κράτηση ΔΕΝ ακυρώθηκε — δοκίμασε ξανά.')
    } finally {
      setCancelling(false)
    }
  }

  // === RESCHEDULE ===
  const handleRescheduleClick = () => {
    if (!booking) return
    if (booking.status === 'cancelled' || booking.status === 'completed') return

    const hoursLeft = getHoursUntilSlot()
    // Πληρωμή στο πλυντήριο: αλλαγή μέχρι την ώρα (ίδιο με τον server) · κάρτα: έως 2 ώρες πριν.
    if (payAtVenue ? hoursLeft <= 0 : hoursLeft < 2) {
      setShowRescheduleLate(true)
    } else {
      setShowReschedule(true)
      const tomorrow = new Date()
      // Αργή μεταφορά (<1 ώρα πριν, πληρωμή στο πλυντήριο) → ξεκινά από ΣΗΜΕΡΑ (π.χ. «αργώ, πάμε 2 ώρες αργότερα»).
      if (!(payAtVenue && hoursLeft < 1)) tomorrow.setDate(tomorrow.getDate() + 1)
      const yyyy = tomorrow.getFullYear()
      const mm = String(tomorrow.getMonth() + 1).padStart(2, '0')
      const dd = String(tomorrow.getDate()).padStart(2, '0')
      setNewDate(`${yyyy}-${mm}-${dd}`)
      // Από ειδοποίηση βροχής: ?reschedule=1&to=YYYY-MM-DD → προεπιλεγμένη η προτεινόμενη μέρα.
      const to = typeof window !== 'undefined' ? new URLSearchParams(window.location.search).get('to') : null
      if (to && /^\d{4}-\d{2}-\d{2}$/.test(to)) setNewDate(to)
    }
  }

  // ?reschedule=1 (ειδοποίηση «αύριο βρέχει») → ανοίγει κατευθείαν η μετάθεση.
  const autoResRef = useRef(false)
  useEffect(() => {
    if (!booking || autoResRef.current || typeof window === 'undefined') return
    if (new URLSearchParams(window.location.search).get('reschedule') !== '1') return
    autoResRef.current = true
    handleRescheduleClick()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [booking])

  useEffect(() => {
    if (!showReschedule || !newDate || !booking) return

    const loadSlots = async () => {
      setSlotsLoading(true)
      const supabase = createClient()
      const dayOfWeek = weekdayMon1FromYmd(newDate)

      // ΚΟΙΝΗ λογική διαθεσιμότητας (lib/availability): ωράριο, εξαιρέσεις
      // (και νέου τύπου closed_from/closed_to), μάνικες, διάρκεια υπηρεσίας.
      // Πριν: μόνο «ίδια ώρα έναρξης» → αγνοούσε capacity και διάρκεια.
      const [{ data: hoursData }, { data: exceptionData }, { data: loc }, { data: svc }, { data: bookedData }] = await Promise.all([
        supabase.from('location_hours').select('open_time, close_time, open_time2, close_time2, is_closed')
          .eq('location_id', booking.location_id).eq('day_of_week', dayOfWeek).maybeSingle(),
        supabase.from('location_hours_exceptions').select('is_closed, closed_from, closed_to, periods')
          .eq('location_id', booking.location_id).eq('exception_date', newDate).maybeSingle(),
        supabase.from('locations').select('capacity').eq('id', booking.location_id).maybeSingle(),
        supabase.from('services').select('duration_minutes').eq('id', booking.service_id).maybeSingle(),
        supabase.from('bookings').select('slot_start_time, duration_minutes')
          .eq('location_id', booking.location_id).eq('slot_date', newDate)
          .not('status', 'in', INACTIVE_STATUS_FILTER).neq('id', booking.id),
      ])

      const isToday = newDate === athensToday()
      const nowMin = athensMinutesOfDay()
      const slots = computeSlots({
        dayHours: (hoursData || null) as { is_closed: boolean; open_time: string; close_time: string } | null,
        exception: (exceptionData || null) as HoursException | null,
        bookings: (bookedData || []) as OccupancyBooking[],
        capacity: Math.max(1, Number(loc?.capacity) || 1),
        durationMinutes: Math.max(30, Number(svc?.duration_minutes) || Number(booking.duration_minutes) || 30),
        isToday,
        nowMinutes: nowMin,
      })

      // Κανόνας πελάτη: νέα ώρα ≥2 ώρες μπροστά (κάρτα) · ≥1 ώρα (πληρωμή στο πλυντήριο) — ίδιο με τον server.
      const lead = payAtVenue ? 60 : 120
      const available = slots
        .filter(s => s.available)
        .map(s => s.time)
        .filter(t => !isToday || toMinutes(t) >= nowMin + lead)

      setAvailableSlots(available)
      setSlotsLoading(false)
    }

    loadSlots()
  }, [newDate, showReschedule, booking])

  const handleConfirmReschedule = async () => {
    if (!booking || !newDate || !newTime) return
    setRescheduling(true)
    // Μέσω server: ξαναελέγχει ωράριο/μάνικες/διάρκεια και κάνει τη μεταφορά
    // ατομικά. Πριν: απευθείας update χωρίς έλεγχο και χωρίς να κοιτά το error.
    try {
      const res = await fetch('/api/bookings/reschedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: booking.id, slotDate: newDate, slotStartTime: newTime }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) {
        alert(json.error || 'Η αλλαγή δεν έγινε. Δοκίμασε άλλη ώρα.')
        return
      }
      // from: 'cancel' = ήρθε από την πρόταση μέσα στην ακύρωση (σωσμένη κράτηση) · 'direct' = από το κουμπί.
      funnel('rescheduled', { locationId: booking.location_id, once: false, meta: { ref: booking.booking_ref, from: fromCancelRef.current ? 'cancel' : 'direct' } })
      fromCancelRef.current = false
      setShowReschedule(false)
      setBooking({ ...booking, slot_date: newDate, slot_start_time: newTime + ':00' })
    } catch {
      alert('Πρόβλημα σύνδεσης. Η αλλαγή ΔΕΝ έγινε.')
    } finally {
      setRescheduling(false)
    }
  }

  if (loading) {
    return (
      <main className="min-h-screen bg-white flex items-center justify-center">
        <WashioLoader />
      </main>
    )
  }

  if (!booking) {
    return (
      <main className="min-h-screen bg-white flex flex-col items-center justify-center px-5">
        <p className="text-sm text-gray-500">{t.notFound}</p>
        <button onClick={() => router.push('/profile/bookings')} className="mt-4 text-sm text-blue-500">
          {t.back}
        </button>
      </main>
    )
  }

  const date = new Date(booking.slot_date)
  const formattedDate = date.toLocaleDateString(locale === 'en' ? 'en-GB' : 'el-GR', {
    weekday: 'long',
    day: 'numeric',
    month: 'long',
    timeZone: 'Europe/Athens',
  })

  const mapsUrl = booking.locations ? directionsWebUrl(booking.locations) : '#'

  const effStatus = effectiveStatus(booking.status, booking.slot_date, booking.slot_start_time)
  const isActiveBooking = effStatus !== 'cancelled' && effStatus !== 'completed'

  const today = new Date()
  const minDateStr = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`

  return (
    <main className="min-h-screen bg-white flex flex-col items-center">
      <div className="w-full max-w-md pb-24">

        {/* Header */}
        <div className="px-5 pt-[calc(var(--safe-top)+14px)] pb-5 flex items-center gap-3.5">
          <button
            onClick={() => router.back()}
            className="w-10 h-10 rounded-full bg-gray-50 flex items-center justify-center text-gray-900"
          >
            <ChevronLeft size={18} />
          </button>
          <p className="flex-1 text-center text-[17px] font-semibold tracking-tight text-gray-900 -ml-10">
            {t.booking}
          </p>
        </div>

        <div className="px-5">

          {/* Booking ref + status */}
          <div className="text-center pt-3 pb-7">
            <p className="text-[11px] font-semibold tracking-[1.8px] uppercase text-gray-400">
              {t.bookingRef}
            </p>
            <p
              className="text-[28px] font-bold text-gray-900 mt-2"
              style={{
                fontFamily: 'ui-monospace, "SF Mono", monospace',
                letterSpacing: '1.2px',
              }}
            >
              {booking.booking_ref}
            </p>
            <div className="flex justify-center mt-2.5">
              <StatusPill status={effStatus} />
            </div>
          </div>

          {/* Σημειώσεις πλυντηρίου — ΠΑΝΩ από το QR, να τις βλέπουν όλοι */}
          {(booking.locations as { extra_instructions?: string | null } | null)?.extra_instructions && booking.status !== 'cancelled' && (
            <div className="rounded-2xl px-4 py-3.5 mb-3.5" style={{ background: '#FFF4D6', border: '1.5px solid #F2C94C' }}>
              <p className="text-[11px] font-bold tracking-[1.2px] uppercase mb-1.5" style={{ color: '#8A6A0C' }}>
                ⚠️ {locale === 'en' ? 'Important information' : 'Σημαντικές πληροφορίες'}
              </p>
              <p className="text-[14px] text-gray-900 font-medium leading-relaxed whitespace-pre-line">
                {(booking.locations as { extra_instructions?: string | null }).extra_instructions}
              </p>
            </div>
          )}

          {/* QR check-in — το δείχνεις στο πλυντήριο */}
          {qrCode && booking.status !== 'cancelled' && String(booking.slot_date) >= minDateStr && (
            <div className="rounded-2xl border border-gray-100 p-5 mb-3.5 text-center" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
              <p className="text-[15px] font-semibold tracking-tight text-gray-900">{t.qrTitle}</p>
              <p className="text-[12px] text-gray-500 mt-1">{t.qrSub}</p>
              <CheckinQR code={qrCode} size={200} className="mx-auto mt-3.5" />
              <PushReminderButton where="booking" className="mt-4" />
              <AddToWallet code={qrCode} locale={locale} className="mt-3" />
              <div className="mt-4">
                <AddToCalendar locale={locale} event={{
                  title: `Πλύσιμο · ${booking.locations?.name || 'Washio'}`,
                  date: String(booking.slot_date), time: String(booking.slot_start_time).slice(0, 5), durMin: Number(booking.duration_minutes) || 60,
                  location: [booking.locations?.name, booking.locations?.address, booking.locations?.city].filter(Boolean).join(', '),
                  details: `Κράτηση ${booking.booking_ref} · washio.gr`,
                }} />
              </div>
            </div>
          )}

          {/* Location card — tappable */}
          {booking.locations && (
            <a
              href={mapsUrl}
              onClick={e => { e.preventDefault(); if (booking.locations) openDirections(booking.locations) }}
              className="block bg-white rounded-2xl border border-gray-100 p-4 flex items-center gap-3.5 mb-3.5"
              style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
            >
              <div className="w-11 h-11 rounded-xl bg-gray-50 flex items-center justify-center text-gray-900 shrink-0">
                <MapPin size={20} />
              </div>
              <div className="flex-1 min-w-0">
                <p className="text-[15px] font-semibold tracking-tight text-gray-900 truncate">
                  {booking.locations.name}
                </p>
                <p className="text-[12px] text-gray-500 mt-0.5 truncate">
                  {booking.locations.address}, {booking.locations.city}
                </p>
              </div>
              <div
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold shrink-0"
                style={{ background: '#EAF2FD', color: '#1A6FD4' }}
              >
                {t.map}
                <ExternalLink size={11} strokeWidth={1.8} />
              </div>
            </a>
          )}

          {/* Details card */}
          <div
            className="bg-white rounded-2xl border border-gray-100 px-[18px] mb-6"
            style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
          >
            <InfoRow
              icon={<Calendar size={18} strokeWidth={1.75} />}
              label={t.date}
              value={formattedDate}
            />
            <InfoRow
              icon={<Clock size={18} strokeWidth={1.75} />}
              label={t.time}
              value={booking.slot_start_time?.slice(0, 5) || '—'}
            />
            {booking.services && (
              <InfoRow
                icon={<Droplet size={18} strokeWidth={1.75} />}
                label={t.service}
                value={translateCatalogName(booking.services.name, locale)}
              />
            )}
            {booking.car_plate && (
              <InfoRow
                icon={<Car size={18} strokeWidth={1.75} />}
                label={t.plate}
                value={booking.car_plate}
                mono
              />
            )}
            <InfoRow
              icon={<CreditCard size={18} strokeWidth={1.75} />}
              label={t.total}
              value={isDepositBk
                ? (locale === 'en'
                  ? `Deposit €${depositPaid.toFixed(2)} paid · rest at the car wash`
                  : `Προκαταβολή €${depositPaid.toFixed(2)} ✓ · υπόλοιπο ${rangeLabel(booking.total_amount, booking.services as RangeSvc, (booking as { service_price?: number | null }).service_price) ? 'μετά την εκτίμηση' : '€' + Math.max(0, Number(booking.total_amount || 0) - depositPaid).toFixed(2)} στο πλυντήριο`)
                : rangeLabel(booking.total_amount, booking.services as RangeSvc, (booking as { service_price?: number | null }).service_price)
                ? `€${rangeLabel(booking.total_amount, booking.services as RangeSvc, (booking as { service_price?: number | null }).service_price)} (${locale === 'en' ? 'final price after inspection' : 'τελική τιμή μετά την εκτίμηση'})`
                : Number(booking.coupon_amount) > 0
                ? `€${Math.max(0, Number(booking.total_amount || 0) - Number(booking.coupon_amount)).toFixed(2)} (κουπόνι −€${Number(booking.coupon_amount).toFixed(0)})`
                : `€${Number(booking.total_amount || 0).toFixed(2)}`}
              isLast
            />
          </div>

          {/* Book again — για ολοκληρωμένες/ακυρωμένες κρατήσεις → σελίδα πλυντηρίου */}
          {!isActiveBooking && booking.locations?.slug && (
            <button
              onClick={() => router.push(`/locations/${booking.locations!.slug}`)}
              className="w-full flex items-center justify-center gap-2 rounded-2xl bg-gray-900 text-white py-4 text-[14px] font-semibold tracking-tight mb-3.5"
            >
              <RotateCw size={16} strokeWidth={2} />
              {t.bookAgain}
            </button>
          )}

          {/* Actions */}
          {isActiveBooking && (
            <>
              <div className="flex justify-center">
                <button
                  onClick={handleRescheduleClick}
                  className="w-full rounded-2xl bg-white border border-gray-200 text-gray-900 text-[14px] font-semibold tracking-tight inline-flex items-center justify-center gap-2 py-3.5"
                >
                  <CalendarClock size={16} strokeWidth={1.8} />
                  {t.changeDate}
                </button>
              </div>

              <div className="flex justify-center pt-4 pb-10">
                <button
                  onClick={handleCancelClick}
                  className="text-[12px] font-medium text-gray-400 underline underline-offset-[3px]"
                >
                  {t.cancelBooking}
                </button>
              </div>
            </>
          )}

          {/* Rating CTA — completed bookings */}
          {effStatus === 'completed' && (
            <div className="pt-1 pb-10">
              {ratingSubmitted ? (
                <div className="flex items-center justify-center gap-2 rounded-2xl border border-gray-100 py-4 text-[14px] font-semibold text-gray-900" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                  <Star size={16} className="text-amber-400 fill-amber-400" />
                  {t.rateThanks}
                </div>
              ) : alreadyRated ? (
                <div className="rounded-2xl border border-gray-100 bg-white px-4 py-3.5" style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                  <div className="flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-[12px] font-medium text-gray-400">{t.rateYours}</p>
                      <div className="flex items-center gap-0.5 mt-1">
                        {[1, 2, 3, 4, 5].map(n => <Star key={n} size={16} className={n <= ratingValue ? 'text-amber-400 fill-amber-400' : 'text-gray-200'} />)}
                      </div>
                    </div>
                    <button onClick={() => setShowRating(true)} className="shrink-0 h-9 px-3.5 rounded-xl border border-gray-200 text-[13px] font-semibold text-gray-900">
                      {t.rateEdit}
                    </button>
                  </div>
                  {ratingComment && <p className="text-[13px] text-gray-600 mt-2 leading-snug line-clamp-3">{ratingComment}</p>}
                </div>
              ) : (
                <button
                  onClick={() => setShowRating(true)}
                  className="w-full flex items-center justify-center gap-2 rounded-2xl border border-gray-100 bg-white py-4 text-[14px] font-semibold text-gray-900"
                  style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                >
                  <Star size={16} className="text-amber-400" />
                  {t.rateTitle}
                </button>
              )}
            </div>
          )}
        </div>
      </div>

      {/* ============ MODALS ============ */}

      {/* Cancel too late */}
      {showCancelLate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowCancelLate(false)} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-6 pb-10 w-full max-w-md z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            <div className="text-center mb-5">
              <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-3">
                <AlertTriangle size={20} className="text-amber-500" />
              </div>
              <p className="text-base font-semibold text-gray-900 mb-2">
                {t.cancelNotPossible}
              </p>
              <p className="text-sm text-gray-500 leading-relaxed">
                {payAtVenue ? t.cancelStarted : <>{t.cancelNotPossibleSub1}<strong>{t.hours2}</strong>{t.cancelNotPossibleSub2}</>}
              </p>
            </div>

            <div className="bg-gray-50 rounded-xl p-4 mb-5">
              <p className="text-xs text-gray-500 leading-relaxed text-center">
                {t.supportNote1}
                <a href="mailto:support@washio.gr" className="text-gray-900 font-medium">support@washio.gr</a>
                {' · '}<a href={`tel:${SUPPORT_PHONE}`} className="text-gray-900 font-medium whitespace-nowrap">📞 {SUPPORT_PHONE_LABEL}</a>
              </p>
            </div>

            <button
              onClick={() => setShowCancelLate(false)}
              className="w-full bg-gray-900 text-white text-sm font-medium py-3.5 rounded-xl"
            >
              {t.understood}
            </button>
          </div>
        </div>
      )}

      {/* Reschedule too late */}
      {showRescheduleLate && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowRescheduleLate(false)} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-6 pb-10 w-full max-w-md z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            <div className="text-center mb-5">
              <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-3">
                <AlertTriangle size={20} className="text-amber-500" />
              </div>
              <p className="text-base font-semibold text-gray-900 mb-2">
                {t.changeNotPossible}
              </p>
              <p className="text-sm text-gray-500 leading-relaxed">
                {t.changeNotPossibleSub1}<strong>{t.hours2}</strong>{t.cancelNotPossibleSub2}
              </p>
            </div>

            <div className="bg-gray-50 rounded-xl p-4 mb-5">
              <p className="text-xs text-gray-500 leading-relaxed text-center">
                {t.supportNote1}
                <a href="mailto:support@washio.gr" className="text-gray-900 font-medium">support@washio.gr</a>
                {' · '}<a href={`tel:${SUPPORT_PHONE}`} className="text-gray-900 font-medium whitespace-nowrap">📞 {SUPPORT_PHONE_LABEL}</a>
              </p>
            </div>

            <button
              onClick={() => setShowRescheduleLate(false)}
              className="w-full bg-gray-900 text-white text-sm font-medium py-3.5 rounded-xl"
            >
              {t.understood}
            </button>
          </div>
        </div>
      )}

      {/* Reschedule modal */}
      {showReschedule && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => !rescheduling && setShowReschedule(false)} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-6 pb-10 w-full max-w-md z-10 max-h-[85vh] overflow-y-auto">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            <p className="text-base font-semibold text-gray-900 mb-1">{t.changeDate}</p>
            <p className="text-xs text-gray-400 mb-5">{t.reschedulePick}</p>

            <div className="mb-4">
              <p className="text-xs text-gray-400 mb-1.5">{t.date}</p>
              <input
                type="date"
                value={newDate}
                min={minDateStr}
                onChange={e => { setNewDate(e.target.value); setNewTime('') }}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none"
              />
            </div>

            <div className="mb-5">
              <p className="text-xs text-gray-400 mb-1.5">{t.availableTimes}</p>
              {slotsLoading ? (
                <WashioLoader className="py-4" />
              ) : availableSlots.length === 0 ? (
                <p className="text-xs text-gray-400 py-4">{t.noSlots}</p>
              ) : (
                <div className="grid grid-cols-4 gap-2">
                  {availableSlots.map(slot => (
                    <button
                      key={slot}
                      onClick={() => setNewTime(slot)}
                      className={`py-2.5 rounded-lg text-xs font-medium border transition-all ${
                        newTime === slot
                          ? 'border-gray-900 bg-gray-900 text-white'
                          : 'border-gray-200 text-gray-700'
                      }`}
                    >
                      {slot}
                    </button>
                  ))}
                </div>
              )}
            </div>

            <div className="flex gap-2">
              <button
                onClick={() => setShowReschedule(false)}
                disabled={rescheduling}
                className="flex-1 border border-gray-200 text-gray-600 text-sm font-medium py-3 rounded-xl"
              >
                {t.cancelBtn}
              </button>
              <button
                onClick={handleConfirmReschedule}
                disabled={!newDate || !newTime || rescheduling}
                className="flex-1 bg-gray-900 text-white text-sm font-medium py-3 rounded-xl disabled:opacity-40"
              >
                {rescheduling ? t.changing : t.change}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Cancel flow */}
      {showCancelFlow && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => !cancelling && setShowCancelFlow(false)} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-6 pb-10 w-full max-w-md z-10 max-h-[85vh] overflow-y-auto">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            {step === 1 && (
              <>
                <p className="text-base font-semibold text-gray-900 mb-1">{t.whyCancel}</p>
                <p className="text-xs text-gray-400 mb-5">{t.whyCancelSub}</p>

                {/* Ακύρωση < 1 ώρα πριν → πρώτα πρόταση μεταφοράς (οι ακυρώσεις της τελευταίας ώρας αφήνουν το πλυντήριο με κενή θέση). */}
                {payAtVenue && getHoursUntilSlot() < 1 && reason !== t.reasonWasher && (
                  <div className="rounded-xl border-2 border-gray-900 bg-gray-50 p-4 mb-5">
                    <p className="text-sm font-semibold text-gray-900 mb-1">{t.lateSaveTitle}</p>
                    <p className="text-xs text-gray-500 leading-relaxed mb-3">{t.lateSaveSub}</p>
                    <button
                      onClick={() => {
                        funnel('cancel_save_click', { locationId: booking.location_id, meta: { ref: booking.booking_ref, r: 'late' } })
                        fromCancelRef.current = true
                        setShowCancelFlow(false); setReason(''); setDetails(''); handleRescheduleClick()
                      }}
                      className="w-full bg-gray-900 text-white text-sm font-medium py-3 rounded-xl inline-flex items-center justify-center gap-1.5"
                    >
                      <CalendarClock size={15} strokeWidth={1.8} />
                      {t.saveBtn}
                    </button>
                  </div>
                )}

                <div className="divide-y divide-gray-100 mb-5">
                  {CANCELLATION_REASONS.map(r => (
                    <button
                      key={r}
                      onClick={() => setReason(r)}
                      className="w-full flex items-center justify-between py-3 text-left"
                    >
                      <span className={`text-sm transition-colors ${reason === r ? 'text-gray-900 font-medium' : 'text-gray-600'}`}>
                        {r}
                      </span>
                      <div className={`w-5 h-5 rounded-full flex items-center justify-center transition-all ${
                        reason === r ? 'bg-gray-900' : 'border border-gray-300'
                      }`}>
                        {reason === r && <div className="w-2 h-2 bg-white rounded-full" />}
                      </div>
                    </button>
                  ))}
                </div>

                {/* Ώρα / λάθος κράτηση → πρόταση αλλαγής ώρας αντί για ακύρωση. */}
                {(reason === t.reason3 || reason === t.reason4) && !(payAtVenue && getHoursUntilSlot() < 1) && (
                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-4 mb-5">
                    <p className="text-sm font-semibold text-gray-900 mb-1">{t.saveTitle}</p>
                    <p className="text-xs text-gray-500 leading-relaxed mb-3">{t.saveSub}</p>
                    <button
                      onClick={() => {
                        funnel('cancel_save_click', { locationId: booking.location_id, meta: { ref: booking.booking_ref, r: reasonCode(reason) } })
                        fromCancelRef.current = true
                        setShowCancelFlow(false); setReason(''); setDetails(''); handleRescheduleClick()
                      }}
                      className="w-full bg-gray-900 text-white text-sm font-medium py-3 rounded-xl inline-flex items-center justify-center gap-1.5"
                    >
                      <CalendarClock size={15} strokeWidth={1.8} />
                      {t.saveBtn}
                    </button>
                  </div>
                )}

                <div className="mb-5">
                  <p className={`text-xs mb-1.5 ${otherNeedsText ? 'text-gray-900 font-medium' : 'text-gray-400'}`}>
                    {reason === t.reason5 || reason === t.reasonWasher ? t.commentsRequired : t.comments}
                  </p>
                  <textarea
                    value={details}
                    onChange={e => setDetails(e.target.value)}
                    placeholder={t.tellMore}
                    rows={3}
                    className={`w-full border rounded-xl px-4 py-3 text-sm resize-none focus:outline-none focus:border-gray-400 ${otherNeedsText ? 'border-gray-900' : 'border-gray-200'}`}
                  />
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={() => setShowCancelFlow(false)}
                    className="flex-1 border border-gray-200 text-gray-600 text-sm font-medium py-3 rounded-xl"
                  >
                    {t.backBtn}
                  </button>
                  <button
                    onClick={() => setStep(2)}
                    disabled={!reason || otherNeedsText}
                    className="flex-1 bg-gray-900 text-white text-sm font-medium py-3 rounded-xl disabled:opacity-40"
                  >
                    {t.continue}
                  </button>
                </div>
              </>
            )}

            {step === 2 && (
              <>
                <div className="text-center mb-5">
                  <div className="w-12 h-12 bg-amber-50 rounded-full flex items-center justify-center mx-auto mb-3">
                    <AlertTriangle size={20} className="text-amber-500" />
                  </div>
                  <p className="text-base font-semibold text-gray-900 mb-2">
                    {t.sure}
                  </p>
                </div>

                <div className="bg-amber-50 border border-amber-100 rounded-xl p-4 mb-5">
                  <p className="text-xs text-amber-800 leading-relaxed">
                    <strong>{t.importantLabel}</strong>{t.trackNote}
                  </p>
                  <ul className="text-xs text-amber-800 mt-2 space-y-1 list-disc pl-4">
                    <li>{t.consequence1}</li>
                    <li>{t.consequence2}</li>
                    <li>{t.consequence3}</li>
                  </ul>
                </div>

                <label className="flex items-start gap-3 mb-5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={acknowledged}
                    onChange={e => setAcknowledged(e.target.checked)}
                    className="mt-0.5 w-4 h-4 accent-gray-900"
                  />
                  <span className="text-xs text-gray-600 leading-relaxed">
                    {t.acknowledge}
                  </span>
                </label>

                <div className="flex gap-2">
                  <button
                    onClick={() => setStep(1)}
                    className="flex-1 border border-gray-200 text-gray-600 text-sm font-medium py-3 rounded-xl"
                  >
                    {t.backBtn}
                  </button>
                  <button
                    onClick={() => setStep(3)}
                    disabled={!acknowledged}
                    className="flex-1 bg-red-500 text-white text-sm font-medium py-3 rounded-xl disabled:opacity-40"
                  >
                    {t.continue}
                  </button>
                </div>
              </>
            )}

            {step === 3 && (
              <>
                <div className="text-center mb-5">
                  <p className="text-base font-semibold text-gray-900 mb-2">
                    {t.finalConfirm}
                  </p>
                  <p className="text-sm text-gray-500 leading-relaxed">
                    {t.finalConfirmSub1}<strong>{t.yesCancel}</strong>{t.finalConfirmSub2}
                  </p>
                </div>

                <div className="bg-gray-50 rounded-xl p-4 mb-5 text-xs text-gray-600 leading-relaxed">
                  {/* Μετρητά (χωρίς stripe intent) → ΚΑΜΙΑ αναφορά σε επιστροφή χρημάτων. */}
                  {isDepositBk ? (
                    <p>{depositRefundable
                      ? (locale === 'en' ? `• Your €${depositPaid.toFixed(2)} deposit will be refunded within 5-7 business days` : `• Η προκαταβολή €${depositPaid.toFixed(2)} επιστρέφεται εντός 5-7 εργάσιμων ημερών`)
                      : (locale === 'en' ? `• Less than 24 hours before: the €${depositPaid.toFixed(2)} deposit is not refunded` : `• Λιγότερο από 24 ώρες πριν: η προκαταβολή €${depositPaid.toFixed(2)} δεν επιστρέφεται`)}</p>
                  ) : booking.stripe_payment_intent_id ? (
                    <p>{t.refundNote1}<strong>{t.refundDays}</strong></p>
                  ) : (
                    <p>{t.cashCancelNote}</p>
                  )}
                  <p className="mt-1">{t.refundNote2}</p>
                  <p className="mt-1">{t.refundNote3}</p>
                </div>

                <div className="flex gap-2">
                  <button
                    onClick={() => setStep(2)}
                    disabled={cancelling}
                    className="flex-1 border border-gray-200 text-gray-600 text-sm font-medium py-3 rounded-xl"
                  >
                    {t.keepIt}
                  </button>
                  <button
                    onClick={handleConfirmCancel}
                    disabled={cancelling}
                    className="flex-1 bg-red-500 text-white text-sm font-medium py-3 rounded-xl disabled:opacity-40"
                  >
                    {cancelling ? t.cancelling : t.yesCancel}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* Rating modal */}
      {showRating && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => !submittingRating && setShowRating(false)} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-6 pb-10 w-full max-w-md z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            <p className="text-base font-semibold text-gray-900 text-center mb-5">{t.rateTitle}</p>

            <div className="flex items-center justify-center gap-2 mb-6">
              {[1, 2, 3, 4, 5].map(n => (
                <button
                  key={n}
                  type="button"
                  onClick={() => setRatingValue(n)}
                  className="p-1"
                >
                  <Star
                    size={34}
                    strokeWidth={1.75}
                    className={n <= ratingValue ? 'text-amber-400 fill-amber-400' : 'text-gray-300'}
                  />
                </button>
              ))}
            </div>

            <div className="mb-5">
              <p className="text-[13px] font-semibold text-gray-900 mb-2">{t.rateExpLabel}</p>
              <textarea
                value={ratingComment}
                onChange={e => setRatingComment(e.target.value.slice(0, 600))}
                placeholder={t.rateComment}
                rows={4}
                maxLength={600}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm resize-none focus:outline-none focus:border-gray-400"
              />
              <div className="flex justify-between mt-1.5">
                <p className="text-[11px] text-gray-400 leading-snug pr-3">{t.rateNameNote}</p>
                <p className="text-[11px] text-gray-400 shrink-0">{ratingComment.length}/600</p>
              </div>
            </div>

            <button
              onClick={handleSubmitRating}
              disabled={ratingValue < 1 || submittingRating}
              className="w-full bg-gray-900 text-white text-sm font-medium py-3.5 rounded-xl disabled:opacity-40"
            >
              {submittingRating ? t.rateSubmitting : t.rateSubmit}
            </button>
          </div>
        </div>
      )}
    </main>
  )
}