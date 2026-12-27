'use client'

import { SUPPORT_PHONE } from '@/lib/support'
import { formatDuration } from '@/lib/duration'
import { useLocale } from '@/lib/i18n'
import { DASH_EN } from '@/lib/dashboard-i18n'
import { PromotionsPanel } from '@/components/dashboard/PromotionsPanel'
import { translateCatalogName } from '@/lib/catalog-i18n'
import { useEffect, useMemo, useRef, useState } from 'react'
import { useRouter } from 'next/navigation'
import { LineChart, Line, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { createClient } from '@/lib/supabase/client'
import { getSessionResilient } from '@/lib/auth-session'
import { lightTap, selectionHaptic, errorHaptic } from '@/lib/haptics'
import { CORE_SERVICES, type CatalogService } from '@/lib/services-catalog'
import { ymdFromLocalDate, athensEpoch } from '@/lib/time'
import { NO_SHOW_FROM_MIN, noShowDeadline } from '@/lib/no-show'
import { isAdminEmail } from '@/lib/admins'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'
import { WashioLoader } from '@/components/WashioLoader'
import { Capacitor } from '@capacitor/core'
import { registerNativePush, nativePushGranted } from '@/lib/native-push'
import PushInit from '@/components/PushInit'
import CheckinScanner from '@/components/CheckinScanner'
import { StoreScannerLink } from '@/components/StoreScannerLink'
import { rangeLabel, RANGE_SVC_COLS, type RangeSvc } from '@/lib/range-price'
import { WasherUpdates } from '@/components/dashboard/WasherUpdates'
import { SuppliesPanel } from '@/components/dashboard/SuppliesPanel'
import { IbanCard } from '@/components/dashboard/IbanCard'

type TabKey = 'overview' | 'bookings' | 'calendar' | 'services' | 'promotions' | 'supplies' | 'hours' | 'settings' | 'staff' | 'feedback' | 'updates'
type Period = '7D' | '30D' | '3M' | '6M' | '12M'
type Metric = 'revenue' | 'bookings'

type Booking = {
  id: string
  booking_ref?: string | null
  slot_date?: string
  slot_start_time?: string
  total_amount?: number
  coupon_amount?: number | null
  addons?: { name: string; price: number }[] | null
  service_price?: number | null
  status?: string
  service_id?: string
  user_id?: string
  created_at?: string
  stripe_payment_status?: string | null
  deposit_amount?: number | null
  source?: string | null
  customer_name?: string | null
  customer_phone?: string | null
  duration_minutes?: number | null
  checked_in_at?: string | null
  car_plate?: string | null
  car_model?: string | null
  is_taxi?: boolean | null
  profiles?: { full_name?: string; phone?: string; email?: string } | null
  services?: ({ name?: string } & NonNullable<RangeSvc>) | null
}

type BookableService = {
  id: string
  name: string
  price: number
  price_moto?: number | null
  price_suv?: number | null
  duration_minutes: number
  display_duration_minutes?: number | null
  is_active: boolean
  // Υπηρεσίες εύρους (βιολογικός): min–max ανά όχημα.
  is_range?: boolean
  price_min?: number | null
  price_max?: number | null
  price_min_suv?: number | null
  price_max_suv?: number | null
}

type DashboardService = {
  id: string
  service_name: string
  price: number
  price_override?: number
  note?: string
  price_moto?: number
  is_active: boolean
}

type LocationHour = {
  id?: string
  day_of_week: number
  is_open: boolean
  is_closed?: boolean
  open_time: string
  close_time: string
  /** 2ο ωράριο της μέρας (π.χ. 16:00–21:00) — null αν δεν υπάρχει. */
  open_time2?: string | null
  close_time2?: string | null
}

type HourException = {
  id?: string
  exception_date: string
  periods: { open: string; close: string }[]
  is_closed: boolean
  closed_from?: string | null
  closed_to?: string | null
}

type StaffMember = {
  id: string
  full_name: string
  role: string
  phone: string
}

type Review = {
  id: string
  rating: number
  comment: string
  created_at: string
  name?: string
}

const DAYS = ['Δευτέρα', 'Τρίτη', 'Τετάρτη', 'Πέμπτη', 'Παρασκευή', 'Σάββατο', 'Κυριακή']
// Ανά μισάωρο: 07:00, 07:30, … 22:00
const HOUR_OPTIONS = Array.from({ length: 31 }, (_, i) => {
  const mins = 7 * 60 + i * 30
  return `${String(Math.floor(mins / 60)).padStart(2, '0')}:${String(mins % 60).padStart(2, '0')}`
})

// Όλες οι μέρες ΚΛΕΙΣΤΕΣ by default — ο ιδιοκτήτης ανοίγει & ορίζει ό,τι θέλει.
const defaultHours: LocationHour[] = DAYS.map((_, idx) => ({
  day_of_week: idx + 1,
  is_open: false,
  open_time: '08:00',
  close_time: '20:00',
}))

const PERIODS: { key: Period; label: string }[] = [
  { key: '7D', label: '7Μ' },
  { key: '30D', label: '30Μ' },
  { key: '3M', label: '3Μη' },
  { key: '6M', label: '6Μη' },
  { key: '12M', label: '12Μη' },
]

const METRICS: { key: Metric; label: string }[] = [
  { key: 'revenue', label: 'Έσοδα' },
  { key: 'bookings', label: 'Κρατήσεις' },
]

function playNotificationSound() {
  try {
    const ctx = new (window.AudioContext || (window as any).webkitAudioContext)()

    // Χαρακτηριστικός ήχος — 3 beeps
    const beepTimes = [0, 0.3, 0.6]
    beepTimes.forEach(startTime => {
      const osc = ctx.createOscillator()
      const gain = ctx.createGain()
      osc.connect(gain)
      gain.connect(ctx.destination)
      osc.type = 'sine'
      osc.frequency.setValueAtTime(880, ctx.currentTime + startTime)
      gain.gain.setValueAtTime(0.5, ctx.currentTime + startTime)
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + startTime + 0.25)
      osc.start(ctx.currentTime + startTime)
      osc.stop(ctx.currentTime + startTime + 0.25)
    })
  } catch (e) {
    console.log('Audio not supported')
  }
}

function flashTabTitle(locationName: string) {
  const originalTitle = document.title
  const flashTitle = '🔔 Νέα Κράτηση!'
  let count = 0
  const interval = setInterval(() => {
    document.title = count % 2 === 0 ? flashTitle : originalTitle
    count++
    if (count > 10) {
      clearInterval(interval)
      document.title = originalTitle
    }
  }, 800)
}

async function showBrowserNotification(locationName: string) {
  if (!('Notification' in window)) return

  if (Notification.permission === 'default') {
    await Notification.requestPermission()
  }

  if (Notification.permission === 'granted') {
    new Notification('🔔 Νέα Κράτηση! — Washio', {
      body: `Νέα κράτηση στο ${locationName}`,
      icon: '/washio_logo.png',
      requireInteraction: true, // Δεν εξαφανίζεται μόνο του
    })
  }
}

function triggerNewBookingAlert(locationName: string) {
  playNotificationSound()
  flashTabTitle(locationName)
  showBrowserNotification(locationName)
}

// Κλειδί ταξινόμησης κράτησης: ημερομηνία + ώρα πλυσίματος (YYYY-MM-DD HH:MM).
const slotKey = (b: { slot_date?: string | null; slot_start_time?: string | null }) =>
  `${String(b.slot_date || '').slice(0, 10)} ${String(b.slot_start_time || '').slice(0, 5)}`
const nowSlotKey = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
    .formatToParts(new Date()).map(x => [x.type, x.value]))
  return `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}`
}

// Στήλες πλυντηρίου για τον browser (IBAN/ΑΦΜ/προμήθεια/scan_token ΔΕΝ διαβάζονται από τον client — supabase/lockdown_public.sql).
// Χωρίς phone/partner_id/subscription_tier κ.λπ.: δεν διαβάζονται πλέον από τον browser (supabase/lockdown_public.sql).
const LOC_COLS = 'id, name, slug, address, city, postal_code, lat, lng, description, cover_image_url, is_active, created_at, updated_at, owner_id, photos, capacity, extra_instructions, google_maps_url'

export default function DashboardPage() {
  const router = useRouter()
  // Γλώσσα dashboard (Ρυθμίσεις → Γλώσσα). Ελληνικά = αυτούσια, English = λεξικό DASH_EN.
  const { locale, setLocale } = useLocale()
  const t = (s: string): string => (locale === 'en' ? DASH_EN[s] ?? s : s)
  // Ονόματα υπηρεσιών/πρόσθετων στη γλώσσα του dashboard.
  const tn = (n: string | null | undefined): string => translateCatalogName(n, locale)
  const dl = locale === 'en' ? 'en-GB' : 'el-GR'

  // Αντιγραφή κινητού πελάτη (Κρατήσεις) — εικονίδιο δίπλα στο κινητό, ✓ για 1,5''.
  const [copiedPhoneId, setCopiedPhoneId] = useState<string | null>(null)
  const copyPhone = async (id: string, phone: string) => {
    try {
      await navigator.clipboard.writeText(phone)
    } catch {
      // Fallback για παλιά WebView χωρίς Clipboard API.
      const ta = document.createElement('textarea')
      ta.value = phone; ta.setAttribute('readonly', ''); ta.style.position = 'fixed'; ta.style.opacity = '0'
      document.body.appendChild(ta); ta.select()
      try { document.execCommand('copy') } catch {}
      document.body.removeChild(ta)
    }
    selectionHaptic()
    setCopiedPhoneId(id)
    setTimeout(() => setCopiedPhoneId(c => (c === id ? null : c)), 1500)
  }
  // ?tab=updates (από push/email ενημέρωσης) → ανοίγει κατευθείαν τις Ενημερώσεις
  const [activeTab, setActiveTab] = useState<TabKey>(() => (typeof window !== 'undefined' && new URLSearchParams(window.location.search).get('tab') === 'updates') ? 'updates' : 'overview')
  const [unreadUpdates, setUnreadUpdates] = useState(0)
  // Άνοιγμα από ειδοποίηση: /dashboard?booking=<id> → καρτέλα Κρατήσεις, scroll + τονισμός της κράτησης.
  const [focusBookingId, setFocusBookingId] = useState<string | null>(null)
  const [moreOpen, setMoreOpen] = useState(false) // κινητό: «Περισσότερα» (bottom sheet)
  // Ημερολόγιο: το αιωρούμενο «+ Ραντεβού» φαίνεται ΜΟΝΟ όταν το πάνω κουμπί έχει φύγει από την οθόνη.
  const [calTopVisible, setCalTopVisible] = useState(true)
  useEffect(() => {
    if (activeTab !== 'calendar') return
    let obs: IntersectionObserver | null = null
    const t0 = setTimeout(() => {
      const el = document.getElementById('cal-add-top')
      if (!el) { setCalTopVisible(false); return }
      obs = new IntersectionObserver(([e]) => setCalTopVisible(e.isIntersecting), { threshold: 0 })
      obs.observe(el)
    }, 50)
    return () => { clearTimeout(t0); obs?.disconnect() }
  }, [activeTab])
  useEffect(() => {
    const id = new URLSearchParams(window.location.search).get('booking')
    if (id && /^[0-9a-f-]{36}$/i.test(id)) setFocusBookingId(id)
  }, [])
  const [loading, setLoading] = useState(true)
  const [location, setLocation] = useState<any | null>(null)
  // «Προμήθειες»: η καρτέλα φαίνεται μόνο σε όσα πλυντήρια έχουν ενεργοποιηθεί (app_settings 'supplies') ή σε admin.
  const [suppliesOn, setSuppliesOn] = useState(false)
  useEffect(() => {
    const id = location?.id as string | undefined
    if (!id) return
    let live = true
    fetch(`/api/dashboard/supplies?location=${id}&probe=1`).then(r => r.json()).then(j => { if (live) setSuppliesOn(!!j.enabled) }).catch(() => null)
    return () => { live = false }
  }, [location?.id])
  const [bookings, setBookings] = useState<Booking[]>([])
  const [services, setServices] = useState<DashboardService[]>([])
  const [hours, setHours] = useState<LocationHour[]>(defaultHours)
  const [staff, setStaff] = useState<StaffMember[]>([])
  const [reviews, setReviews] = useState<Review[]>([])
  const [savingHours, setSavingHours] = useState(false)
  const [newStaffName, setNewStaffName] = useState('')
  const [newStaffRole, setNewStaffRole] = useState('Τεχνικός')
  const [newStaffPhone, setNewStaffPhone] = useState('')
  const [newBookingsCount, setNewBookingsCount] = useState(0)
  const [filterStatus, setFilterStatus] = useState<string>('all')
  // Κρατήσεις: «Σήμερα» (default) ή «Όλες» (με φίλτρο κατάστασης + ταξινόμηση).
  const [bookingsView, setBookingsView] = useState<'today' | 'all'>('today')
  // Μόλις φορτωθούν οι κρατήσεις: άνοιξε την καρτέλα, φέρε την κράτηση στην οθόνη και τόνισέ την για λίγο.
  // Απαλό μπλε πλαίσιο στην κράτηση για 10'' (ή μέχρι να αλλάξει καρτέλα).
  const focusDoneRef = useRef<string | null>(null)
  useEffect(() => {
    if (!focusBookingId || focusDoneRef.current === focusBookingId || !bookings.some(b => b.id === focusBookingId)) return
    focusDoneRef.current = focusBookingId
    const fb = bookings.find(b => b.id === focusBookingId)
    setActiveTab('bookings'); setFilterStatus('all')
    setBookingsView(fb?.slot_date === ymdFromLocalDate(new Date()) ? 'today' : 'all')
    const t1 = setTimeout(() => document.getElementById(`bk-${focusBookingId}`)?.scrollIntoView({ behavior: 'smooth', block: 'center' }), 350)
    return () => clearTimeout(t1)
  }, [focusBookingId, bookings])
  // Το πλαίσιο σβήνει 10'' αφού εμφανιστεί (ξεχωριστό timer — δεν ακυρώνεται όταν ανανεωθούν οι κρατήσεις).
  const focusVisible = !!focusBookingId && bookings.some(b => b.id === focusBookingId)
  useEffect(() => {
    if (!focusVisible) return
    const t = setTimeout(() => setFocusBookingId(null), 10_000)
    return () => clearTimeout(t)
  }, [focusVisible])
  const [calendarDate, setCalendarDate] = useState<Date>(new Date())
  const [calendarBookings, setCalendarBookings] = useState<Booking[]>([])
  const [calendarLoading, setCalendarLoading] = useState(false)
  const [exceptions, setExceptions] = useState<HourException[]>([])
  const [showExceptionPicker, setShowExceptionPicker] = useState(false)
  const [exceptionDate, setExceptionDate] = useState('')
  // Διάστημα: 1ο πάτημα = μία μέρα · 2ο πάτημα σε ΜΕΤΑγενέστερη μέρα = κλείνει όλο το διάστημα ·
  // 3ο πάτημα οπουδήποτε = ξανά μία μέρα (νέα αρχή).
  const [exceptionEnd, setExceptionEnd] = useState('')
  const [exCalMonth, setExCalMonth] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1) })
  const [exceptionPeriods, setExceptionPeriods] = useState<{ open: string; close: string }[]>([{ open: '09:00', close: '17:00' }])
  const [exceptionClosed, setExceptionClosed] = useState(false)
  // Νέο μοντέλο εξαιρέσεων: 'day' = κλειστό όλη μέρα, 'hours' = κλειστό από-έως.
  const [exceptionMode, setExceptionMode] = useState<'day' | 'hours'>('day')
  const [exceptionFrom, setExceptionFrom] = useState('12:00')
  const [exceptionTo, setExceptionTo] = useState('15:00')
  // Ρυθμίσεις: μάνικες / θέσεις εξυπηρέτησης.
  const [capacity, setCapacity] = useState(1)
  const [savingCapacity, setSavingCapacity] = useState(false)
  const [capacitySaved, setCapacitySaved] = useState(false)
  // Support mode: admin βλέπει/χειρίζεται το dashboard συγκεκριμένου πλυντηρίου.
  const [supportMode, setSupportMode] = useState(false)
  // «Προωθήσεις» κλειδωμένες προς το παρόν για τα πλυντήρια (ανοιχτές μόνο για admin).
  const [isAdminUser, setIsAdminUser] = useState(false)
  // Κεντρικός κατάλογος βασικών υπηρεσιών — από τη βάση (admin-managed),
  // με fallback το hardcoded seed μέχρι να τρέξει το SQL.
  const [catalog, setCatalog] = useState<CatalogService[]>(CORE_SERVICES)
  // Χειροκίνητη κράτηση (ημερολόγιο).
  const [bookableServices, setBookableServices] = useState<BookableService[]>([])
  const [showManualForm, setShowManualForm] = useState(false)
  // Όνομα υπηρεσίας από τον ΚΑΤΑΛΟΓΟ — όχι id, ώστε ο πλυντηριάς να μπορεί
  // να περάσει ραντεβού και για υπηρεσία που δεν έχει ενεργοποιήσει στην πλατφόρμα.
  const [manualServiceName, setManualServiceName] = useState('')
  const [manualTime, setManualTime] = useState('10:00')
  const [manualFirstName, setManualFirstName] = useState('')
  const [manualLastName, setManualLastName] = useState('')
  const [manualPhone, setManualPhone] = useState('')
  const [manualSaving, setManualSaving] = useState(false)
  const [manualError, setManualError] = useState('')
  // Επεξεργασία υπάρχουσας ΧΕΙΡΟΚΙΝΗΤΗΣ κράτησης (tap στο ημερολόγιο).
  const [editingManual, setEditingManual] = useState<Booking | null>(null)
  const [manualDate, setManualDate] = useState('')
  const [manualDeleting, setManualDeleting] = useState(false)
  const [notifPermission, setNotifPermission] = useState<string>('default')
  const [chartPeriod, setChartPeriod] = useState<Period>('6M')
  const [chartMetric, setChartMetric] = useState<Metric>('revenue')
  const locationIdRef = useRef<string | null>(null)
  // Όλα τα πλυντήρια του ιδιοκτήτη (αν >1 → επιλογέας πάνω-πάνω, ένα-ένα).
  const [myLocations, setMyLocations] = useState<{ id: string; name: string; city: string }[]>([])
  const calendarDateRef = useRef<Date>(calendarDate)
  // Cleanup του realtime channel + polling interval (ορίζεται μέσα στο loadDashboard).
  const cleanupRef = useRef<(() => void) | null>(null)
  useEffect(() => { calendarDateRef.current = calendarDate }, [calendarDate])

  useEffect(() => {
    (async () => {
      // NATIVE (iOS/Android): έλεγχος της ΠΡΑΓΜΑΤΙΚΗΣ άδειας FCM, όχι του
      // web Notification API (που δεν υπάρχει στο native webview). Αλλιώς το
      // κουμπί «Ενεργοποίηση» ξαναεμφανιζόταν σε κάθε άνοιγμα του app.
      if (Capacitor.isNativePlatform()) {
        const granted = await nativePushGranted()
        setNotifPermission(granted ? 'granted' : 'default')
        return
      }
      if ('Notification' in window) {
        setNotifPermission(Notification.permission)
      }
    })()
  }, [])

  // Κλείδωμα body όσο είναι ανοιχτό bottom-sheet — fix για το iOS
  // «πεδία ορατά αλλά δεν πατιούνται» (hit-testing offset με keyboard).
  useBodyScrollLock(showManualForm || showExceptionPicker)

  // «Θυμήσου την τελευταία όψη»: μαρκάρω ότι ο χρήστης είναι στο dashboard,
  // ώστε την επόμενη φορά που ανοίγει το app να έρθει κατευθείαν εδώ.
  // ΜΟΝΟ όταν όντως έχει πλυντήριο — αλλιώς ένας πελάτης που έπεσε εδώ
  // θα κλειδωνόταν σε owner mode σε κάθε άνοιγμα του app.
  useEffect(() => {
    if (!location?.id) return
    try { localStorage.setItem('washio_mode', 'partner') } catch { /* ignore */ }
  }, [location?.id])

  const [notifBusy, setNotifBusy] = useState(false)

  const requestNotifications = async () => {
    if (notifBusy) return
    setNotifBusy(true)
    try {
      // NATIVE app (iOS/Android): εγγραφή μέσω FCM.
      if (Capacitor.isNativePlatform()) {
        const supabase = createClient()
        const { data: sess } = await supabase.auth.getSession()
        const userId = sess.session?.user?.id
        if (!userId) { alert(t('Χρειάζεται να είσαι συνδεδεμένος.')); return }
        const result = await registerNativePush(userId)
        setNotifPermission(result.ok ? 'granted' : 'denied')
        if (!result.ok) {
          const r = result.reason || t('άγνωστο')
          if (r.includes('not implemented') || r.includes('UNIMPLEMENTED')) {
            alert(t('Τρέχεις παλιό build χωρίς ειδοποιήσεις. Κάνε update από το TestFlight στο 1.0.2 (5).'))
          } else if (r.startsWith('permission')) {
            alert(t('Δεν δόθηκε άδεια. Ενεργοποίησέ τες από Ρυθμίσεις → Washio → Ειδοποιήσεις.'))
          } else {
            alert(t('Οι ειδοποιήσεις δεν ενεργοποιήθηκαν.') + '\n' + t('Λόγος:') + ' ' + r)
          }
        } else {
          selectionHaptic()
          alert(t('Οι ειδοποιήσεις ενεργοποιήθηκαν! ✅'))
        }
        return
      }

      // 1) WEB: υπάρχει καθόλου API ειδοποιήσεων;
      if (typeof Notification === 'undefined' || !('serviceWorker' in navigator) || !('PushManager' in window)) {
        alert(t('Η συσκευή σου δεν υποστηρίζει ειδοποιήσεις μέσα από το app. Δοκίμασε να ανοίξεις το washio.gr από τον browser (Safari/Chrome) και ενεργοποίησέ τες από εκεί.'))
        return
      }

      // 2) Άδεια χρήστη.
      const permission = await Notification.requestPermission()
      setNotifPermission(permission)
      if (permission !== 'granted') {
        const isDesktop = !/Mobi|Android|iPhone|iPad/i.test(navigator.userAgent)
        if (permission === 'denied' && isDesktop) {
          alert(t('Οι ειδοποιήσεις είναι μπλοκαρισμένες σε αυτόν τον browser για το washio.gr.\n\nΞεμπλόκαρέ τες: πάτησε το εικονίδιο 🔒 (ή ⚙️) αριστερά από τη διεύθυνση → «Ειδοποιήσεις» → «Να επιτρέπεται», μετά κάνε refresh και πάτησε ξανά «Ενεργοποίηση».'))
        } else if (permission === 'denied') {
          alert(t('Οι ειδοποιήσεις είναι μπλοκαρισμένες. Ενεργοποίησέ τες από τις Ρυθμίσεις του browser/συσκευής για το washio.gr και δοκίμασε ξανά.'))
        } else {
          alert(t('Οι ειδοποιήσεις δεν ενεργοποιήθηκαν. Δοκίμασε ξανά και πάτησε «Επιτρέπω» στο παράθυρο του browser.'))
        }
        return
      }

      // 3) Πραγματική εγγραφή push (service worker + subscription + αποθήκευση).
      const supabase = createClient()
      const { data: sess } = await supabase.auth.getSession()
      const userId = sess.session?.user?.id
      if (!userId) { alert(t('Χρειάζεται να είσαι συνδεδεμένος.')); return }

      const registration = await navigator.serviceWorker.register('/sw.js')
      const existing = await registration.pushManager.getSubscription()
      const subscription = existing || await registration.pushManager.subscribe({
        userVisibleOnly: true,
        applicationServerKey: process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY!,
      })

      const res = await fetch('/api/push/subscribe', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ subscription, userId }),
      })
      if (!res.ok) { alert(t('Κάτι πήγε στραβά στην εγγραφή. Δοκίμασε ξανά.')); return }

      selectionHaptic()
    } catch (err) {
      console.error('Notif enable error:', err)
      alert(t('Δεν ήταν δυνατή η ενεργοποίηση των ειδοποιήσεων σε αυτή τη συσκευή.'))
    } finally {
      setNotifBusy(false)
    }
  }

  const loadCalendarBookings = async (date: Date) => {
    if (!location?.id) return
    setCalendarLoading(true)
    const supabase = createClient()
    // ΤΟΠΙΚΗ ημερομηνία (όχι UTC): στο +3 το toISOString γύριζε την ΠΡΟΗΓΟΥΜΕΝΗ μέρα.
    const dateStr = ymdFromLocalDate(date)
    const { data } = await supabase
      .from('bookings')
      .select('id, slot_start_time, total_amount, status, duration_minutes, source, customer_name, customer_phone, service_id, stripe_payment_status, profiles(full_name), services(name)')
      .eq('location_id', location.id)
      .eq('slot_date', dateStr)
      .not('status', 'in', '("cancelled")')
      .order('slot_start_time', { ascending: true })
    setCalendarBookings((data as Booking[]) || [])
    setCalendarLoading(false)
  }

  useEffect(() => {
    if (activeTab === 'calendar') loadCalendarBookings(calendarDate)
  }, [activeTab, calendarDate, location])

  useEffect(() => {
    let disposed = false
    const loadDashboard = async () => {
      const supabase = createClient()
      const session = await getSessionResilient(supabase)
      const user = session?.user

      if (!user) {
        router.push('/login?redirect=%2Fdashboard')
        return
      }

      // Support mode: αν ο συνδεδεμένος είναι ADMIN και το URL έχει ?location=<id>,
      // φορτώνουμε ΕΚΕΙΝΟ το πλυντήριο (η DB πρόσβαση ανοίγει από τα RLS policies
      // του supabase/admin_support_access.sql). Αλλιώς: το δικό του σημείο.
      const supportLocationId = new URLSearchParams(window.location.search).get('location')
      const isSupport = isAdminEmail(user.email) && !!supportLocationId
      setSupportMode(isSupport)
      setIsAdminUser(isAdminEmail(user.email))

      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let ownerLocation: any = null
      if (isSupport) {
        const locationLoad = await supabase.from('locations').select(LOC_COLS).eq('id', supportLocationId).maybeSingle()
        if (locationLoad.error) console.error('Dashboard location load error')
        ownerLocation = locationLoad.data
      } else {
        // Self-heal: δένει ΟΛΑ τα πλυντήρια του email (αιτήσεις onboarding) που δεν έχουν owner.
        try { await fetch('/api/dashboard/claim', { method: 'POST' }) } catch { /* best-effort */ }
        // Ένας ιδιοκτήτης μπορεί να έχει ΠΟΛΛΑ πλυντήρια → φόρτωσε όλα, δείξε ένα-ένα.
        const { data: mine, error: mineErr } = await supabase
          .from('locations').select(LOC_COLS).eq('owner_id', user.id).order('created_at', { ascending: true })
        if (mineErr) console.error('Dashboard location load error')
        // + πλυντήρια όπου είναι ΜΕΛΟΣ (ιδιοκτήτης αλυσίδας — supabase/location_members.sql). Χωρίς πίνακα → τίποτα.
        let memberLocs: typeof mine = []
        try {
          const { data: mem, error: memErr } = await supabase.from('location_members').select('location_id').eq('user_id', user.id)
          const memIds = memErr ? [] : (mem || []).map(m => m.location_id as string).filter(id => !(mine || []).some(l => l.id === id))
          if (memIds.length) {
            const { data: ml } = await supabase.from('locations').select(LOC_COLS).in('id', memIds).order('name', { ascending: true })
            memberLocs = ml || []
          }
        } catch { /* ignore */ }
        const list = [...(mine || []), ...(memberLocs || [])]
        setMyLocations(list.map(l => ({ id: l.id as string, name: String(l.name || ''), city: String(l.city || '') })))
        // Επιλογή: ?loc=<id> → τελευταίο που άνοιξε (localStorage) → το πρώτο.
        let wanted = new URLSearchParams(window.location.search).get('loc')
        if (!wanted) { try { wanted = localStorage.getItem('ws_dash_loc') } catch { /* ignore */ } }
        ownerLocation = list.find(l => l.id === wanted) || list[0] || null
        if (ownerLocation?.id) { try { localStorage.setItem('ws_dash_loc', ownerLocation.id) } catch { /* ignore */ } }
      }

      setLocation(ownerLocation)

      if (!ownerLocation?.id) {
        setLoading(false)
        return
      }

      const locationId = ownerLocation.id
      locationIdRef.current = locationId

      // Μάνικες / θέσεις εξυπηρέτησης του πλυντηρίου.
      setCapacity(Math.max(1, Number((ownerLocation as { capacity?: number }).capacity) || 1))

      // Μόνο τελευταίοι 12 μήνες (όσο και η μεγαλύτερη περίοδος στατιστικών) και
      // έως 5000 γραμμές — πριν: ΟΛΕΣ οι κρατήσεις χωρίς όριο (Supabase κόβει
      // σιωπηλά στις 1000 → λάθος στατιστικά, βαρύ φορτίο κάθε 30'').
      const sinceYmd = (() => { const d = new Date(); d.setMonth(d.getMonth() - 12); return ymdFromLocalDate(d) })()
      const BK_COLS = `id, booking_ref, slot_date, slot_start_time, total_amount, status, service_id, user_id, created_at, stripe_payment_status, deposit_amount, source, customer_name, customer_phone, duration_minutes, coupon_amount, addons, service_price, services(name, ${RANGE_SVC_COLS}), profiles(full_name)`
      const bkQuery = (cols: string) => supabase.from('bookings')
        .select(cols)
        .eq('location_id', locationId)
        .gte('slot_date', sinceYmd)
        .order('created_at', { ascending: false })
        .range(0, 4999)
      // checked_in_at (QR check-in) — αν δεν έχει τρέξει ακόμα το supabase/checkin.sql, χωρίς αυτό.
      const loadBookings = async () => {
        const r = await bkQuery(BK_COLS + ', checked_in_at, car_plate, car_model, is_taxi')
        if (!r.error) return r
        const r2 = await bkQuery(BK_COLS + ', checked_in_at, car_plate, car_model')
        return r2.error ? await bkQuery(BK_COLS) : r2
      }

      const [bookingsRes, addonsRes, servicesRes, locationAddonsRes, hoursRes, staffRes, reviewsRes] = await Promise.all([
        loadBookings(),
        supabase.from('addons').select('id, name, price, sort_order').eq('is_active', true).order('sort_order', { ascending: true }),
        supabase.from('services').select('id, name, price, price_moto, price_suv, duration_minutes, display_duration_minutes, is_active, is_range, price_min, price_max, price_min_suv, price_max_suv, sort_order').eq('location_id', locationId).order('sort_order', { ascending: true }),
        supabase.from('location_addons').select('addon_id, price_override, note').eq('location_id', locationId)
          .then(r => r.error ? supabase.from('location_addons').select('addon_id, price_override').eq('location_id', locationId) : r),
        supabase.from('location_hours').select('id, day_of_week, is_closed, open_time, close_time, open_time2, close_time2').eq('location_id', locationId).order('day_of_week', { ascending: true }),
        supabase.from('staff').select('id, full_name, role, phone').eq('location_id', locationId).order('created_at', { ascending: false }),
        supabase.from('reviews').select('id, rating, comment, created_at').eq('location_id', locationId).order('created_at', { ascending: false }),
      ])

      setBookings((bookingsRes.data as unknown as Booking[]) || [])

      const allAddons = (addonsRes.data as any[]) || []
      const locationAddonsMap: Record<string, any> = {}
      ;(locationAddonsRes.data || []).forEach((a: any) => { locationAddonsMap[a.addon_id] = a })
      const activeIds = new Set(Object.keys(locationAddonsMap))

      setServices(allAddons.map((a: any) => ({
        id: a.id,
        service_name: a.name,
        price: a.price,
        price_override: locationAddonsMap[a.id]?.price_override ?? undefined,
        note: locationAddonsMap[a.id]?.note || '',
        price_moto: (servicesRes.data as any[]).find((s: any) => s.id === a.id)?.price_moto ?? undefined,
        is_active: activeIds.has(a.id),
      })))

      // Βασικές υπηρεσίες του πλυντηρίου (τιμές, ενεργές/ανενεργές, ημερολόγιο).
      setBookableServices(((servicesRes.data as any[]) || []).map(s => ({
        id: s.id,
        name: s.name,
        price: Number(s.price) || 0,
        price_moto: s.price_moto != null ? Number(s.price_moto) : null,
        price_suv: s.price_suv != null ? Number(s.price_suv) : null,
        duration_minutes: Math.max(30, Number(s.duration_minutes) || 30),
        display_duration_minutes: s.display_duration_minutes != null ? Number(s.display_duration_minutes) : null,
        is_range: s.is_range === true,
        price_min: s.price_min != null ? Number(s.price_min) : null,
        price_max: s.price_max != null ? Number(s.price_max) : null,
        price_min_suv: s.price_min_suv != null ? Number(s.price_min_suv) : null,
        price_max_suv: s.price_max_suv != null ? Number(s.price_max_suv) : null,
        is_active: s.is_active !== false,
      })))

      setStaff((staffRes.data as StaffMember[]) || [])
      setReviews((reviewsRes.data as Review[]) || [])
      // Με το όνομα του πελάτη («Γιώργος Π.») — best-effort, μένουν οι κριτικές χωρίς όνομα αν αποτύχει.
      fetch(`/api/reviews?location=${locationId}`).then(r => r.json()).then(j => { if (!disposed && Array.isArray(j?.reviews)) setReviews(j.reviews as Review[]) }).catch(() => {})
      if ((hoursRes.data as any[] | null)?.length) {
        const normalizedHours = (hoursRes.data as any[]).map(h => ({
          id: h.id,
          day_of_week: h.day_of_week,
          is_open: !h.is_closed,
          open_time: h.open_time,
          close_time: h.close_time,
          open_time2: h.open_time2 ? String(h.open_time2).slice(0, 5) : null,
          close_time2: h.close_time2 ? String(h.close_time2).slice(0, 5) : null,
        }))
        setHours(normalizedHours)
      }

      const { data: exceptionsData } = await supabase
        .from('location_hours_exceptions')
        .select('id, exception_date, periods, is_closed, closed_from, closed_to')
        .eq('location_id', locationId)
        .order('exception_date', { ascending: true })
      setExceptions((exceptionsData as HourException[]) || [])

      // Κεντρικός κατάλογος βασικών υπηρεσιών (admin-managed).
      const { data: catalogData } = await supabase
        .from('service_catalog')
        .select('name, duration_minutes, vehicles, is_range')
        .eq('is_active', true)
        .order('sort_order', { ascending: true })
      if (catalogData && catalogData.length > 0) {
        setCatalog(catalogData.map((c: any) => ({
          name: c.name,
          duration_minutes: Math.max(30, Number(c.duration_minutes) || 30),
          vehicles: (Array.isArray(c.vehicles) ? c.vehicles : ['ΙΧ', 'SUV']) as CatalogService['vehicles'],
          is_range: c.is_range === true,
        })))
      }

      setLoading(false)

      const locationName = ownerLocation.name
      const channel = supabase.channel(`bookings-changes-${locationId}`)
        .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'bookings', filter: `location_id=eq.${locationId}` },
          (payload) => {
            console.log('NEW BOOKING RECEIVED:', payload)
            const nb = payload.new as Booking
            setBookings(prev => [nb, ...prev])
            setNewBookingsCount(prev => prev + 1)
            triggerNewBookingAlert(locationName)
            // Νέα κράτηση → εμφανίζεται ΑΜΕΣΩΣ στο calendar αν αφορά τη μέρα που βλέπει ο πρατηριούχος.
            const viewedDate = ymdFromLocalDate(calendarDateRef.current)
            if ((nb as any).slot_date === viewedDate && nb.status !== 'cancelled' && (nb.status as string) !== 'no_show') {
              setCalendarBookings(prev => {
                if (prev.some(b => b.id === nb.id)) return prev
                return [...prev, nb].sort((a, b) =>
                  ((a as any).slot_start_time || '').localeCompare((b as any).slot_start_time || ''))
              })
            }
          })
        .on('postgres_changes', { event: 'UPDATE', schema: 'public', table: 'bookings', filter: `location_id=eq.${locationId}` },
          (payload) => {
            console.log('BOOKING UPDATED:', payload)
            setBookings(prev => prev.map(b => b.id === payload.new.id ? { ...b, ...payload.new } : b))
            // Ακύρωση / no-show → φεύγει ΑΜΕΣΩΣ από το calendar του πρατηριούχου.
            const newStatus = (payload.new as Booking).status
            setCalendarBookings(prev =>
              (newStatus === 'cancelled' || newStatus === 'no_show')
                ? prev.filter(b => b.id !== payload.new.id)
                : prev.map(b => b.id === payload.new.id ? { ...b, ...payload.new } : b)
            )
          })
        .subscribe((status, err) => {
          console.log('Realtime subscription status:', status)
          if (err) console.error('Realtime error:', err)
        })

      const interval = setInterval(async () => {
        // ΙΔΙΟ select με το αρχικό — αλλιώς το auto-refresh έσβηνε τα πεδία
        // πληρωμής (μετρητά/κάρτα, source, customer_name) κάθε 30''.
        const { data } = await loadBookings()
        if (data) setBookings(data as unknown as Booking[])
      }, 30000)

      // Αν το component ξε-mount-άρισε όσο φορτώναμε, καθάρισε αμέσως.
      if (disposed) { supabase.removeChannel(channel); clearInterval(interval); return }
      cleanupRef.current = () => { supabase.removeChannel(channel); clearInterval(interval) }
    }
    loadDashboard()
    // ΠΡΑΓΜΑΤΙΚΟ cleanup του effect (πριν, το return ήταν μέσα στην async
    // συνάρτηση και δεν έτρεχε ποτέ → leak channel + interval σε κάθε mount).
    return () => {
      disposed = true
      cleanupRef.current?.()
      cleanupRef.current = null
    }
  }, [router])

  // Κράτηση που «έγινε»: όχι ακυρωμένη / no-show και πέρασε η ώρα της (ή σημειώθηκε ολοκληρωμένη).
  // Ίδιος κανόνας με τα «Έσοδα μήνα» — το status 'completed' σπάνια μπαίνει, οπότε δεν αρκεί μόνο του.
  const isDone = (b: Booking) => b.status !== 'cancelled' && b.status !== 'no_show' && (b.status === 'completed'
    || (!!b.slot_date && !!b.slot_start_time && Date.now() >= athensEpoch(b.slot_date, b.slot_start_time) + (Number(b.duration_minutes) || 30) * 60_000))
  // Έσοδα πλυντηρίου ανά κράτηση: τιμή − κουπόνι (το κουπόνι το απορροφά το πλυντήριο).
  // Πακέτο/δώρο: όλη η τιμή (το μέρος του δώρου το πληρώνει το Washio, τη διαφορά ο πελάτης).
  const revOf = (b: Booking) => b.stripe_payment_status === 'pack' ? Math.max(0, Number(b.total_amount || 0))
    : Math.max(0, Number(b.total_amount || 0) - (Number(b.coupon_amount) || 0))

  // Chart data based on period and metric
  const chartData = useMemo(() => {
    const now = new Date()

    if (chartPeriod === '7D' || chartPeriod === '30D') {
      const days = chartPeriod === '7D' ? 7 : 30
      const points = Array.from({ length: days }, (_, i) => {
        const d = new Date(now)
        d.setDate(now.getDate() - (days - 1 - i))
        const dateStr = ymdFromLocalDate(d)
        return {
          label: `${d.getDate()}/${d.getMonth() + 1}`,
          dateStr,
          revenue: 0,
          bookings: 0,
        }
      })
      bookings.forEach(b => {
        if (!b.slot_date) return
        const point = points.find(p => p.dateStr === b.slot_date)
        if (!point) return
        if (b.status !== 'cancelled' && b.status !== 'no_show') point.bookings++
        if (isDone(b)) point.revenue += revOf(b)
      })
      return points.map(({ label, revenue, bookings: bCount }) => ({ label, revenue, bookings: bCount }))
    }

    const months = chartPeriod === '3M' ? 3 : chartPeriod === '6M' ? 6 : 12
    const points = Array.from({ length: months }, (_, i) => {
      const d = new Date(now.getFullYear(), now.getMonth() - (months - 1 - i), 1)
      const key = `${d.getFullYear()}-${d.getMonth()}`
      return { key, label: d.toLocaleDateString(dl, { month: 'short', timeZone: 'Europe/Athens' }), revenue: 0, bookings: 0 }
    })
    bookings.forEach(b => {
      if (!b.slot_date) return
      // Από το string (YYYY-MM-DD), χωρίς μετατροπή ζώνης ώρας.
      const [yy, mm] = b.slot_date.split('-').map(Number)
      const key = `${yy}-${(mm || 1) - 1}`
      const point = points.find(p => p.key === key)
      if (!point) return
      if (b.status !== 'cancelled' && b.status !== 'no_show') point.bookings++
      if (isDone(b)) point.revenue += revOf(b)
    })
    return points.map(({ label, revenue, bookings: bCount }) => ({ label, revenue, bookings: bCount }))
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [bookings, chartPeriod, dl])

  const avgRating = useMemo(() => {
    if (!reviews.length) return 0
    return reviews.reduce((sum, r) => sum + Number(r.rating || 0), 0) / reviews.length
  }, [reviews])

  const monthStart = new Date(new Date().getFullYear(), new Date().getMonth(), 1)
  const monthlyBookings = bookings.filter(b => b.slot_date && new Date(b.slot_date) >= monthStart)
  // Έσοδα μήνα = κρατήσεις που έγιναν (όχι ακυρωμένες / no-show) και πέρασε η ώρα τους.
  // (Πριν: status === 'completed' — δεν υπάρχει στη βάση → έδειχνε πάντα €0.)
  const monthlyRevenue = monthlyBookings.filter(b => b.status !== 'cancelled' && b.status !== 'no_show'
    && !!b.slot_date && !!b.slot_start_time
    && Date.now() >= athensEpoch(b.slot_date, b.slot_start_time) + (Number(b.duration_minutes) || 30) * 60_000).reduce((sum, b) => sum + Math.max(0, Number(b.total_amount || 0) - (Number(b.coupon_amount) || 0)), 0)
  const todayBookings = bookings.filter(b => b.slot_date === ymdFromLocalDate(new Date()))

  const statusClass = (status?: string) => {
    if (status === 'pending') return 'bg-amber-50 text-amber-600'
    if (status === 'confirmed') return 'bg-blue-50 text-blue-600'
    if (status === 'completed') return 'bg-green-50 text-green-600'
    if (status === 'cancelled') return 'bg-red-100 text-red-700'
    if (status === 'no_show') return 'bg-red-50 text-red-500'
    return 'bg-gray-50 text-gray-500'
  }

  const statusLabel = (status?: string) => {
    if (status === 'pending') return t('Εκκρεμεί')
    if (status === 'confirmed') return t('Επιβεβαιώθηκε')
    if (status === 'completed') return t('Ολοκληρώθηκε')
    if (status === 'cancelled') return t('Ακυρώθηκε')
    if (status === 'no_show') return t('Δεν ήρθε')
    return status || '—'
  }

  const toggleAddon = async (service: DashboardService) => {
    const supabase = createClient()
    if (service.is_active) {
      await supabase.from('location_addons').delete().eq('location_id', location.id).eq('addon_id', service.id)
      setServices(prev => prev.map(s => s.id === service.id ? { ...s, is_active: false, price_override: undefined } : s))
    } else {
      await supabase.from('location_addons').insert({ location_id: location.id, addon_id: service.id })
      setServices(prev => prev.map(s => s.id === service.id ? { ...s, is_active: true } : s))
    }
  }

  const updatePriceOverride = async (service: DashboardService, val: number) => {
    const supabase = createClient()
    await supabase.from('location_addons').update({ price_override: val }).eq('location_id', location.id).eq('addon_id', service.id)
    setServices(prev => prev.map(s => s.id === service.id ? { ...s, price_override: val } : s))
  }

  // Σύντομη σημείωση πρόσθετου (έως 40 χαρακτήρες) — φαίνεται διακριτικά κάτω από το όνομα στο καλάθι του πελάτη.
  const updateAddonNote = async (service: DashboardService, raw: string) => {
    const note = raw.trim().slice(0, 40)
    if (note === (service.note || '')) return
    const supabase = createClient()
    const { error } = await supabase.from('location_addons').update({ note: note || null }).eq('location_id', location.id).eq('addon_id', service.id)
    if (!error) setServices(prev => prev.map(s => s.id === service.id ? { ...s, note } : s))
  }

  const saveHours = async () => {
    if (!location?.id) return
    // Έλεγχος 2ου ωραρίου: πρέπει να ξεκινά ΜΕΤΑ το τέλος του 1ου και να τελειώνει μετά την έναρξή του.
    const bad = hours.find(h => h.is_open && h.open_time2 && h.close_time2 &&
      (String(h.open_time2).slice(0, 5) < String(h.close_time).slice(0, 5) || String(h.close_time2).slice(0, 5) <= String(h.open_time2).slice(0, 5)))
    if (bad) { alert(t('Το 2ο ωράριο πρέπει να ξεκινά μετά το τέλος του 1ου.')); return }
    setSavingHours(true)
    const supabase = createClient()
    // Delete + insert αντί για upsert onConflict — δεν εξαρτάται από unique
    // constraint στον πίνακα (που έλειπε και έσκαγε με 400).
    const { error: delErr } = await supabase.from('location_hours').delete().eq('location_id', location.id)
    if (delErr) { setSavingHours(false); alert(t('Σφάλμα αποθήκευσης ωραρίου: ') + delErr.message); return }
    const rows = hours.map(row => ({
      location_id: location.id,
      day_of_week: row.day_of_week,
      is_closed: !row.is_open,
      open_time: row.open_time,
      close_time: row.close_time,
      open_time2: row.is_open && row.open_time2 && row.close_time2 ? row.open_time2 : null,
      close_time2: row.is_open && row.open_time2 && row.close_time2 ? row.close_time2 : null,
    }))
    const { error: insErr } = await supabase.from('location_hours').insert(rows)
    setSavingHours(false)
    if (insErr) { alert(t('Σφάλμα αποθήκευσης ωραρίου: ') + insErr.message); return }
    alert(t('Το ωράριο αποθηκεύτηκε ✅'))
  }

  const saveException = async () => {
    if (!location?.id || !exceptionDate) return
    if (exceptionMode === 'hours' && exceptionFrom >= exceptionTo) return
    const supabase = createClient()
    // Μία γραμμή ανά μέρα του διαστήματος (έως 92 μέρες).
    const days: string[] = []
    const endStr = exceptionEnd && exceptionEnd > exceptionDate ? exceptionEnd : exceptionDate
    for (let d = new Date(exceptionDate + 'T12:00:00Z'), i = 0; i < 92; i++, d.setUTCDate(d.getUTCDate() + 1)) {
      const k = d.toISOString().slice(0, 10)
      if (k > endStr) break
      days.push(k)
    }
    await supabase.from('location_hours_exceptions').upsert(days.map(day => ({
      location_id: location.id,
      exception_date: day,
      periods: [],
      is_closed: exceptionMode === 'day',
      closed_from: exceptionMode === 'hours' ? exceptionFrom : null,
      closed_to: exceptionMode === 'hours' ? exceptionTo : null,
    })), { onConflict: 'location_id,exception_date' })

    const { data } = await supabase
      .from('location_hours_exceptions')
      .select('id, exception_date, periods, is_closed, closed_from, closed_to')
      .eq('location_id', location.id)
      .order('exception_date', { ascending: true })
    setExceptions((data as HourException[]) || [])
    setShowExceptionPicker(false)
    setExceptionDate('')
    setExceptionEnd('')
    setExceptionMode('day')
    setExceptionFrom('12:00')
    setExceptionTo('15:00')
  }

  // Ενημέρωση βασικής υπηρεσίας (τιμές ΙΧ/SUV/Μοτο, ενεργή/ανενεργή).
  const updateBaseService = async (id: string, patch: Partial<BookableService>) => {
    const supabase = createClient()
    const { error } = await supabase.from('services').update(patch).eq('id', id)
    if (!error) {
      setBookableServices(prev => prev.map(s => s.id === id ? { ...s, ...patch } : s))
      selectionHaptic()
    } else {
      errorHaptic()
    }
  }

  // Toggle βασικής υπηρεσίας από τον ΚΕΝΤΡΙΚΟ κατάλογο.
  // Αν το σημείο δεν έχει ακόμα τη συγκεκριμένη υπηρεσία, δημιουργείται server-side.
  // OPTIMISTIC: το toggle γυρνάει ΑΜΕΣΩΣ — αν αποτύχει ο server, επανέρχεται με μήνυμα.
  const toggleCoreService = async (name: string, existingId: string | null, nextActive: boolean) => {
    if (!location?.id) return
    // Υπάρχον row + απενεργοποίηση → απλό update.
    if (existingId && !nextActive) {
      setBookableServices(prev => prev.map(s => s.id === existingId ? { ...s, is_active: false } : s))
      await updateBaseService(existingId, { is_active: false })
      return
    }
    // Optimistic: το toggle ανάβει ΑΜΕΣΩΣ — χωρίς αναμονή server.
    if (existingId) {
      setBookableServices(prev => prev.map(s => s.id === existingId ? { ...s, is_active: nextActive } : s))
    } else {
      // Placeholder με κενό id: ο διακόπτης δείχνει ενεργός, τα πεδία τιμών
      // εμφανίζονται μόλις έρθει το πραγματικό row από τον server.
      setBookableServices(prev => [...prev, {
        id: '',
        name,
        price: 0,
        price_moto: null,
        price_suv: null,
        duration_minutes: catalog.find(c => c.name === name)?.duration_minutes || 30,
        is_active: true,
      }])
    }
    selectionHaptic()

    // Επαναφορά του optimistic state σε αποτυχία.
    const revert = () => setBookableServices(prev => prev
      .filter(s => !(s.id === '' && s.name === name))
      .map(s => s.id === existingId ? { ...s, is_active: !nextActive } : s))

    try {
      const res = await fetch('/api/services/toggle', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ locationId: location.id, name, active: nextActive }),
      })
      // Ασφαλές parse: αν ο server γυρίσει μη-JSON (crash page), να ΦΑΝΕΙ το σφάλμα.
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      let json: { service?: any; error?: string } = {}
      try { json = await res.json() } catch { json = { error: `${t('Σφάλμα server')} (HTTP ${res.status})` } }
      if (!res.ok || !json.service) {
        revert()
        errorHaptic()
        // Το σφάλμα πρέπει να ΦΑΙΝΕΤΑΙ — όχι σιωπηλή δόνηση.
        alert(`${t('Δεν ενεργοποιήθηκε η υπηρεσία:')} ${json.error || t('άγνωστο σφάλμα')}`)
        return
      }
      const svc = json.service
      setBookableServices(prev => {
        const cleaned = prev.filter(s => !(s.id === '' && s.name === name))
        const exists = cleaned.some(s => s.id === svc.id)
        const mapped: BookableService = {
          id: svc.id,
          name: svc.name,
          price: Number(svc.price) || 0,
          price_moto: svc.price_moto != null ? Number(svc.price_moto) : null,
          price_suv: svc.price_suv != null ? Number(svc.price_suv) : null,
          duration_minutes: Math.max(30, Number(svc.duration_minutes) || 30),
          is_active: !!svc.is_active,
        }
        return exists ? cleaned.map(s => s.id === svc.id ? mapped : s) : [...cleaned, mapped]
      })
    } catch {
      revert()
      errorHaptic()
      alert(t('Δεν ενεργοποιήθηκε η υπηρεσία: πρόβλημα σύνδεσης. Δοκίμασε ξανά.'))
    }
  }

  const saveCapacity = async () => {
    if (!location?.id) return
    setSavingCapacity(true)
    const supabase = createClient()
    const { error } = await supabase.from('locations')
      .update({ capacity })
      .eq('id', location.id)
    setSavingCapacity(false)
    if (!error) {
      setCapacitySaved(true)
      setTimeout(() => setCapacitySaved(false), 2000)
    } else {
      errorHaptic()
    }
  }

  // «Δεν εμφανίστηκε» — από 15' μετά την ώρα μέχρι το τέλος της ημέρας του ραντεβού (ο server το επιβάλλει).
  const markNoShow = async (b: Booking) => {
    if (!confirm(t('Ο πελάτης δεν εμφανίστηκε; Η κράτηση θα σημανθεί ως no-show.'))) return
    const res = await fetch('/api/bookings/no-show', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ bookingId: b.id }),
    }).catch(() => null)
    const error = !res || !res.ok
    // Αν έληξε το περιθώριο: κανένα μήνυμα — απλώς εξαφανίζεται το κουμπί.
    setNowTick(Date.now())
    if (!error) {
      setBookings(prev => prev.map(x => x.id === b.id ? { ...x, status: 'no_show' } : x))
      setCalendarBookings(prev => prev.map(x => x.id === b.id ? { ...x, status: 'no_show' } : x))
      selectionHaptic()
    } else {
      errorHaptic()
    }
  }

  // «Δεν εμφανίστηκε»: από 15' μετά την ώρα μέχρι 23:59 της ημέρας του ραντεβού (ώρα Ελλάδας).
  // Αν δεν πατηθεί μέχρι τότε → η κράτηση θεωρείται ολοκληρωμένη (μετράει κανονικά).
  const [nowTick, setNowTick] = useState(() => Date.now())
  // QR check-in: σκάνερ κάμερας (κουμπί πάνω δεξιά).
  const [scanOpen, setScanOpen] = useState(false)
  useEffect(() => {
    const iv = setInterval(() => setNowTick(Date.now()), 30_000)
    // Η εφαρμογή στο παρασκήνιο «παγώνει» το ρολόι → ανανέωση μόλις ξανανοίξει (αλλιώς έμενε το χθεσινό «Δεν εμφανίστηκε»).
    const wake = () => { if (document.visibilityState === 'visible') setNowTick(Date.now()) }
    document.addEventListener('visibilitychange', wake); window.addEventListener('focus', wake)
    return () => { clearInterval(iv); document.removeEventListener('visibilitychange', wake); window.removeEventListener('focus', wake) }
  }, [])
  const canMarkNoShow = (b: Booking): boolean => {
    if (b.checked_in_at) return false // σκαναρίστηκε → ήρθε
    if (b.status !== 'confirmed' && b.status !== 'pending') return false
    if (!b.slot_date || !b.slot_start_time) return false
    const start = athensEpoch(b.slot_date, b.slot_start_time)
    return nowTick >= start + NO_SHOW_FROM_MIN * 60_000 && nowTick <= noShowDeadline(b.slot_date, b.slot_start_time)
  }

  // Πολύ αχνό φόντο γραμμής: πράσινο = ολοκληρώθηκε · κόκκινο = δεν ήρθε.
  // Ποσό προς εμφάνιση: υπηρεσία εύρους → «€50–80» (ΟΧΙ ο μέσος όρος· η προμήθεια υπολογίζεται στο backend).
  const amountLabel = (b: Booking): string => {
    const rl = rangeLabel(b.total_amount, b.services, b.service_price)
    return rl ? `€${rl}` : `€${Math.max(0, Number(b.total_amount || 0) - (Number(b.coupon_amount) || 0)).toFixed(0)}`
  }
  const rowBg = (es: string) => es === 'completed' ? '#F3FBF6' : es === 'no_show' ? '#FDF4F4' : undefined

  // Κατάσταση προς εμφάνιση: ενεργή κράτηση της οποίας πέρασε η ώρα λήξης → «Ολοκληρώθηκε».
  // (Στη βάση μένει confirmed· το «Δεν εμφανίστηκε» μένει διαθέσιμο μέχρι το όριο των 5 ωρών.)
  const effStatus = (b: Booking): string => {
    const st = String(b.status || '')
    if (b.checked_in_at && st !== 'cancelled') return 'completed' // σκαναρίστηκε το QR → ήρθε
    if ((st === 'confirmed' || st === 'pending') && b.slot_date && b.slot_start_time) {
      const end = athensEpoch(b.slot_date, b.slot_start_time) + (Number(b.duration_minutes) || 30) * 60_000
      if (nowTick >= end) return 'completed'
    }
    return st
  }
  // «Όλες»: άνοιξε στην επόμενη κράτηση (από τώρα) (πάνω οι προηγούμενες, κάτω οι επόμενες).
  useEffect(() => {
    if (activeTab !== 'bookings' || bookingsView !== 'all' || focusBookingId) return
    const now = nowSlotKey()
    const list = bookings.filter(b => filterStatus === 'all' || effStatus(b) === filterStatus).sort((a, b) => slotKey(a).localeCompare(slotKey(b)))
    const target = list.find(b => slotKey(b) >= now) || list[list.length - 1]
    if (!target) return
    const t1 = setTimeout(() => {
      const el = document.getElementById(`bk-${target.id}`)
      if (el) window.scrollTo({ top: el.getBoundingClientRect().top + window.scrollY - 120, behavior: 'auto' })
    }, 60)
    return () => clearTimeout(t1)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- μόνο όταν ανοίγει η «Όλες» ή αλλάζει το φίλτρο
  }, [activeTab, bookingsView, filterStatus])


  const openManualForm = () => {
    // Μετά από επεξεργασία → καθαρή φόρμα. Αλλιώς κράτα ό,τι είχε γράψει (δεν «σβήνεται» το όνομα αν κλείσει/ξανανοίξει).
    if (editingManual) { setManualFirstName(''); setManualLastName(''); setManualPhone('') }
    setEditingManual(null)
    setManualServiceName(prev => prev || bookableServices.find(s => s.is_active)?.name || '')
    setManualDate(ymdFromLocalDate(calendarDate))
    setManualError('')
    setShowManualForm(true)
    lightTap()
  }

  // Tap σε χειροκίνητη κράτηση → ίδια φόρμα, προσυμπληρωμένη, με αλλαγή ημερομηνίας + διαγραφή.
  const openEditManual = (b: Booking) => {
    if (b.source !== 'manual') return
    const full = (b.customer_name || '').trim()
    const sp = full.indexOf(' ')
    setEditingManual(b)
    setManualServiceName(b.services?.name || bookableServices.find(s => s.is_active)?.name || '')
    setManualTime((b.slot_start_time || '10:00').slice(0, 5))
    setManualFirstName(sp === -1 ? full : full.slice(0, sp))
    setManualLastName(sp === -1 ? '' : full.slice(sp + 1))
    setManualPhone(b.customer_phone || '')
    setManualDate(ymdFromLocalDate(calendarDate))
    setManualError('')
    setShowManualForm(true)
    lightTap()
  }

  const deleteManualBooking = async () => {
    if (!editingManual) return
    if (!confirm(t('Διαγραφή αυτού του ραντεβού; Η ώρα θα ελευθερωθεί.'))) return
    setManualDeleting(true)
    setManualError('')
    try {
      const res = await fetch('/api/bookings/update-manual', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: editingManual.id, action: 'delete' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { setManualError(json.error || t('Κάτι πήγε στραβά.')); return }
      selectionHaptic()
      setShowManualForm(false)
      setEditingManual(null)
      setCalendarBookings(prev => prev.filter(x => x.id !== editingManual.id))
    } catch {
      setManualError(t('Κάτι πήγε στραβά. Δοκίμασε ξανά.'))
    } finally {
      setManualDeleting(false)
    }
  }

  const createManualBooking = async () => {
    // Υποχρεωτικά ΜΟΝΟ υπηρεσία + ώρα. Όνομα / επίθετο / κινητό: ό,τι έχει (ή τίποτα).
    if (!location?.id || !manualServiceName || !manualTime) {
      setManualError(t('Διάλεξε υπηρεσία και ώρα.'))
      return
    }
    setManualSaving(true)
    setManualError('')
    try {
      const dateStr = manualDate || ymdFromLocalDate(calendarDate)
      const payload = {
        serviceName: manualServiceName,
        slotDate: dateStr,
        slotStartTime: manualTime,
        customerName: `${manualFirstName.trim()} ${manualLastName.trim()}`.trim() || manualPhone.trim() || t('Πελάτης'),
        customerPhone: manualPhone.trim() || null,
      }
      const res = editingManual
        ? await fetch('/api/bookings/update-manual', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ bookingId: editingManual.id, action: 'update', ...payload }),
          })
        : await fetch('/api/bookings/create-manual', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ locationId: location.id, ...payload }),
          })
      const json = await res.json()
      if (!res.ok) {
        setManualError(json.error || t('Κάτι πήγε στραβά.'))
        setManualSaving(false)
        return
      }
      selectionHaptic()
      setShowManualForm(false)
      setEditingManual(null)
      setManualFirstName(''); setManualLastName(''); setManualPhone('')
      await loadCalendarBookings(calendarDate)
    } catch {
      setManualError(t('Κάτι πήγε στραβά. Δοκίμασε ξανά.'))
    } finally {
      setManualSaving(false)
    }
  }

  // Διαγραφή μίας μέρας ή ολόκληρου διαστήματος (date → dateTo).
  const deleteException = async (date: string, dateTo?: string) => {
    if (!location?.id) return
    const to = dateTo || date
    const supabase = createClient()
    await supabase.from('location_hours_exceptions')
      .delete().eq('location_id', location.id).gte('exception_date', date).lte('exception_date', to)
    setExceptions(prev => prev.filter(e => e.exception_date < date || e.exception_date > to))
  }

  const addStaff = async () => {
    if (!location?.id || !newStaffName.trim() || !newStaffPhone.trim()) return
    const supabase = createClient()
    const { data } = await supabase.from('staff')
      .insert({ location_id: location.id, full_name: newStaffName.trim(), role: newStaffRole, phone: newStaffPhone.trim() })
      .select('id, full_name, role, phone').single()
    if (data) setStaff(prev => [data as StaffMember, ...prev])
    setNewStaffName(''); setNewStaffRole('Τεχνικός'); setNewStaffPhone('')
  }

  const deleteStaff = async (id: string) => {
    const supabase = createClient()
    await supabase.from('staff').delete().eq('id', id)
    setStaff(prev => prev.filter(s => s.id !== id))
  }

  const cancelBooking = async (id: string) => {
    // Πάντα μέσω API: κάνει το Stripe refund (αν ήταν κάρτα), ενημερώνει
    // τον πελάτη με email και ανοίγει το slot. Ποτέ απευθείας update.
    const b = bookings.find(x => x.id === id)
    const who = [(b as any)?.car_plate, (b as any)?.slot_start_time?.slice(0, 5)].filter(Boolean).join(' · ')
    if (!confirm(`${t('Ακύρωση κράτησης')}${who ? ` (${who})` : ''}${t(';')}\n\n${t('Ο πελάτης θα ενημερωθεί με email και η ώρα θα ελευθερωθεί. Δεν αναιρείται.')}`)) return
    try {
      const res = await fetch('/api/bookings/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ bookingId: id, reason: 'owner_cancelled' }),
      })
      const json = await res.json().catch(() => ({}))
      if (!res.ok) { alert(json.error || t('Η ακύρωση δεν ολοκληρώθηκε.')); return }
      setBookings(prev => prev.map(b => b.id === id ? { ...b, status: 'cancelled' } : b))
    } catch {
      alert(t('Πρόβλημα σύνδεσης. Η κράτηση ΔΕΝ ακυρώθηκε.'))
    }
  }

  if (loading) return <main className="min-h-screen bg-white flex items-center justify-center"><WashioLoader /></main>
  if (!location?.id) return (
    <main className="min-h-screen bg-white flex flex-col items-center justify-center gap-4 px-6 text-center">
      <p className="text-sm text-gray-500">{t('Δεν έχεις συνδεδεμένο πλυντήριο.')}</p>
      <button
        onClick={() => {
          try { localStorage.setItem('washio_mode', 'customer') } catch { /* ignore */ }
          router.push('/')
        }}
        className="h-11 px-5 rounded-xl bg-gray-900 text-white text-[13px] font-semibold"
      >
        {t('Επιστροφή στην εφαρμογή')}
      </button>
    </main>
  )

  const navTabs = ([
            ['overview', t('Επισκόπηση')],
            ['bookings', `${t('Κρατήσεις')}${newBookingsCount > 0 ? ` (${newBookingsCount})` : ''}`],
            ['calendar', t('Ημερολόγιο')],
            ['services', t('Υπηρεσίες')],
            ['promotions', `${isAdminUser ? '' : '🔒 '}${t('Προωθήσεις')}`],
            ...(suppliesOn ? [['supplies', t('Προμήθειες')]] : []),
            ['hours', t('Ωράριο')],
            ['settings', t('Ρυθμίσεις')],
            ['feedback', 'Feedback'],
            ['updates', `${t('Ενημερώσεις')}${unreadUpdates > 0 ? ` (${unreadUpdates})` : ''}`],
          ] as [TabKey, string][])

  return (
    <main className="min-h-screen" style={{ background: '#F5FAFC' }}>
      <PushInit />
      {/* ── Desktop: σκούρο navy sidebar (σε κινητό μένουν οι καρτέλες πάνω) ── */}
      <aside className="hidden lg:flex fixed inset-y-0 left-0 z-30 w-[232px] flex-col px-3 pt-6 pb-4" style={{ background: 'linear-gradient(180deg, #10182A 0%, #0E2033 100%)' }}>
        <div className="flex flex-col items-center gap-1 mb-7">
          <img src="/washio-logo-dark.png" alt="Washio" className="h-[74px] w-auto" />
          <span className="text-[10px] font-semibold tracking-[3px] text-white/50">PARTNER</span>
        </div>
        <nav className="flex-1 space-y-1 overflow-y-auto">
          {navTabs.map(([key, label]) => {
            const active = activeTab === key
            return (
              <button key={key}
                onClick={() => { setActiveTab(key); if (key !== 'bookings') setFocusBookingId(null); if (key === 'bookings') setNewBookingsCount(0); lightTap() }}
                className={`w-full flex items-center gap-3 px-3.5 h-11 rounded-xl text-[14px] font-semibold tracking-tight transition-colors ${active ? 'text-white' : 'text-white/65 hover:text-white hover:bg-white/5'}`}
                style={active ? { background: 'rgba(25,168,199,0.22)', boxShadow: 'inset 0 0 0 1px rgba(25,168,199,0.35)' } : undefined}>
                <NavIcon k={key} />
                <span className="flex-1 text-left truncate">{label.replace(/\s\(\d+\)$/, '')}</span>
                {key === 'bookings' && newBookingsCount > 0 && <span className="text-[11px] font-bold px-1.5 rounded-full bg-[#19A8C7] text-white">{newBookingsCount}</span>}
                {key === 'updates' && unreadUpdates > 0 && <span className="text-[11px] font-bold px-1.5 rounded-full bg-red-500 text-white">{unreadUpdates}</span>}
              </button>
            )
          })}
        </nav>
        <a href={`tel:${SUPPORT_PHONE}`} className="mt-3 flex items-center gap-3 px-3.5 h-12 rounded-xl bg-white/5 text-white/80 text-[13px] font-semibold hover:bg-white/10">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6" /><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z" /></svg>
          <span className="flex-1">{t('Υποστήριξη')}</span><span className="text-white/40">›</span>
        </a>
      </aside>
      {scanOpen && (
        <CheckinScanner
          onClose={() => setScanOpen(false)}
          onCheckedIn={(cb) => setBookings(prev => prev.map(x => x.id === cb.bookingId ? { ...x, status: 'confirmed', checked_in_at: cb.checkedInAt || new Date().toISOString() } : x))}
        />
      )}
      <div className="lg:pl-[232px]">
      <div className="max-w-3xl lg:max-w-6xl mx-auto">

        <div className="px-5 lg:px-8 pt-[calc(var(--safe-top)+14px)] lg:pt-7 pb-4 bg-white lg:bg-transparent">
          {/* Κινητό: logo Washio πάνω αριστερά + καμπανάκι */}
          <div className="lg:hidden flex items-center justify-between mb-3">
            <img src="/washio-logo-h.png" alt="Washio" className="h-10 w-auto -ml-1" />
            <button onClick={() => { setActiveTab('updates'); lightTap() }} aria-label={t('Ενημερώσεις')}
              className="relative w-10 h-10 rounded-xl bg-white flex items-center justify-center" style={{ border: '1px solid #E6EEF3', boxShadow: '0 2px 8px rgba(16,24,42,0.05)' }}>
              <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#10182A" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 19a2 2 0 0 0 4 0" /></svg>
              {unreadUpdates > 0 && <span className="absolute top-1.5 right-1.5 w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-white" />}
            </button>
          </div>
          <div className="flex items-start justify-between gap-3">
            <div className="flex-1 min-w-0">
              <h1 className="text-[22px] lg:text-[28px] font-bold tracking-tight leading-[1.2]" style={{ color: '#10182A' }}>{location.name}</h1>
              <p className="text-[12px] lg:text-[13px] text-gray-500 mt-1 flex items-center gap-1">
                <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12 22s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12z" /><circle cx="12" cy="10" r="2.5" /></svg>
                {location.address}, {location.city}
              </p>
            </div>
            <button
              onClick={() => { setActiveTab('updates'); lightTap() }}
              aria-label={t('Ενημερώσεις')}
              className="hidden lg:flex relative w-[52px] h-[52px] rounded-2xl bg-white items-center justify-center shrink-0 hover:bg-gray-50"
              style={{ boxShadow: '0 4px 14px rgba(16,24,42,0.06)', border: '1px solid #E6EEF3' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#10182A" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 19a2 2 0 0 0 4 0" /></svg>
              {unreadUpdates > 0 && <span className="absolute top-2.5 right-2.5 w-2.5 h-2.5 rounded-full bg-red-500 border-2 border-white" />}
            </button>
            <button
              onClick={() => { lightTap(); setScanOpen(true) }}
              title={t('Σκανάρισμα QR πελάτη')}
              aria-label={t('Σκανάρισμα QR πελάτη')}
              className="hidden lg:flex h-[52px] px-6 rounded-2xl text-white items-center gap-2 shrink-0 active:scale-95 hover:brightness-105 transition"
              style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)', boxShadow: '0 8px 20px rgba(25,168,199,0.35)' }}
            >
              <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
                <path d="M14.5 4h-5L7 7H4a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h16a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2h-3l-2.5-3z" />
                <circle cx="12" cy="13" r="3.5" />
              </svg>
              <span className="text-[14px] font-bold">{t('Σκάναρε')}</span>
            </button>
            <button
              onClick={() => {
                try { localStorage.setItem('washio_mode', 'customer') } catch { /* ignore */ }
                router.push('/')
              }}
              title={t('Επιστροφή στην εφαρμογή πελάτη')}
              className="h-[38px] pl-2.5 pr-3 rounded-full bg-gray-900 text-white flex items-center gap-1.5 shrink-0 active:opacity-80"
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round">
                <path d="M8 3 4 7l4 4" />
                <path d="M4 7h16" />
                <path d="m16 21 4-4-4-4" />
                <path d="M20 17H4" />
              </svg>
              <span className="text-[12px] font-semibold">{t('Εφαρμογή')}</span>
            </button>
          </div>

          {/* Πολλά πλυντήρια στον ίδιο λογαριασμό → επιλογή ένα-ένα */}
          {!supportMode && myLocations.length > 1 && (
            <div className="mt-3">
              <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5">
                {t('Τα πλυντήριά σου')} ({myLocations.length})
              </p>
              <div className="flex gap-2 overflow-x-auto -mx-5 px-5 pb-0.5" style={{ scrollbarWidth: 'none' }}>
                {myLocations.map(l => {
                  const active = l.id === location.id
                  return (
                    <button
                      key={l.id}
                      onClick={() => {
                        if (active) return
                        try { localStorage.setItem('ws_dash_loc', l.id) } catch { /* ignore */ }
                        window.location.href = `/dashboard?loc=${l.id}`
                      }}
                      className={`shrink-0 max-w-[220px] text-left px-3 py-2 rounded-xl border ${active ? 'bg-gray-900 border-gray-900 text-white' : 'bg-white border-gray-200 text-gray-700 active:bg-gray-50'}`}
                    >
                      <span className="block text-[13px] font-semibold truncate">{l.name}</span>
                      {l.city && <span className={`block text-[11px] truncate ${active ? 'text-white/60' : 'text-gray-400'}`}>{l.city}</span>}
                    </button>
                  )
                })}
              </div>
            </div>
          )}

          {notifPermission === 'granted' ? (
            <div className="inline-flex items-center gap-1.5 mt-3 px-2.5 py-1 rounded-lg" style={{ background: '#E7F6EF', color: '#0F7A5C' }}>
              <span className="w-1.5 h-1.5 rounded-full" style={{ background: '#10B981' }} />
              <span className="text-[11px] font-semibold tracking-tight">{t('Ειδοποιήσεις ενεργές')}</span>
            </div>
          ) : (
            <button
              onClick={requestNotifications}
              disabled={notifBusy}
              className="mt-3 w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 disabled:opacity-60"
              style={{ background: '#FEF6E6', border: '1px solid #FBE7B8' }}
            >
              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="#8A6209" strokeWidth="1.75" strokeLinecap="round">
                <path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6"/>
                <path d="M10 19a2 2 0 0 0 4 0"/>
              </svg>
              <span className="flex-1 text-left text-[12px] font-medium" style={{ color: '#8A6209' }}>{t('Ενεργοποίησε ειδοποιήσεις')}</span>
              <span className="text-[11px] font-semibold px-2.5 py-1 rounded-md" style={{ background: '#8A6209', color: '#fff' }}>{notifBusy ? '...' : t('Ενεργοποίηση')}</span>
            </button>
          )}
        </div>

        {/* Support mode banner — ο admin βλέπει ξένο dashboard */}
        {supportMode && (
          <div className="px-5 py-2.5 flex items-center gap-2" style={{ background: '#7C3AED' }}>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round">
              <path d="M14.7 6.3a5 5 0 0 0-7 7l-4 4 3 3 4-4a5 5 0 0 0 7-7l-3 3-3-3 3-3z"/>
            </svg>
            <p className="flex-1 text-[12px] font-semibold text-white truncate">
              {t('Λειτουργία υποστήριξης')} — {location?.name || t('πλυντήριο')}
            </p>
            <button
              onClick={() => { window.location.href = '/admin' }}
              className="text-[11px] font-semibold text-white/90 underline underline-offset-2 shrink-0"
            >
              {t('Έξοδος')}
            </button>
          </div>
        )}

        <div className="px-5 lg:px-8 pt-5 pb-40 lg:pb-8">

          {/* Ενημερώσεις Washio: σημαντική → καλύπτει την οθόνη · κανονική → banner (μέχρι «Το διάβασα») */}
          {activeTab !== 'updates' && <WasherUpdates mode="gate" onCount={setUnreadUpdates} onOpenList={() => setActiveTab('updates')} t={t} />}
          {activeTab === 'updates' && <WasherUpdates mode="list" onCount={setUnreadUpdates} t={t} />}

          {activeTab === 'overview' && (
            <div className="space-y-3 lg:space-y-5">
              {/* Λείπει IBAN → φόρμα για απόδοση πληρωμών καρτών (εμφανίζεται μόνο αν λείπει). */}
              {location?.id && <IbanCard locationId={location.id} />}
              {/* ── Hero: σημερινή μέρα ── */}
              {(() => {
                const h = new Date().getHours()
                const hello = h < 12 ? t('Καλημέρα') : h < 18 ? t('Καλό απόγευμα') : t('Καλησπέρα')
                const pic = (Array.isArray(location.photos) && location.photos[0]) || location.cover_image_url || ''
                return (
                  <div className="relative overflow-hidden rounded-[22px] px-6 py-6 lg:px-9 lg:py-8 min-h-[128px] lg:min-h-[170px] flex items-center"
                    style={{ background: 'linear-gradient(110deg, #10182A 0%, #12243A 55%, #0E3B50 100%)', boxShadow: '0 12px 30px rgba(16,24,42,0.18)' }}>
                    {pic && (
                      <div className="absolute inset-y-0 right-0 w-[55%] hidden sm:block" style={{ backgroundImage: `url(${pic})`, backgroundSize: 'cover', backgroundPosition: 'center' }}>
                        <div className="absolute inset-0" style={{ background: 'linear-gradient(90deg, #12243A 0%, rgba(18,36,58,0.55) 40%, rgba(14,59,80,0.15) 100%)' }} />
                      </div>
                    )}
                    <div className="relative">
                      <p className="text-[12px] font-bold tracking-[2px] uppercase" style={{ color: '#7FD3E6' }}>{hello} 👋</p>
                      <p className="text-[22px] lg:text-[30px] font-bold leading-tight text-white mt-1.5 max-w-[420px]">
                        {todayBookings.length > 0 ? t('Έτοιμοι για τις σημερινές κρατήσεις;') : t('Καμία κράτηση ακόμα σήμερα')}
                      </p>
                      {todayBookings.length > 0 && <p className="text-[13px] text-white/60 mt-1.5">{todayBookings.filter(b => b.status !== 'cancelled').length} {t('κρατήσεις σήμερα')}</p>}
                    </div>
                  </div>
                )
              })()}

              {/* ── KPI cards ── */}
              <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 lg:gap-4">
                {[
                  { label: t('Σήμερα'), value: String(todayBookings.filter(b => b.status !== 'cancelled').length), icon: 'cal' },
                  { label: t('Αυτόν τον μήνα'), value: String(monthlyBookings.filter(b => b.status !== 'cancelled').length), icon: 'cal' },
                  { label: t('Έσοδα μήνα'), value: `€${monthlyRevenue.toFixed(0)}`, icon: 'wallet' },
                  { label: t('Αξιολόγηση'), value: avgRating ? avgRating.toFixed(1) : '—', sub: reviews.length ? `(${reviews.length})` : '', icon: 'star' },
                ].map(k => (
                  <div key={k.label} className="bg-white rounded-[18px] p-3.5 lg:p-5 flex items-center gap-2.5 lg:gap-3.5 transition-shadow hover:shadow-md"
                    style={{ boxShadow: '0 4px 16px rgba(16,24,42,0.05)', border: '1px solid #E6EEF3' }}>
                    <span className="w-9 h-9 lg:w-12 lg:h-12 rounded-full flex items-center justify-center shrink-0" style={{ background: '#EAF7FB' }}>
                      {k.icon === 'wallet'
                        ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><path d="M20 7H5a2 2 0 0 1 0-4h13v4" /><path d="M3 5v14a2 2 0 0 0 2 2h15V7" /><circle cx="16" cy="14" r="1.2" /></svg>
                        : k.icon === 'star'
                        ? <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="1.9" strokeLinejoin="round"><path d="m12 3 2.7 5.6 6.1.9-4.4 4.3 1 6.1L12 17l-5.4 2.9 1-6.1-4.4-4.3 6.1-.9z" /></svg>
                        : <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="m9 15 2 2 4-4" /></svg>}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[11px] lg:text-[13px] font-medium text-gray-500 leading-tight">{k.label}</p>
                      <p className="text-[24px] lg:text-[28px] font-bold tracking-tight leading-tight" style={{ color: '#10182A' }}>{k.value}{k.sub && <span className="text-[13px] font-medium text-gray-400 ml-1">{k.sub}</span>}</p>
                    </div>
                  </div>
                ))}
              </div>

              {/* ── Σημερινές κρατήσεις + γρήγορες ενέργειες ── */}
              <div className="grid lg:grid-cols-3 gap-3 lg:gap-4 items-start">
                <div className="lg:col-span-2 bg-white rounded-[20px] overflow-hidden" style={{ boxShadow: '0 4px 16px rgba(16,24,42,0.05)', border: '1px solid #E6EEF3' }}>
                  <div className="px-5 py-4 flex items-center justify-between">
                    <p className="text-[16px] font-bold tracking-tight flex items-center gap-2" style={{ color: '#10182A' }}>
                      <svg width="19" height="19" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="1.9" strokeLinecap="round" strokeLinejoin="round"><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M16 3v4M8 3v4M3 10h18" /></svg>
                      {t('Σημερινές κρατήσεις')}
                    </p>
                    <button onClick={() => { setActiveTab('bookings'); setBookingsView('all'); lightTap() }} className="shrink-0 text-[12px] lg:text-[13px] font-semibold" style={{ color: '#078EAD' }}><span className="lg:hidden">{t('Όλες')} →</span><span className="hidden lg:inline">{t('Όλες οι κρατήσεις')} →</span></button>
                  </div>
                  {todayBookings.filter(b => b.status !== 'cancelled').length === 0 ? (
                    <p className="px-5 pb-6 text-[13px] text-gray-400">{t('Δεν υπάρχουν κρατήσεις για σήμερα.')}</p>
                  ) : (
                    <div className="divide-y divide-gray-100">
                      {[...todayBookings].filter(b => b.status !== 'cancelled').sort((a, b) => (a.slot_start_time || '').localeCompare(b.slot_start_time || '')).map(b => {
                        const es = effStatus(b)
                        return (
                          <button key={b.id} onClick={() => { setFocusBookingId(b.id); setBookingsView('today'); setActiveTab('bookings'); lightTap() }}
                            className="w-full flex items-center gap-3 lg:gap-4 px-5 py-3.5 text-left hover:bg-[#F5FAFC] transition-colors" style={{ background: rowBg(es) }}>
                            <span className="w-12 shrink-0 text-[15px] font-bold" style={{ color: '#10182A' }}>{b.slot_start_time?.slice(0, 5)}</span>
                            <span className="hidden sm:flex w-10 h-10 rounded-full items-center justify-center shrink-0" style={{ background: '#F1F5F8' }}>
                              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="#6B7785" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d="M5 17h14M6 17l1.5-5.5A2 2 0 0 1 9.4 10h5.2a2 2 0 0 1 1.9 1.5L18 17" /><circle cx="8" cy="17" r="1.6" /><circle cx="16" cy="17" r="1.6" /></svg>
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block text-[14px] font-semibold text-gray-900 truncate">{b.car_model || b.profiles?.full_name || b.customer_name || t('Πελάτης')}</span>
                              <span className="block text-[12px] text-gray-500 truncate">{b.services?.name || '—'}{b.booking_ref ? ` · ${b.booking_ref}` : ''}</span>
                            </span>
                            <span className="text-[14px] font-bold shrink-0" style={{ color: '#10182A' }}>{amountLabel(b)}</span>
                            <span className={`hidden sm:inline-block text-[11px] font-semibold px-2.5 py-1 rounded-full shrink-0 ${statusClass(es)}`}>{statusLabel(es)}</span>
                            <span className="text-gray-300 shrink-0">›</span>
                          </button>
                        )
                      })}
                    </div>
                  )}
                </div>

                <div className="space-y-3 lg:space-y-4">
                  {/* (28/11) «Γρήγορες ενέργειες» (Νέα κράτηση · Νέα προώθηση) κρυμμένες από την αρχική. */}
                  {false && <div className="bg-white rounded-[20px] p-4 lg:p-5" style={{ boxShadow: '0 4px 16px rgba(16,24,42,0.05)', border: '1px solid #E6EEF3' }}>
                    <p className="text-[15px] font-bold tracking-tight mb-3 flex items-center gap-2" style={{ color: '#10182A' }}>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="2" strokeLinejoin="round"><path d="M13 2 4 14h7l-1 8 9-12h-7z" /></svg>
                      {t('Γρήγορες ενέργειες')}
                    </p>
                    <div className="grid grid-cols-2 gap-2.5">
                      {[
                        { label: t('Νέα κράτηση'), onClick: () => { setActiveTab('calendar'); openManualForm() }, icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="1.9" strokeLinecap="round"><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M16 3v4M8 3v4M3 10h18M12 13v5M9.5 15.5h5" /></svg> },
                        { label: t('Νέα προώθηση'), onClick: () => setActiveTab('promotions'), icon: <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="1.9" strokeLinecap="round"><circle cx="12" cy="12" r="9" /><path d="m9 15 6-6" /><circle cx="9.3" cy="9.3" r=".9" /><circle cx="14.7" cy="14.7" r=".9" /></svg> },
                      ].map(a => (
                        <button key={a.label} onClick={() => { a.onClick(); lightTap() }}
                          className="rounded-2xl py-4 flex flex-col items-center gap-2 text-[13px] font-semibold transition hover:-translate-y-0.5 active:scale-[0.98]"
                          style={{ background: '#F5FAFC', border: '1px solid #E6EEF3', color: '#10182A' }}>
                          {a.icon}{a.label}
                        </button>
                      ))}
                    </div>
                  </div>}

                  <div className="bg-white rounded-[20px] p-4 lg:p-5" style={{ boxShadow: '0 4px 16px rgba(16,24,42,0.05)', border: '1px solid #E6EEF3' }}>
                    <p className="text-[15px] font-bold tracking-tight mb-2 flex items-center gap-2" style={{ color: '#10182A' }}>
                      <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="#19A8C7" strokeWidth="2" strokeLinecap="round"><path d="M5 20V12M10 20V6M15 20v-9M20 20V9" /></svg>
                      {t('Γρήγορη εικόνα')}
                    </p>
                    {[
                      { label: t('Ολοκληρωμένες σήμερα'), n: todayBookings.filter(b => effStatus(b) === 'completed').length, c: '#10B981' },
                      { label: t('Επερχόμενες'), n: todayBookings.filter(b => ['confirmed', 'pending'].includes(effStatus(b))).length, c: '#19A8C7' },
                      { label: t('Ακυρώσεις'), n: todayBookings.filter(b => b.status === 'cancelled').length, c: '#E5484D' },
                    ].map(r => (
                      <div key={r.label} className="flex items-center justify-between py-2.5 border-b border-gray-100 last:border-0">
                        <span className="flex items-center gap-2 text-[13px] text-gray-600"><span className="w-2 h-2 rounded-full" style={{ background: r.c }} />{r.label}</span>
                        <span className="text-[15px] font-bold" style={{ color: '#10182A' }}>{r.n}</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>

              {/* Chart card */}
              <div className="bg-white rounded-[20px] p-4 lg:p-5"
                   style={{ boxShadow: '0 4px 16px rgba(16,24,42,0.05)', border: '1px solid #E6EEF3' }}>
                <div className="flex items-center justify-between mb-3 gap-2">
                  <div className="flex gap-1 bg-gray-50 p-1 rounded-lg">
                    {METRICS.map(m => (
                      <button key={m.key} onClick={() => setChartMetric(m.key)}
                        className={`text-[12px] px-2.5 py-1 rounded-md font-semibold tracking-tight transition-all ${
                          chartMetric === m.key ? 'bg-gray-900 text-white' : 'text-gray-500'
                        }`}>
                        {t(m.label)}
                      </button>
                    ))}
                  </div>
                  <div className="flex gap-0.5">
                    {PERIODS.map(p => (
                      <button key={p.key} onClick={() => setChartPeriod(p.key)}
                        className={`text-[11px] px-2 py-1 rounded-md font-semibold transition-all ${
                          chartPeriod === p.key ? 'bg-gray-50 text-gray-900' : 'text-gray-400'
                        }`}>
                        {t(p.label)}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Big number + delta */}
                <div className="flex items-baseline gap-2 mb-1">
                  <p className="text-[28px] font-bold tracking-tight text-gray-900">
                    {chartMetric === 'revenue' ? `€${chartData.reduce((a, p) => a + p.revenue, 0).toFixed(0)}` : chartData.reduce((a, p) => a + p.bookings, 0)}
                  </p>
                </div>
                <p className="text-[11px] text-gray-400 mb-3">
                  {chartMetric === 'revenue' ? t('Έσοδα') : t('Κρατήσεις')} · {chartPeriod === '7D' ? t('τελευταίες 7 ημέρες') : chartPeriod === '30D' ? t('τελευταίες 30 ημέρες') : `${t('τελευταίοι')} ${chartPeriod === '3M' ? '3' : chartPeriod === '6M' ? '6' : '12'} ${t('μήνες')}`}
                </p>

                <div className="h-48">
                  <ResponsiveContainer width="100%" height="100%" minWidth={0}>
                    <LineChart data={chartData}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#f1f5f9" />
                      <XAxis dataKey="label" tick={{ fontSize: 10 }}
                        interval={chartPeriod === '30D' ? 4 : chartPeriod === '7D' ? 0 : 0} />
                      <YAxis tick={{ fontSize: 10 }}
                        tickFormatter={chartMetric === 'revenue' ? (v) => `€${v}` : undefined} />
                      <Tooltip
                        formatter={(value: any) => chartMetric === 'revenue' ? [`€${Number(value).toFixed(2).replace(/\.00$/, '')}`, t('Έσοδα')] : [value, t('Κρατήσεις')]} />
                      <Line
                        type="monotone"
                        dataKey={chartMetric}
                        stroke="#19A8C7"
                        strokeWidth={2}
                        dot={false}
                        activeDot={{ r: 4 }}
                      />
                    </LineChart>
                  </ResponsiveContainer>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'bookings' && (() => {
            const filtered = bookingsView === 'today'
              // Σήμερα: όλες οι κρατήσεις της ημέρας, από την πρώτη ώρα μέχρι την τελευταία.
              ? [...todayBookings].filter(b => b.status !== 'cancelled').sort((a, b) => String(a.slot_start_time || '').localeCompare(String(b.slot_start_time || '')))
              // Όλες: χρονολογικά με την ώρα πλυσίματος — πάνω οι προηγούμενες, κάτω οι επόμενες.
              // Ανοίγει στη σημερινή/επόμενη: thumb up → επόμενες, thumb down → προηγούμενες.
              : [...bookings]
              // Ακυρωμένες: ΜΟΝΟ στο φίλτρο «Ακυρωμένες» (όχι στο «Σήμερα» / «Όλες»).
              .filter(b => filterStatus === 'all' ? b.status !== 'cancelled' : effStatus(b) === filterStatus)
              .sort((a, b) => slotKey(a).localeCompare(slotKey(b)))
            const statusCounts = {
              all: bookings.filter(b => b.status !== 'cancelled').length,
              confirmed: bookings.filter(b => effStatus(b) === 'confirmed').length,
              completed: bookings.filter(b => effStatus(b) === 'completed').length,
              cancelled: bookings.filter(b => b.status === 'cancelled').length,
              pending: bookings.filter(b => b.status === 'pending').length,
              no_show: bookings.filter(b => b.status === 'no_show').length,
            }

            const statusPillConfig = (status?: string) => {
              if (status === 'pending') return { bg: '#FEF3C7', fg: '#92400E', label: t('Εκκρεμεί') }
              if (status === 'confirmed') return null // «Επιβεβαιωμένη» = κανονική κατάσταση, χωρίς σήμανση.
              if (status === 'completed') return { bg: '#E7F6EF', fg: '#0F7A5C', label: t('Ολοκληρώθηκε') }
              if (status === 'cancelled') return { bg: '#FCEAEA', fg: '#B42318', label: t('Ακυρώθηκε') }
              if (status === 'no_show') return { bg: '#FCEAEA', fg: '#B43C3C', label: t('Δεν ήρθε') }
              return { bg: '#F7F7F7', fg: '#666666', label: status || '—' }
            }

            // Τρόπος πληρωμής — ΡΗΤΑ, για να ξέρει ο πλυντηριάς αν εισπράττει.
            const paymentBadge = (b: Booking) => {
              if (b.source === 'manual') return { bg: '#F3F4F6', fg: '#4B5563', label: t('Εκτός πλατφόρμας') }
              if (b.stripe_payment_status === 'pay_at_venue') {
                // «Πλήρωσε εκεί» με κουπόνι Washio: εισπράττεις τιμή − κουπόνι (αυτό είναι το ποσό, χωρίς επιστροφή).
                const rl = rangeLabel(b.total_amount, b.services, b.service_price)
                if (rl) return { bg: '#FFEDD5', fg: '#C2410C', label: `💵 ${t('Εκτίμηση επιτόπου')} €${rl}` }
                const cp = Number(b.coupon_amount) || 0
                const collect = Math.max(0, Number(b.total_amount || 0) - cp)
                // Μόνο το τελικό ποσό — καμία αναφορά σε κουπόνι.
                return { bg: '#FFEDD5', fg: '#C2410C', label: `💵 ${t('Εισπράττεις')} €${collect.toFixed(2)} ${t('στο κατάστημα')}` }
              }
              if (b.stripe_payment_status === 'paid') return { bg: '#E7F6EF', fg: '#0F7A5C', label: t('💳 Πληρωμένη με κάρτα') }
              // Προκαταβολή βιολογικού (lib/deposit): εισπράττεις τιμή − προκαταβολή.
              if (b.stripe_payment_status === 'deposit') {
                const dep = Number(b.deposit_amount) || 0
                const rl = rangeLabel(b.total_amount, b.services, b.service_price)
                if (rl) return { bg: '#FFEDD5', fg: '#C2410C', label: `🔒 ${t('Προκαταβολή')} €${dep.toFixed(2)} ✓ · 💵 ${t('Εκτίμηση')} €${rl} ${t('μείον')} €${dep.toFixed(0)}` }
                const collect = Math.max(0, Number(b.total_amount || 0) - (Number(b.coupon_amount) || 0) - dep)
                return { bg: '#FFEDD5', fg: '#C2410C', label: `🔒 ${t('Προκαταβολή')} €${dep.toFixed(2)} ✓ · 💵 ${t('Εισπράττεις')} €${collect.toFixed(2)}` }
              }
              // Πλύσιμο από προπληρωμένο πακέτο (lib/packs) — δεν εισπράττεις τίποτα στο κατάστημα.
              if (b.stripe_payment_status === 'pack') {
                // Δώρο που δεν καλύπτει όλη την τιμή (π.χ. SUV): εισπράττεις μόνο τη διαφορά.
                const cov = Number(b.coupon_amount) || 0, due = Math.max(0, Number(b.total_amount || 0) - cov)
                if (cov > 0 && due > 0) return { bg: '#FFEDD5', fg: '#C2410C', label: `🎁 ${t('Δώρο')} · 💵 ${t('Εισπράττεις')} €${due.toFixed(2)} ${t('στο κατάστημα')}` }
                return { bg: '#E7F6EF', fg: '#0F7A5C', label: t('🎟 Πακέτο · προπληρωμένο') }
              }
              return null
            }

            return (
              <div className="space-y-3">
                {/* Σήμερα | Όλες */}
                <div className="flex gap-1 bg-gray-100 p-1 rounded-xl">
                  {([['today', `${t('Σήμερα')} (${todayBookings.filter(b => b.status !== 'cancelled').length})`], ['all', `${t('Όλες')} (${bookings.filter(b => b.status !== 'cancelled').length})`]] as const).map(([k, label]) => (
                    <button key={k} onClick={() => { setBookingsView(k); lightTap() }}
                      className={`flex-1 h-9 rounded-lg text-[13px] font-semibold tracking-tight transition-all ${bookingsView === k ? 'bg-white text-gray-900 shadow-sm' : 'text-gray-500'}`}>
                      {label}
                    </button>
                  ))}
                </div>

                {bookingsView === 'all' && (
                  <div className="flex items-center justify-between gap-2 pb-1">
                    {/* Κατάσταση — dropdown */}
                    <select value={filterStatus} onChange={e => { setFilterStatus(e.target.value); lightTap() }}
                      className="h-9 px-3 rounded-lg border border-gray-200 bg-white text-[13px] font-semibold text-gray-700">
                      {[
                        { value: 'all', label: t('Όλες') },
                        { value: 'confirmed', label: t('Επιβεβαιωμένες') },
                        { value: 'completed', label: t('Ολοκληρωμένες') },
                        { value: 'pending', label: t('Εκκρεμείς') },
                        { value: 'no_show', label: t('Δεν ήρθαν') },
                        { value: 'cancelled', label: t('Ακυρωμένες') },
                      ].map(opt => (
                        <option key={opt.value} value={opt.value}>{opt.label} ({(statusCounts as Record<string, number>)[opt.value] ?? 0})</option>
                      ))}
                    </select>
                  </div>
                )}

                {bookingsView === 'today' && filtered.length === 0 && (
                  <div className="text-center py-10 text-[14px] text-gray-400">{t('Καμία κράτηση σήμερα')}</div>
                )}

                {/* Booking cards */}
                <div className="space-y-2">
                  {filtered.map(b => {
                    const es = effStatus(b)
                    const pill = statusPillConfig(es)
                    // Πολύ αχνό φόντο: πράσινο = ολοκληρώθηκε · κόκκινο = δεν ήρθε.
                    const cardBg = es === 'completed' ? '#F3FBF6' : es === 'no_show' ? '#FDF4F4' : b.status === 'cancelled' ? '#FDECEC' : '#FFFFFF'
                    const cardBorder = es === 'completed' ? '#DDF1E5' : es === 'no_show' ? '#F6DEDE' : b.status === 'cancelled' ? '#F5C2C2' : undefined
                    // Κρατήσεις Washio: το πλυντήριο ΔΕΝ ακυρώνει (μόνο «Δεν εμφανίστηκε»). Ακύρωση μόνο στις δικές του (εκτός πλατφόρμας).
                    const canCancel = (b.status === 'pending' || b.status === 'confirmed') && b.source === 'manual'
                    const slotDate = b.slot_date ? new Date(b.slot_date).toLocaleDateString(dl, {
                      day: 'numeric', month: 'short', timeZone: 'Europe/Athens'
                    }) : '—'
                    const bookedAt = b.created_at ? new Date(b.created_at).toLocaleDateString(dl, {
                      day: 'numeric', month: 'short', timeZone: 'Europe/Athens'
                    }) : '—'

                    const payBadge = paymentBadge(b)

                    const focused = focusBookingId === b.id
                    return (
                      <div
                        key={b.id}
                        id={`bk-${b.id}`}
                        className="border border-gray-100 rounded-xl p-3 flex items-start gap-3 transition-all"
                        style={focused
                          ? { background: '#F3F8FF', borderColor: '#93C5FD', boxShadow: '0 0 0 3px rgba(147,197,253,0.35)' }
                          : { boxShadow: '0 1px 3px rgba(0,0,0,0.03)', background: cardBg, ...(cardBorder ? { borderColor: cardBorder } : {}) }}
                      >
                        <div className="flex-1 min-w-0">
                          <p className="text-[14px] font-semibold tracking-tight text-gray-900">
                            {b.customer_name || b.profiles?.full_name || t('Πελάτης')}
                          </p>
                          {b.booking_ref && (
                            <p
                              className="text-[11px] font-bold text-gray-400 mt-0.5"
                              style={{ fontFamily: 'ui-monospace, "SF Mono", monospace', letterSpacing: '0.6px' }}
                            >
                              {b.booking_ref}
                            </p>
                          )}
                          {payBadge && (
                            <span
                              className="inline-flex items-center mt-1 px-2 py-0.5 rounded-md text-[11px] font-bold tracking-tight"
                              style={{ background: payBadge.bg, color: payBadge.fg }}
                            >
                              {payBadge.label}
                            </span>
                          )}
                          {(() => {
                            // Κινητό πελάτη Washio ΔΕΝ φαίνεται στο πλυντήριο — την επικοινωνία την κάνει η Washio.
                            // Φαίνεται μόνο στις δικές του (χειροκίνητες) κρατήσεις, όπου το πέρασε το ίδιο.
                            const phone = b.source === 'manual' ? (b.customer_phone || '').trim() : ''
                            const contact = phone
                            if (!contact) return null
                            return (
                              <div className="flex items-center gap-1.5 mt-1">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#999" strokeWidth="1.6" strokeLinecap="round">
                                  <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1"/>
                                </svg>
                                <p className="text-[11px] text-gray-500">{contact}</p>
                                {phone && (
                                  <button
                                    type="button"
                                    onClick={() => copyPhone(b.id, phone)}
                                    aria-label={t('Αντιγραφή κινητού')}
                                    title={t('Αντιγραφή κινητού')}
                                    className="-m-1 p-1 rounded-md active:bg-gray-100"
                                  >
                                    {copiedPhoneId === b.id ? (
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#0F7A5C" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M5 12.5l4.5 4.5L19 7.5"/></svg>
                                    ) : (
                                      <svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="#9CA3AF" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><rect x="8" y="8" width="12" height="12" rx="2.5"/><path d="M16 8V6a2 2 0 0 0-2-2H6a2 2 0 0 0-2 2v8a2 2 0 0 0 2 2h2"/></svg>
                                    )}
                                  </button>
                                )}
                                {copiedPhoneId === b.id && <span className="text-[10px] font-semibold text-[#0F7A5C]">{t('Αντιγράφηκε')}</span>}
                              </div>
                            )
                          })()}
                          {/* Όχημα: μοντέλο · πινακίδα · ταξί */}
                          {(b.car_model || b.car_plate || b.is_taxi) && (
                            <p className="mt-1 text-[12px] text-gray-700 flex flex-wrap items-center gap-x-1.5">
                              <span>🚗</span>
                              {b.car_model && <span className="font-semibold">{b.car_model}</span>}
                              {b.car_plate && <span className="text-gray-500" style={{ fontFamily: 'ui-monospace, monospace' }}>{b.car_plate}</span>}
                              {b.is_taxi && <span className="px-1.5 py-0.5 rounded bg-amber-100 text-amber-800 text-[10px] font-bold">🚕 {t('ΤΑΞΙ')}</span>}
                            </p>
                          )}
                          {/* Τι πλήρωσε ο πελάτης: υπηρεσία + πρόσθετα με την τιμή του καθενός */}
                          {b.source !== 'manual' && (b.services?.name || (b.addons && b.addons.length > 0)) && (
                            <div className="mt-2 rounded-lg bg-gray-50 px-2.5 py-2 space-y-0.5">
                              {b.services?.name && (
                                <div className="flex justify-between gap-3 text-[12px]">
                                  <span className="font-semibold text-gray-900 truncate">{tn(b.services.name)}</span>
                                  {b.service_price != null && <span className="text-gray-700 shrink-0">€{Number(b.service_price).toFixed(2)}</span>}
                                </div>
                              )}
                              {(b.addons || []).map((a, i) => (
                                <div key={i} className="flex justify-between gap-3 text-[12px]">
                                  <span className="text-gray-600 truncate">+ {tn(a.name)}</span>
                                  <span className="text-gray-700 shrink-0">€{Number(a.price).toFixed(2)}</span>
                                </div>
                              ))}
                            </div>
                          )}
                          <div className="flex items-center gap-1.5 mt-2">
                            <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="#666" strokeWidth="1.7" strokeLinecap="round">
                              <path d="M5 13V8a4 4 0 0 1 4-4h2M11 4a3 3 0 0 1 3 3v6"/>
                              <path d="M3 13h18"/>
                              <path d="M8 16v1M12 16v3M16 16v1"/>
                            </svg>
                            <p className="text-[12px] font-medium text-gray-900">
                              {slotDate} · {b.slot_start_time?.slice(0, 5) || '—'}
                            </p>
                          </div>
                          <p className="text-[10px] text-gray-400 mt-1">{t('Κλείστηκε:')} {bookedAt}</p>
                        </div>

                        <div className="flex flex-col items-end gap-1.5 shrink-0">
                          <p className="text-[16px] font-bold tracking-tight text-gray-900">
                            {amountLabel(b)}
                          </p>
                          {pill && (
                            <span
                              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-[11px] font-semibold tracking-tight"
                              style={{ background: pill.bg, color: pill.fg }}
                            >
                              <span className="w-1.5 h-1.5 rounded-full" style={{ background: pill.fg }} />
                              {pill.label}
                            </span>
                          )}
                          {canMarkNoShow(b) && (
                            <button
                              onClick={() => { lightTap(); markNoShow(b) }}
                              className="px-2.5 py-1.5 rounded-lg bg-purple-50 text-purple-700 text-[11px] font-semibold border border-purple-100"
                            >
                              {t('Δεν εμφανίστηκε')}
                            </button>
                          )}
                          {canCancel && (
                            <button
                              onClick={() => { errorHaptic(); cancelBooking(b.id) }}
                              className="text-[11px] font-medium text-red-500 underline underline-offset-[2px]"
                            >
                              {t('Ακύρωση')}
                            </button>
                          )}
                        </div>
                      </div>
                    )
                  })}
                </div>

                {filtered.length === 0 && (
                  <div className="flex flex-col items-center text-center pt-16">
                    <div
                      className="w-16 h-16 rounded-2xl bg-white border border-gray-100 flex items-center justify-center text-gray-400 mb-4"
                      style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                    >
                      <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5">
                        <path d="M3 13l3-8h12l3 8M3 13v6a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-6M3 13h5l1 3h6l1-3h5"/>
                      </svg>
                    </div>
                    <p className="text-[15px] font-semibold tracking-tight text-gray-900">
                      {filterStatus === 'all' ? t('Δεν υπάρχουν κρατήσεις') : t('Δεν υπάρχουν κρατήσεις σε αυτή τη κατηγορία')}
                    </p>
                  </div>
                )}
              </div>
            )
          })()}


          {activeTab === 'calendar' && (() => {
            const year = calendarDate.getFullYear()
            const month = calendarDate.getMonth()
            const firstDay = new Date(year, month, 1)
            const lastDay = new Date(year, month + 1, 0)
            const startPad = (firstDay.getDay() + 6) % 7
            const todayStr = new Date().toDateString()
            const selectedStr = calendarDate.toDateString()

            // Count bookings per date for the month
            const dateBookingCount: Record<string, number> = {}
            bookings.forEach(b => {
              if (!b.slot_date || b.status === 'cancelled') return
              const d = new Date(b.slot_date)
              if (d.getFullYear() === year && d.getMonth() === month) {
                const dateNum = d.getDate()
                dateBookingCount[dateNum] = (dateBookingCount[dateNum] || 0) + 1
              }
            })

            const statusPillConfig = (status?: string) => {
              if (status === 'pending') return { bg: '#FEF3C7', fg: '#92400E', label: t('Εκκρεμεί') }
              if (status === 'confirmed') return { bg: '#EAF2FD', fg: '#1A6FD4', label: t('Επιβεβ.') }
              if (status === 'completed') return { bg: '#E7F6EF', fg: '#0F7A5C', label: t('Ολοκλ.') }
              if (status === 'cancelled') return { bg: '#FCEAEA', fg: '#B43C3C', label: t('Ακυρ.') }
              if (status === 'no_show') return { bg: '#F3E8FF', fg: '#7E22CE', label: t('Δεν ήρθε') }
              return { bg: '#F7F7F7', fg: '#666666', label: status || '—' }
            }

            return (
              <div className="space-y-5">
                {/* Month navigation */}
                <div className="flex items-center justify-between mb-1">
                  <button
                    onClick={() => {
                      const d = new Date(calendarDate)
                      d.setMonth(d.getMonth() - 1)
                      setCalendarDate(d)
                    }}
                    className="w-9 h-9 rounded-[10px] bg-gray-50 flex items-center justify-center text-gray-900"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M15 6l-6 6 6 6"/></svg>
                  </button>
                  <p className="text-[17px] font-semibold tracking-tight text-gray-900 capitalize">
                    {calendarDate.toLocaleDateString(dl, { month: 'long', year: 'numeric', timeZone: 'Europe/Athens' })}
                  </p>
                  <button
                    onClick={() => {
                      const d = new Date(calendarDate)
                      d.setMonth(d.getMonth() + 1)
                      setCalendarDate(d)
                    }}
                    className="w-9 h-9 rounded-[10px] bg-gray-50 flex items-center justify-center text-gray-900"
                  >
                    <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round"><path d="M9 6l6 6-6 6"/></svg>
                  </button>
                </div>

                {/* Weekday labels */}
                <div className="grid grid-cols-7 gap-1 mb-1">
                  {[t('Δε'), t('Τρ'), t('Τε'), t('Πε'), t('Πα'), t('Σα'), t('Κυ')].map(w => (
                    <p key={w} className="text-[10px] font-semibold tracking-[1.4px] uppercase text-gray-400 text-center">
                      {t(w)}
                    </p>
                  ))}
                </div>

                {/* Day grid */}
                <div className="grid grid-cols-7 gap-1">
                  {Array.from({ length: startPad }).map((_, i) => (
                    <div key={`pad-${i}`} className="aspect-square" />
                  ))}
                  {Array.from({ length: lastDay.getDate() }).map((_, idx) => {
                    const d = idx + 1
                    const thisDate = new Date(year, month, d)
                    const isToday = thisDate.toDateString() === todayStr
                    const isSelected = thisDate.toDateString() === selectedStr
                    const count = dateBookingCount[d] || 0

                    return (
                      <button
                        key={d}
                        onClick={() => setCalendarDate(thisDate)}
                        className="aspect-square flex flex-col items-center justify-center gap-1 rounded-[10px] transition-all"
                        style={{
                          background: isSelected ? '#10182A' : 'transparent',
                          border: isToday && !isSelected ? '1.5px solid #10182A' : '1.5px solid transparent',
                          color: isSelected ? '#fff' : '#10182A',
                        }}
                      >
                        <span
                          className="text-[14px]"
                          style={{
                            fontWeight: isSelected ? 600 : 500,
                            fontVariantNumeric: 'tabular-nums',
                          }}
                        >
                          {d}
                        </span>
                        {count > 0 ? (
                          <div className="flex gap-0.5">
                            {Array.from({ length: Math.min(count, 3) }).map((_, i) => (
                              <span
                                key={i}
                                className="w-[3px] h-[3px] rounded-full"
                                style={{
                                  background: isSelected ? '#fff' : (count > 4 ? '#10182A' : '#999'),
                                }}
                              />
                            ))}
                          </div>
                        ) : (
                          <div className="h-[3px]" />
                        )}
                      </button>
                    )
                  })}
                </div>

                {/* Separator */}
                <div className="h-px bg-gray-100" />

                {/* Day timeline — 08:00–22:00, τύπου Google Calendar */}
                {(() => {
                  const DAY_START = 8 * 60
                  const DAY_END = 22 * 60
                  const PX_PER_MIN = 44 / 30 // 30' = 44px
                  const timelineHeight = (DAY_END - DAY_START) * PX_PER_MIN

                  const toMin = (t: string) => Number(t.slice(0, 2)) * 60 + Number(t.slice(3, 5))

                  // Lane assignment για επικαλυπτόμενες κρατήσεις (δίπλα-δίπλα).
                  const timed = calendarBookings
                    .filter(b => b.slot_start_time)
                    .map(b => {
                      const s = toMin(b.slot_start_time!)
                      return { b, s, e: s + Math.max(30, b.duration_minutes || 30) }
                    })
                    .sort((a, x) => a.s - x.s || a.e - x.e)

                  const laneEnds: number[] = []
                  const placed = timed.map(item => {
                    let lane = laneEnds.findIndex(end => end <= item.s)
                    if (lane === -1) { lane = laneEnds.length; laneEnds.push(item.e) }
                    else laneEnds[lane] = item.e
                    return { ...item, lane }
                  })
                  const laneCount = Math.max(1, laneEnds.length)

                  const blockStyle = (bk: Booking) => {
                    if (bk.status === 'no_show') return { bg: '#FDF4F4', border: '#F2B8B8', fg: '#B43C3C' }
                    if (effStatus(bk) === 'completed') return { bg: '#F3FBF6', border: '#9FDCBC', fg: '#0F7A5C' }
                    if (bk.source === 'manual') return { bg: '#F3F4F6', border: '#9CA3AF', fg: '#374151' }
                    if (bk.stripe_payment_status === 'pay_at_venue' || bk.stripe_payment_status === 'deposit') return { bg: '#FFEDD5', border: '#FB923C', fg: '#C2410C' }
                    return { bg: '#EAF2FD', border: '#5C9CE6', fg: '#1A6FD4' }
                  }

                  return (
                    <div>
                      <div className="flex items-center justify-between">
                        <div>
                          <p className="text-[16px] font-semibold tracking-tight text-gray-900 capitalize">
                            {calendarDate.toLocaleDateString(dl, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Athens' })}
                          </p>
                          <p className="text-[11px] font-semibold tracking-[1.4px] uppercase text-gray-500 mt-1">
                            {calendarLoading ? t('Φόρτωση...') : `${calendarBookings.length} ${calendarBookings.length === 1 ? t('κράτηση') : t('κρατήσεις')}`}
                          </p>
                        </div>
                        <button
                          id="cal-add-top"
                          onClick={openManualForm}
                          className="inline-flex items-center gap-1.5 px-3.5 py-2.5 rounded-xl bg-gray-900 text-white text-[13px] font-semibold"
                        >
                          <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                          {t('Ραντεβού')}
                        </button>
                      </div>

                      {/* Υπόμνημα */}
                      <div className="flex flex-wrap gap-x-3 gap-y-1 mt-3">
                        {[
                          { c: '#5C9CE6', l: t('Κάρτα') },
                          { c: '#FB923C', l: t('Μετρητά') },
                          { c: '#9CA3AF', l: t('Εκτός πλατφόρμας') },
                          { c: '#34C79A', l: t('Ολοκληρωμένη') },
                          { c: '#C084FC', l: t('Δεν ήρθε') },
                        ].map(x => (
                          <span key={x.l} className="inline-flex items-center gap-1 text-[10px] font-medium text-gray-500">
                            <span className="w-2 h-2 rounded-full" style={{ background: x.c }} />
                            {x.l}
                          </span>
                        ))}
                      </div>

                      {/* Timeline */}
                      <div className="relative mt-3 select-none" style={{ height: timelineHeight }}>
                        {/* Γραμμές ωρών */}
                        {Array.from({ length: (DAY_END - DAY_START) / 60 + 1 }).map((_, i) => {
                          const minutes = DAY_START + i * 60
                          const top = (minutes - DAY_START) * PX_PER_MIN
                          return (
                            <div key={i} className="absolute left-0 right-0 flex items-start" style={{ top }}>
                              <span
                                className="w-[42px] shrink-0 text-[10px] font-semibold text-gray-400 -mt-1.5"
                                style={{ fontVariantNumeric: 'tabular-nums' }}
                              >
                                {String(Math.floor(minutes / 60)).padStart(2, '0')}:00
                              </span>
                              <div className="flex-1 h-px bg-gray-100" />
                            </div>
                          )
                        })}
                        {/* Μισάωρα (αχνές γραμμές) */}
                        {Array.from({ length: (DAY_END - DAY_START) / 60 }).map((_, i) => {
                          const minutes = DAY_START + i * 60 + 30
                          const top = (minutes - DAY_START) * PX_PER_MIN
                          return (
                            <div key={`h-${i}`} className="absolute right-0 h-px bg-gray-50" style={{ top, left: 42 }} />
                          )
                        })}

                        {/* Κρατήσεις */}
                        {placed.map(({ b, s, e, lane }) => {
                          const st = blockStyle(b)
                          const top = Math.max(0, (s - DAY_START) * PX_PER_MIN)
                          const height = Math.max(30, (e - s) * PX_PER_MIN - 3)
                          const areaLeft = 48
                          const widthPct = 100 / laneCount
                          return (
                            <div
                              key={b.id}
                              onClick={b.source === 'manual' ? () => openEditManual(b) : undefined}
                              role={b.source === 'manual' ? 'button' : undefined}
                              className={`absolute rounded-lg px-2 py-1 overflow-hidden ${b.source === 'manual' ? 'cursor-pointer active:scale-[0.98] transition-transform' : ''}`}
                              style={{
                                top,
                                height,
                                left: `calc(${areaLeft}px + (100% - ${areaLeft}px) * ${lane * widthPct / 100})`,
                                width: `calc((100% - ${areaLeft}px) * ${widthPct / 100} - 3px)`,
                                background: st.bg,
                                borderLeft: `3px solid ${st.border}`,
                                opacity: b.status === 'no_show' || b.status === 'cancelled' ? 0.65 : 1,
                              }}
                            >
                              {b.source === 'manual' && (
                                <svg className="absolute top-1 right-1 opacity-60" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke={st.fg} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round"><path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4Z"/></svg>
                              )}
                              <p className="text-[10px] font-bold leading-tight" style={{ color: st.fg, fontVariantNumeric: 'tabular-nums' }}>
                                {b.slot_start_time?.slice(0, 5)}–{`${String(Math.floor(e / 60)).padStart(2, '0')}:${String(e % 60).padStart(2, '0')}`}
                              </p>
                              <p className="text-[11px] font-semibold leading-tight truncate mt-0.5" style={{ color: st.fg }}>
                                {b.customer_name || b.profiles?.full_name || t('Πελάτης')}
                              </p>
                              {height > 56 && (
                                <p className="text-[10px] leading-tight truncate mt-0.5" style={{ color: st.fg, opacity: 0.8 }}>
                                  {tn(b.services?.name) || ''}
                                </p>
                              )}
                            </div>
                          )
                        })}

                        {!calendarLoading && placed.length === 0 && (
                          <p className="absolute left-[60px] top-6 text-[13px] text-gray-400">
                            {t('Δεν υπάρχουν κρατήσεις αυτή τη μέρα.')}
                          </p>
                        )}
                      </div>
                    </div>
                  )
                })()}
              </div>
            )
          })()}

          {/* Αιωρούμενο κουμπί «+ Ραντεβού» — μόνο στο ημερολόγιο, ακολουθεί
              πάντα την οθόνη ώστε ο πλυντηριάς να προσθέτει ραντεβού από
              οποιοδήποτε σημείο του timeline. */}
          {activeTab === 'calendar' && !showManualForm && !calTopVisible && (
            <button
              onClick={openManualForm}
              aria-label={t('Προσθήκη ραντεβού')}
              className="fixed z-40 right-5 flex items-center gap-2 px-5 h-14 rounded-full bg-gray-900 text-white text-[15px] font-semibold active:scale-95 transition-transform bottom-[calc(env(safe-area-inset-bottom,0px)+122px)] lg:bottom-6"
              style={{ boxShadow: '0 8px 24px rgba(0,0,0,0.28)' }}
            >
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
              {t('Ραντεβού')}
            </button>
          )}

          {/* Modal χειροκίνητης κράτησης (τηλεφωνική / εκτός πλατφόρμας) */}
          {showManualForm && (
            <div className="fixed inset-0 z-50 flex items-end justify-center">
              <div className="absolute inset-0 bg-black/30" onClick={() => { setShowManualForm(false); setEditingManual(null) }} />
              {/* max-h + scroll: με ανοιχτό πληκτρολόγιο σκρολάρεις ΠΑΝΤΑ σε όλα τα πεδία/κουμπιά. */}
              <div className="relative bg-white rounded-t-3xl px-5 pt-5 pb-10 w-full max-w-md z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
                <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-3" />
                {/* Κουμπί κλεισίματος — ΠΑΝΤΑ ορατό, ακόμα κι αν το backdrop κρύβεται από το πληκτρολόγιο. */}
                <button
                  onClick={() => { setShowManualForm(false); setEditingManual(null) }}
                  aria-label={t('Κλείσιμο')}
                  className="absolute top-3.5 right-4 w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500"
                >
                  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
                </button>
                <p className="text-base font-semibold text-gray-900 mb-1">{editingManual ? t('Επεξεργασία ραντεβού') : t('Προσθήκη ραντεβού')}</p>
                {editingManual ? (
                  <div className="mb-3">
                    <p className="text-xs text-gray-400 mb-1.5">{t('Ημερομηνία')}</p>
                    <input
                      type="date" value={manualDate}
                      onChange={e => setManualDate(e.target.value)}
                      className="w-full border border-gray-200 rounded-xl px-3.5 py-3 text-sm bg-white focus:outline-none"
                    />
                  </div>
                ) : (
                  <>
                {/* Η ημερομηνία ΕΜΦΑΝΗΣ — να την επιβεβαιώνει ο πλυντηριάς πριν αποθηκεύσει. */}
                <div
                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg mb-2"
                  style={{ background: '#EAF2FD', color: '#1A6FD4' }}
                >
                  <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
                    <rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>
                  </svg>
                  <span className="text-[13px] font-bold tracking-tight capitalize">
                    {calendarDate.toLocaleDateString(dl, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'Europe/Athens' })}
                  </span>
                </div>
                <p className="text-[12px] text-gray-400 mb-4">
                  {t('Για κρατήσεις που έρχονται από τηλέφωνο ή από τον πάγκο. Δεσμεύει την ώρα ώστε να μη διπλοκλειστεί. Το ραντεβού θα μπει στην παραπάνω ημερομηνία — αν θες άλλη μέρα, κλείσε και διάλεξέ τη πρώτα στο ημερολόγιο.')}
                </p>

                  </>
                )}

                <div className="mb-3">
                  <p className="text-xs text-gray-400 mb-1.5">{t('Υπηρεσία')}</p>
                  <select
                    value={manualServiceName}
                    onChange={e => setManualServiceName(e.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-3 text-sm bg-white focus:outline-none"
                  >
                    {/* ΜΟΝΟ οι υπηρεσίες που έχει ενεργοποιήσει το σημείο στο Washio —
                        ό,τι προσφέρει στην πλατφόρμα μπορεί να το βάλει και ως δικό του ραντεβού. */}
                    {bookableServices.filter(s => s.is_active).map(s => (
                      <option key={s.id} value={s.name}>
                        {tn(s.name)} · {formatDuration(s.duration_minutes, locale)}
                      </option>
                    ))}
                    {/* Σε επεξεργασία: κράτα και την υπηρεσία της κράτησης, ακόμα κι αν δεν είναι πια ενεργή. */}
                    {manualServiceName && !bookableServices.some(s => s.is_active && s.name === manualServiceName) && (
                      <option value={manualServiceName}>{manualServiceName}</option>
                    )}
                  </select>
                </div>

                <div className="mb-3">
                  <p className="text-xs text-gray-400 mb-1.5">{t('Ώρα έναρξης')}</p>
                  <select
                    value={manualTime}
                    onChange={e => setManualTime(e.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-3 text-sm bg-white focus:outline-none"
                    style={{ fontVariantNumeric: 'tabular-nums' }}
                  >
                    {(() => {
                      const grid = Array.from({ length: 28 }).map((_, i) => {
                        const m = 8 * 60 + i * 30
                        return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
                      })
                      const all = grid.includes(manualTime) ? grid : [...grid, manualTime].sort()
                      return all.map(t => <option key={t} value={t}>{t}</option>)
                    })()}
                  </select>
                </div>

                <div className="grid grid-cols-2 gap-2 mb-3">
                  <div>
                    <p className="text-xs text-gray-400 mb-1.5">{t('Όνομα')}</p>
                    <input
                      type="text" value={manualFirstName}
                      onChange={e => setManualFirstName(e.target.value)}
                      className="w-full border border-gray-200 rounded-xl px-3.5 py-3 text-sm focus:outline-none"
                    />
                  </div>
                  <div>
                    <p className="text-xs text-gray-400 mb-1.5">{t('Επίθετο')} <span className="text-gray-300">({t('προαιρετικό')})</span></p>
                    <input
                      type="text" value={manualLastName}
                      onChange={e => setManualLastName(e.target.value)}
                      className="w-full border border-gray-200 rounded-xl px-3.5 py-3 text-sm focus:outline-none"
                    />
                  </div>
                </div>

                <div className="mb-4">
                  <p className="text-xs text-gray-400 mb-1.5">{t('Κινητό')}</p>
                  <input
                    type="tel" value={manualPhone}
                    onChange={e => setManualPhone(e.target.value)}
                    className="w-full border border-gray-200 rounded-xl px-3.5 py-3 text-sm focus:outline-none"
                  />
                </div>

                {manualError && <p className="text-[12px] text-red-500 mb-3">{manualError}</p>}

                <button
                  onClick={() => {
                    // Κλείσε το πληκτρολόγιο πριν την αποθήκευση — αποφεύγει κολλήματα του iOS WebView.
                    ;(document.activeElement as HTMLElement | null)?.blur?.()
                    createManualBooking()
                  }}
                  disabled={manualSaving}
                  className="w-full bg-gray-900 text-white text-sm font-medium py-3.5 rounded-xl disabled:opacity-40"
                >
                  {manualSaving
                    ? t('Αποθήκευση...')
                    : editingManual
                      ? t('Αποθήκευση αλλαγών')
                      : `${t('Αποθήκευση για')} ${calendarDate.toLocaleDateString(dl, { day: 'numeric', month: 'short', timeZone: 'Europe/Athens' })} · ${manualTime}`}
                </button>
                {editingManual && (
                  <button
                    onClick={deleteManualBooking}
                    disabled={manualDeleting || manualSaving}
                    className="w-full mt-2.5 border border-red-200 text-red-600 text-sm font-medium py-3 rounded-xl disabled:opacity-40"
                  >
                    {manualDeleting ? t('Διαγραφή...') : t('Διαγραφή ραντεβού')}
                  </button>
                )}
              </div>
            </div>
          )}

          {activeTab === 'services' && (
            <div className="space-y-4">
              {/* ───────── ΒΑΣΙΚΕΣ ΥΠΗΡΕΣΙΕΣ ───────── */}
              <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500">
                {t('Βασικές υπηρεσίες')}
              </p>
              <p className="text-[13px] text-gray-500 -mt-2 leading-relaxed">
                {t('Ενεργοποίησε όσες υπηρεσίες προσφέρεις και όρισε τιμή για ΙΧ, SUV και Μοτοσικλέτα. Μια υπηρεσία εμφανίζεται στους πελάτες μόνο όταν είναι ενεργή ΚΑΙ έχει τιμή.')}
              </p>

              <div className="space-y-2.5">
                {(() => {
                  // ΚΕΝΤΡΙΚΟΣ κατάλογος + ό,τι έχει ήδη το σημείο (merge κατά όνομα).
                  const catalogView = catalog.map(c => {
                    const existing = bookableServices.find(s => s.name === c.name)
                    return {
                      key: c.name,
                      id: existing?.id ?? null,
                      name: c.name,
                      duration_minutes: existing?.duration_minutes ?? c.duration_minutes,
                      vehicles: c.vehicles,
                      price: existing?.price ?? 0,
                      price_moto: existing?.price_moto ?? null,
                      price_suv: existing?.price_suv ?? null,
                      display_duration_minutes: existing?.display_duration_minutes ?? null,
                      is_active: existing?.is_active ?? false,
                      is_range: existing?.is_range ?? c.is_range ?? false,
                      price_min: existing?.price_min ?? null,
                      price_max: existing?.price_max ?? null,
                      price_min_suv: existing?.price_min_suv ?? null,
                      price_max_suv: existing?.price_max_suv ?? null,
                    }
                  })
                  // Τυχόν custom υπηρεσίες του σημείου εκτός καταλόγου — εμφανίζονται κι αυτές.
                  const extras = bookableServices
                    .filter(s => !catalog.some(c => c.name === s.name))
                    .map(s => ({
                      key: s.name, id: s.id as string | null, name: s.name,
                      duration_minutes: s.duration_minutes,
                      vehicles: ['ΙΧ', 'SUV', 'Μοτοσικλέτα'] as CatalogService['vehicles'],
                      price: s.price, price_moto: s.price_moto ?? null, price_suv: s.price_suv ?? null,
                      display_duration_minutes: s.display_duration_minutes ?? null,
                      is_active: s.is_active,
                      is_range: s.is_range ?? false,
                      price_min: s.price_min ?? null,
                      price_max: s.price_max ?? null,
                      price_min_suv: s.price_min_suv ?? null,
                      price_max_suv: s.price_max_suv ?? null,
                    }))

                  return [...catalogView, ...extras].map(bs => {
                    const forMoto = bs.vehicles.includes('Μοτοσικλέτα')
                    const forCar = bs.vehicles.includes('ΙΧ')
                    const missingPrice = bs.is_active && (
                      bs.is_range
                        ? !((Number(bs.price_min) > 0 && Number(bs.price_max) > 0) || (Number(bs.price_min_suv) > 0 && Number(bs.price_max_suv) > 0))
                        : !(Number(bs.price) > 0) && !(Number(bs.price_moto) > 0)
                    )
                    return (
                      <div
                        key={bs.key}
                        className="bg-white border border-gray-100 rounded-2xl p-4"
                        style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                      >
                        <div className="flex items-center justify-between">
                          <div className="flex-1 min-w-0">
                            <p className="text-[15px] font-semibold tracking-tight text-gray-900">
                              {tn(bs.name)}
                              <span className="text-[12px] font-medium text-gray-400 ml-1.5">· {formatDuration(bs.duration_minutes, locale)}</span>
                            </p>
                            <p className={`text-[12px] font-medium mt-0.5 ${bs.is_active ? 'text-green-600' : 'text-gray-400'}`}>
                              {bs.is_active ? t('● Ενεργή') : t('○ Ανενεργή')}
                              {!forCar && <span className="text-gray-400"> {t('· μόνο μοτοσικλέτα')}</span>}
                            </p>
                          </div>
                          <button
                            onClick={() => { lightTap(); toggleCoreService(bs.name, bs.id, !bs.is_active) }}
                            className="relative w-[44px] h-[26px] rounded-full transition-colors shrink-0"
                            style={{ background: bs.is_active ? '#34C759' : '#E5E5E5' }}
                          >
                            <div
                              className="absolute top-0.5 w-[22px] h-[22px] rounded-full bg-white transition-all"
                              style={{
                                left: bs.is_active ? 20 : 2,
                                boxShadow: '0 2px 4px rgba(0,0,0,0.15), 0 1px 0 rgba(0,0,0,0.04)',
                              }}
                            />
                          </button>
                        </div>

                        {bs.is_active && bs.id && (
                          <>
                            {bs.is_range ? (
                              /* Υπηρεσία ΕΥΡΟΥΣ (βιολογικός): min–max ανά όχημα, μετρητά, εκτίμηση επιτόπου. */
                              <div className="mt-4 pt-4 border-t border-gray-100 space-y-2">
                                <p className="text-[11px] text-gray-500 leading-snug">
                                  {t('Ο πελάτης πληρώνει')} <strong>{t('μετρητά')}</strong>{t('· η τελική τιμή λέγεται επιτόπου μετά την εκτίμηση. Όρισε εύρος (από–έως) ανά όχημα.')}
                                </p>
                                {([
                                  ['ΙΧ', 'price_min', 'price_max', bs.price_min, bs.price_max] as const,
                                  ['SUV', 'price_min_suv', 'price_max_suv', bs.price_min_suv, bs.price_max_suv] as const,
                                ]).map(([label, minField, maxField, minVal, maxVal]) => (
                                  <div key={label} className="bg-gray-50 rounded-xl p-2.5">
                                    <p className="text-[10px] font-semibold tracking-[1.2px] uppercase text-gray-500 mb-1.5">{t(label)}</p>
                                    <div className="flex items-center gap-2">
                                      <div className="flex items-center gap-1 flex-1">
                                        <span className="text-[12px] text-gray-400 shrink-0">{t('από €')}</span>
                                        <input
                                          type="number"
                                          defaultValue={minVal && Number(minVal) > 0 ? Number(minVal) : ''}
                                          placeholder="—"
                                          onBlur={e => {
                                            const v = parseFloat(e.target.value)
                                            if (isNaN(v) || v <= 0 || !bs.id) return
                                            updateBaseService(bs.id, { [minField]: v } as Partial<BookableService>)
                                          }}
                                          className="w-full bg-transparent text-[16px] font-bold tracking-tight text-gray-900 focus:outline-none"
                                          style={{ fontVariantNumeric: 'tabular-nums' }}
                                        />
                                      </div>
                                      <span className="text-gray-300">–</span>
                                      <div className="flex items-center gap-1 flex-1">
                                        <span className="text-[12px] text-gray-400 shrink-0">{t('έως €')}</span>
                                        <input
                                          type="number"
                                          defaultValue={maxVal && Number(maxVal) > 0 ? Number(maxVal) : ''}
                                          placeholder="—"
                                          onBlur={e => {
                                            const v = parseFloat(e.target.value)
                                            if (isNaN(v) || v <= 0 || !bs.id) return
                                            updateBaseService(bs.id, { [maxField]: v } as Partial<BookableService>)
                                          }}
                                          className="w-full bg-transparent text-[16px] font-bold tracking-tight text-gray-900 focus:outline-none"
                                          style={{ fontVariantNumeric: 'tabular-nums' }}
                                        />
                                      </div>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            ) : (
                            <div className={`mt-4 pt-4 border-t border-gray-100 grid gap-2 ${forCar && forMoto ? 'grid-cols-3' : forCar ? 'grid-cols-2' : 'grid-cols-1'}`}>
                              {([
                                ...(forCar ? [['ΙΧ', 'price', bs.price] as const, ['SUV', 'price_suv', bs.price_suv] as const] : []),
                                ...(forMoto ? [['Μοτο', 'price_moto', bs.price_moto] as const] : []),
                              ]).map(([label, field, value]) => (
                                <div key={field} className="bg-gray-50 rounded-xl p-2.5">
                                  <p className="text-[10px] font-semibold tracking-[1.2px] uppercase text-gray-500 mb-1">
                                    {t(label)}
                                  </p>
                                  <div className="flex items-center gap-1">
                                    <span className="text-[14px] font-semibold text-gray-500">€</span>
                                    <input
                                      type="number"
                                      defaultValue={value && Number(value) > 0 ? Number(value) : ''}
                                      placeholder="—"
                                      onBlur={e => {
                                        const val = parseFloat(e.target.value)
                                        if (isNaN(val) || val <= 0 || !bs.id) return
                                        updateBaseService(bs.id, { [field]: val } as Partial<BookableService>)
                                      }}
                                      className="w-full bg-transparent text-[17px] font-bold tracking-tight text-gray-900 focus:outline-none"
                                      style={{ fontVariantNumeric: 'tabular-nums' }}
                                    />
                                  </div>
                                </div>
                              ))}
                            </div>
                            )}
                            {/* Ενημερωτική διάρκεια πλυσίματος — φαίνεται στον πελάτη στο checkout.
                                ΔΕΝ επηρεάζει τα slots. */}
                            <div className="mt-2 flex items-center justify-between bg-gray-50 rounded-xl px-3 py-2.5">
                              <p className="text-[12px] font-medium text-gray-600">{t('Διάρκεια πλυσίματος')}</p>
                              <DurationField
                                minutes={bs.display_duration_minutes && bs.display_duration_minutes > 0 ? bs.display_duration_minutes : null}
                                onSave={val => { if (bs.id) updateBaseService(bs.id, { display_duration_minutes: val } as Partial<BookableService>) }}
                              />
                            </div>
                            {missingPrice && (
                              <p className="text-[11px] font-medium text-orange-600 mt-2">
                                {t('⚠ Βάλε τιμή για να εμφανιστεί η υπηρεσία στους πελάτες.')}
                              </p>
                            )}
                          </>
                        )}
                      </div>
                    )
                  })
                })()}
              </div>

              <div className="h-px bg-gray-100" />

              {/* ───────── ΔΕΥΤΕΡΕΥΟΥΣΕΣ ΥΠΗΡΕΣΙΕΣ ───────── */}
              <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500">
                {t('Δευτερεύουσες υπηρεσίες')}
              </p>
              <p className="text-[13px] text-gray-500 -mt-2 leading-relaxed">
                {t('Πρόσθετα που μπορεί να επιλέξει ο πελάτης μαζί με τη βασική υπηρεσία.')}
              </p>

              <div className="space-y-2.5">
                {services.map(service => (
                  <div
                    key={service.id}
                    className="bg-white border border-gray-100 rounded-2xl p-4"
                    style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex-1 min-w-0">
                        <p className="text-[15px] font-semibold tracking-tight text-gray-900">
                          {tn(service.service_name)}
                        </p>
                        <p className={`text-[12px] font-medium mt-0.5 ${service.is_active ? 'text-green-600' : 'text-gray-400'}`}>
                          {service.is_active ? t('● Ενεργή') : t('○ Ανενεργή')}
                        </p>
                      </div>
                      <button
                        onClick={() => toggleAddon(service)}
                        className="relative w-[44px] h-[26px] rounded-full transition-colors shrink-0"
                        style={{ background: service.is_active ? '#34C759' : '#E5E5E5' }}
                      >
                        <div
                          className="absolute top-0.5 w-[22px] h-[22px] rounded-full bg-white transition-all"
                          style={{
                            left: service.is_active ? 20 : 2,
                            boxShadow: '0 2px 4px rgba(0,0,0,0.15), 0 1px 0 rgba(0,0,0,0.04)',
                          }}
                        />
                      </button>
                    </div>

                    {service.is_active && (
                      <div className="mt-4 pt-4 border-t border-gray-100">
                        {/* Πρόσθετες υπηρεσίες: ΜΙΑ τιμή (χωρίς ΙΧ/SUV/μοτό). */}
                        <div className="bg-gray-50 rounded-xl p-3">
                          <p className="text-[10px] font-semibold tracking-[1.4px] uppercase text-gray-500 mb-1.5">
                            {t('Τιμή')}
                          </p>
                          <div className="flex items-center gap-1.5">
                            <span className="text-[16px] font-semibold text-gray-500">€</span>
                            <input
                              type="number"
                              defaultValue={service.price_override ?? ''}
                              placeholder="0"
                              onBlur={async e => {
                                const val = parseFloat(e.target.value)
                                if (isNaN(val)) return
                                await updatePriceOverride(service, val)
                              }}
                              className="w-full bg-transparent text-[20px] font-bold tracking-tight text-gray-900 focus:outline-none"
                              style={{ fontVariantNumeric: 'tabular-nums' }}
                            />
                          </div>
                          {service.price_override == null && (
                            <p className="text-[11px] text-amber-600 mt-1.5 leading-snug">
                              {t('Βάλε τιμή — χωρίς τιμή δεν εμφανίζεται στους πελάτες.')}
                            </p>
                          )}
                          {service.price_override != null && Number(service.price_override) === 0 && (
                            <p className="text-[11px] text-green-600 mt-1.5 leading-snug">
                              {t('Τιμή 0 → οι πελάτες το βλέπουν «Δωρεάν».')}
                            </p>
                          )}
                        </div>
                        <div className="bg-gray-50 rounded-xl p-3 mt-2">
                          <p className="text-[10px] font-semibold tracking-[1.4px] uppercase text-gray-500 mb-1.5">
                            {t('Σημείωση (προαιρετικά)')}
                          </p>
                          <input
                            type="text"
                            maxLength={40}
                            defaultValue={service.note || ''}
                            placeholder={t('π.χ. με κρυσταλλοποίηση')}
                            onBlur={e => updateAddonNote(service, e.target.value)}
                            className="w-full bg-transparent text-[14px] text-gray-900 focus:outline-none"
                          />
                          <p className="text-[11px] text-gray-400 mt-1 leading-snug">{t('Έως 40 χαρακτήρες · φαίνεται κάτω από το όνομα στο καλάθι.')}</p>
                        </div>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {services.length === 0 && (
                <div className="flex flex-col items-center text-center pt-12">
                  <div
                    className="w-16 h-16 rounded-2xl bg-white border border-gray-100 flex items-center justify-center text-gray-400 mb-4"
                    style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                  >
                    <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                      <path d="M5 13V8a4 4 0 0 1 4-4h2M11 4a3 3 0 0 1 3 3v6"/>
                      <path d="M3 13h18"/>
                      <path d="M8 16v1M12 16v3M16 16v1"/>
                    </svg>
                  </div>
                  <p className="text-[15px] font-semibold tracking-tight text-gray-900">
                    {t('Δεν υπάρχουν διαθέσιμες υπηρεσίες')}
                  </p>
                </div>
              )}
            </div>
          )}

          {activeTab === 'promotions' && !isAdminUser && (
            <div className="rounded-2xl border border-gray-100 bg-gray-50 px-5 py-10 text-center">
              <p className="text-[28px]">🔒</p>
              <p className="text-[16px] font-bold text-gray-900 mt-2">{t('Οι προωθήσεις έρχονται σύντομα')}</p>
              <p className="text-[13px] text-gray-500 mt-1.5 leading-relaxed">{t('Θέλεις προσφορά για το πλυντήριό σου; Μίλα με την ομάδα της Washio και τη στήνουμε μαζί.')}</p>
            </div>
          )}
          {activeTab === 'supplies' && suppliesOn && location?.id && (
            <SuppliesPanel locationId={location.id} />
          )}
          {activeTab === 'promotions' && isAdminUser && location?.id && (
            <PromotionsPanel locationId={location.id} services={bookableServices.map(s => ({ id: s.id, service_name: tn(s.name), price: s.price, is_active: s.is_active, is_range: s.is_range }))} t={t} />
          )}

          {activeTab === 'hours' && (() => {
            const todayDayOfWeek = (() => {
              const d = new Date().getDay()
              return d === 0 ? 7 : d
            })()

            return (
              <div className="space-y-6">
                {/* Weekly hours section */}
                <div>
                  <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500 mb-3">
                    {t('Εβδομαδιαίο ωράριο')}
                  </p>
                  <div className="space-y-2">
                    {hours.map((row, idx) => {
                      const isToday = row.day_of_week === todayDayOfWeek
                      return (
                        <div
                          key={row.day_of_week}
                          className="bg-white border border-gray-100 rounded-[14px] p-3.5"
                          style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                        >
                          <div className="flex items-center justify-between">
                            <div className="flex items-center gap-2">
                              <p className="text-[15px] font-semibold tracking-tight text-gray-900">{t(DAYS[idx])}</p>
                              {isToday && (
                                <span className="px-2 py-0.5 rounded-full bg-gray-50 text-gray-500 text-[10px] font-semibold tracking-[0.4px] uppercase">
                                  {t('Σήμερα')}
                                </span>
                              )}
                            </div>
                            <div className="flex items-center gap-2.5">
                              <button
                                onClick={() => setHours(prev => prev.map(h => h.day_of_week === row.day_of_week ? { ...h, is_open: !h.is_open } : h))}
                                className="relative w-[44px] h-[26px] rounded-full transition-colors"
                                style={{ background: row.is_open ? '#34C759' : '#E5E5E5' }}
                              >
                                <div
                                  className="absolute top-0.5 w-[22px] h-[22px] rounded-full bg-white transition-all"
                                  style={{
                                    left: row.is_open ? 20 : 2,
                                    boxShadow: '0 2px 4px rgba(0,0,0,0.15), 0 1px 0 rgba(0,0,0,0.04)',
                                  }}
                                />
                              </button>
                              <span className={`text-[12px] font-semibold ${row.is_open ? 'text-gray-500' : 'text-gray-400'}`}>
                                {row.is_open ? t('Ανοιχτό') : t('Κλειστό')}
                              </span>
                            </div>
                          </div>
                          {row.is_open && (() => {
                            const upd = (patch: Partial<LocationHour>) => setHours(prev => prev.map(h => h.day_of_week === row.day_of_week ? { ...h, ...patch } : h))
                            const sel = (value: string, onChange: (v: string) => void) => (
                              <select
                                value={String(value || '').slice(0, 5)}
                                onChange={e => onChange(e.target.value)}
                                className="bg-white border border-gray-200 rounded-lg px-3 py-1.5 text-[13px] font-semibold text-gray-900 focus:outline-none"
                                style={{ fontVariantNumeric: 'tabular-nums' }}
                              >
                                {HOUR_OPTIONS.map(h => <option key={h} value={h}>{h}</option>)}
                              </select>
                            )
                            const has2 = !!(row.open_time2 && row.close_time2)
                            return (
                              <div className="mt-3 space-y-2">
                                <div className="flex items-center gap-2.5">
                                  {sel(row.open_time, v => upd({ open_time: v }))}
                                  <span className="text-[12px] text-gray-400">{t('έως')}</span>
                                  {sel(row.close_time, v => upd({ close_time: v }))}
                                  {!has2 && (
                                    <button
                                      type="button"
                                      onClick={() => {
                                        // Πρόταση 2ου ωραρίου: 1 ώρα μετά το τέλος του 1ου, έως 21:00.
                                        const ct = String(row.close_time).slice(0, 5)
                                        const end = (Number(ct.slice(0, 2)) || 15) * 60 + (Number(ct.slice(3, 5)) || 0)
                                        const fmt = (m: number) => `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`
                                        const o2 = fmt(Math.min(end + 60, 21 * 60))
                                        const c2 = fmt(Math.min(Math.max(end + 5 * 60, 18 * 60), 22 * 60))
                                        upd({ open_time2: o2, close_time2: c2 }); lightTap()
                                      }}
                                      aria-label={t('Δεύτερο ωράριο')}
                                      title={t('Δεύτερο ωράριο')}
                                      className="ml-auto w-8 h-8 rounded-lg border border-gray-200 bg-white text-gray-700 text-[18px] leading-none flex items-center justify-center"
                                    >+</button>
                                  )}
                                </div>
                                {has2 && (
                                  <div className="flex items-center gap-2.5">
                                    {sel(row.open_time2 as string, v => upd({ open_time2: v }))}
                                    <span className="text-[12px] text-gray-400">{t('έως')}</span>
                                    {sel(row.close_time2 as string, v => upd({ close_time2: v }))}
                                    <button
                                      type="button"
                                      onClick={() => { upd({ open_time2: null, close_time2: null }); lightTap() }}
                                      aria-label={t('Αφαίρεση 2ου ωραρίου')}
                                      className="ml-auto w-8 h-8 rounded-lg border border-gray-200 bg-white text-gray-400 text-[16px] leading-none flex items-center justify-center"
                                    >×</button>
                                  </div>
                                )}
                              </div>
                            )
                          })()}
                        </div>
                      )
                    })}
                  </div>

                  <button
                    onClick={saveHours}
                    disabled={savingHours}
                    className="w-full h-12 mt-4 rounded-xl bg-gray-900 text-white text-[14px] font-semibold tracking-tight disabled:opacity-40"
                  >
                    {savingHours ? t('Αποθήκευση...') : t('Αποθήκευση ωραρίου')}
                  </button>
                </div>

                {/* Divider */}
                <div className="h-px bg-gray-100" />

                {/* Exceptions section */}
                <div>
                  <div className="flex items-center justify-between mb-3">
                    <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500">
                      {t('Εξαιρέσεις ημερών')}
                    </p>
                    <button
                      onClick={() => setShowExceptionPicker(true)}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-900 text-white text-[12px] font-semibold"
                    >
                      <svg width="13" height="13" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                      {t('Προσθήκη')}
                    </button>
                  </div>

                  {exceptions.length === 0 ? (
                    <p className="text-[13px] text-gray-400">{t('Δεν υπάρχουν εξαιρέσεις.')}</p>
                  ) : (
                    <div className="space-y-2">
                      {(() => {
                        // Συνεχόμενες μέρες με ίδια εξαίρεση → μία γραμμή «17 – 24 Νοε».
                        const sig = (e: HourException) => `${e.is_closed}|${e.closed_from || ''}|${e.closed_to || ''}|${JSON.stringify(e.periods || [])}`
                        const nextDay = (k: string) => { const d = new Date(k + 'T12:00:00Z'); d.setUTCDate(d.getUTCDate() + 1); return d.toISOString().slice(0, 10) }
                        const groups: (HourException & { end: string; n: number })[] = []
                        for (const e of exceptions) {
                          const g = groups[groups.length - 1]
                          if (g && nextDay(g.end) === e.exception_date && sig(g) === sig(e)) { g.end = e.exception_date; g.n++ }
                          else groups.push({ ...e, end: e.exception_date, n: 1 })
                        }
                        return groups
                      })().map(ex => (
                        <div
                          key={ex.exception_date}
                          className="bg-white border border-gray-100 rounded-[14px] px-3.5 py-3 flex items-center gap-3"
                          style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                        >
                          <div className="flex-1">
                            <p className="text-[14px] font-semibold text-gray-900">
                              {new Date(ex.exception_date).toLocaleDateString(dl, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Athens' })}
                              {ex.n > 1 && <> – {new Date(ex.end).toLocaleDateString(dl, { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'Europe/Athens' })} <span className="text-[12px] font-medium text-gray-400">· {ex.n} {t('μέρες')}</span></>}
                            </p>
                            {ex.is_closed ? (
                              <span
                                className="inline-flex items-center mt-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold"
                                style={{ background: '#FCEAEA', color: '#B43C3C' }}
                              >
                                {t('Κλειστά όλη τη μέρα')}
                              </span>
                            ) : ex.closed_from && ex.closed_to ? (
                              <span
                                className="inline-flex items-center mt-1.5 px-2 py-0.5 rounded-md text-[11px] font-semibold"
                                style={{ background: '#FFEDD5', color: '#C2410C', fontVariantNumeric: 'tabular-nums' }}
                              >
                                {t('Κλειστά')} {ex.closed_from.slice(0, 5)} – {ex.closed_to.slice(0, 5)}
                              </span>
                            ) : (
                              <p className="text-[12px] text-gray-500 mt-1" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                {(ex.periods || []).map(p => `${t('Ανοιχτά')} ${p.open} – ${p.close}`).join(' · ') || '—'}
                              </p>
                            )}
                          </div>
                          <button
                            onClick={() => deleteException(ex.exception_date, ex.end)}
                            className="text-[11px] font-medium text-red-500 underline underline-offset-[2px]"
                          >
                            {t('Διαγραφή')}
                          </button>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

              {/* Exception picker modal — Εξαίρεση ημέρας ή Εξαίρεση ώρας */}
              {showExceptionPicker && (
                <div className="fixed inset-0 z-50 flex items-end justify-center">
                  <div className="absolute inset-0 bg-black/30" onClick={() => setShowExceptionPicker(false)} />
                  <div className="relative bg-white rounded-t-3xl px-5 pt-5 pb-10 w-full max-w-md z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
                    <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-3" />
                    <button
                      onClick={() => setShowExceptionPicker(false)}
                      aria-label={t('Κλείσιμο')}
                      className="absolute top-3.5 right-4 w-8 h-8 rounded-full bg-gray-100 flex items-center justify-center text-gray-500"
                    >
                      <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>
                    </button>
                    <p className="text-base font-semibold text-gray-900 mb-1">{t('Προσθήκη εξαίρεσης')}</p>
                    <p className="text-[12px] text-gray-400 mb-4">{t('Δήλωσε πότε ΔΕΝ θα δουλέψεις — οι ώρες κλείνουν αυτόματα για κρατήσεις.')}</p>

                    {/* Δύο επιλογές */}
                    <div className="grid grid-cols-2 gap-2 mb-4">
                      <button
                        onClick={() => { setExceptionMode('day'); lightTap() }}
                        className={`rounded-xl border-2 p-3.5 text-left transition-colors ${
                          exceptionMode === 'day' ? 'border-gray-900 bg-gray-900' : 'border-gray-200 bg-white'
                        }`}
                      >
                        <p className={`text-[14px] font-semibold ${exceptionMode === 'day' ? 'text-white' : 'text-gray-900'}`}>
                          {t('Εξαίρεση ημέρας')}
                        </p>
                        <p className={`text-[11px] mt-1 leading-snug ${exceptionMode === 'day' ? 'text-white/70' : 'text-gray-400'}`}>
                          {t('Κλειστά όλη τη μέρα')}
                        </p>
                      </button>
                      <button
                        onClick={() => { setExceptionMode('hours'); lightTap() }}
                        className={`rounded-xl border-2 p-3.5 text-left transition-colors ${
                          exceptionMode === 'hours' ? 'border-gray-900 bg-gray-900' : 'border-gray-200 bg-white'
                        }`}
                      >
                        <p className={`text-[14px] font-semibold ${exceptionMode === 'hours' ? 'text-white' : 'text-gray-900'}`}>
                          {t('Εξαίρεση ώρας')}
                        </p>
                        <p className={`text-[11px] mt-1 leading-snug ${exceptionMode === 'hours' ? 'text-white/70' : 'text-gray-400'}`}>
                          {t('Κλειστά από–έως')}
                        </p>
                      </button>
                    </div>

                    {/* Ημερομηνία — και στις δύο επιλογές */}
                    <div className="mb-4">
                      <p className="text-xs text-gray-400 mb-1.5">{t('Ημερομηνία')}</p>
                      {(() => {
                        const key = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
                        const today = key(new Date())
                        const y = exCalMonth.getFullYear(), m = exCalMonth.getMonth()
                        const lead = (new Date(y, m, 1).getDay() + 6) % 7 // Δευτέρα πρώτη
                        const count = new Date(y, m + 1, 0).getDate()
                        const cells: (string | null)[] = [...Array(lead).fill(null), ...Array.from({ length: count }, (_, i) => key(new Date(y, m, i + 1)))]
                        const end = exceptionEnd && exceptionEnd > exceptionDate ? exceptionEnd : ''
                        const pick = (k: string) => {
                          lightTap()
                          if (exceptionDate && !end && k > exceptionDate) setExceptionEnd(k) // 2ο πάτημα → διάστημα
                          else { setExceptionDate(k); setExceptionEnd('') }                    // 1ο ή 3ο → μία μέρα
                        }
                        const fmt = (k: string) => new Date(k + 'T12:00:00').toLocaleDateString(dl, { weekday: 'short', day: 'numeric', month: 'short' })
                        const nDays = end ? Math.round((new Date(end + 'T12:00:00Z').getTime() - new Date(exceptionDate + 'T12:00:00Z').getTime()) / 86400000) + 1 : 1
                        const canPrev = key(new Date(y, m, 1)) > today
                        return (
                          <div className="border border-gray-200 rounded-xl p-3">
                            <div className="flex items-center justify-between mb-2">
                              <button type="button" disabled={!canPrev} onClick={() => setExCalMonth(new Date(y, m - 1, 1))}
                                className="w-8 h-8 rounded-full bg-gray-100 text-gray-600 disabled:opacity-30" aria-label={t('Προηγούμενος μήνας')}>‹</button>
                              <p className="text-[13px] font-semibold text-gray-900 capitalize">{exCalMonth.toLocaleDateString(dl, { month: 'long', year: 'numeric' })}</p>
                              <button type="button" onClick={() => setExCalMonth(new Date(y, m + 1, 1))}
                                className="w-8 h-8 rounded-full bg-gray-100 text-gray-600" aria-label={t('Επόμενος μήνας')}>›</button>
                            </div>
                            <div className="grid grid-cols-7 text-center text-[10px] font-semibold text-gray-400 mb-1">
                              {[0, 1, 2, 3, 4, 5, 6].map(i => <span key={i}>{new Date(2024, 0, 1 + i).toLocaleDateString(dl, { weekday: 'narrow' })}</span>)}
                            </div>
                            <div className="grid grid-cols-7 gap-y-1">
                              {cells.map((k, i) => {
                                if (!k) return <span key={'e' + i} />
                                const past = k < today
                                const isStart = k === exceptionDate, isEnd = !!end && k === end
                                const inside = !!end && k > exceptionDate && k < end
                                return (
                                  <button key={k} type="button" disabled={past} onClick={() => pick(k)}
                                    className={`h-9 text-[13px] ${past ? 'text-gray-300' : isStart || isEnd ? 'bg-gray-900 text-white font-semibold' : inside ? 'bg-gray-200 text-gray-900' : 'text-gray-800'} ${
                                      isStart && end ? 'rounded-l-full' : isEnd ? 'rounded-r-full' : inside ? '' : 'rounded-full'}`}
                                    style={{ fontVariantNumeric: 'tabular-nums' }}>
                                    {Number(k.slice(8))}
                                  </button>
                                )
                              })}
                            </div>
                            <p className="mt-2.5 text-[12px] text-gray-600">
                              {!exceptionDate ? t('Πάτησε μια μέρα. Για διάστημα, πάτησε και την τελευταία μέρα.')
                                : end ? <><b>{fmt(exceptionDate)} – {fmt(end)}</b> · {nDays} {t('μέρες')}</>
                                : <><b>{fmt(exceptionDate)}</b> · {t('για διάστημα πάτησε και την τελευταία μέρα')}</>}
                            </p>
                          </div>
                        )
                      })()}
                    </div>

                    {/* Διάστημα — μόνο στην εξαίρεση ώρας */}
                    {exceptionMode === 'hours' && (
                      <div className="mb-4">
                        <p className="text-xs text-gray-400 mb-1.5">{t('Δεν θα δουλέψω από — έως')}</p>
                        <div className="flex items-center gap-2">
                          <select value={exceptionFrom}
                            onChange={e => setExceptionFrom(e.target.value)}
                            className="flex-1 border border-gray-200 rounded-lg px-3 py-2.5 text-sm bg-white">
                            {HOUR_OPTIONS.map(h => <option key={h} value={h}>{h}</option>)}
                          </select>
                          <span className="text-gray-400 text-xs">{t('έως')}</span>
                          <select value={exceptionTo}
                            onChange={e => setExceptionTo(e.target.value)}
                            className="flex-1 border border-gray-200 rounded-lg px-3 py-2.5 text-sm bg-white">
                            {HOUR_OPTIONS.map(h => <option key={h} value={h}>{h}</option>)}
                          </select>
                        </div>
                        {exceptionFrom >= exceptionTo && (
                          <p className="text-[11px] text-red-500 mt-1.5">{t('Η ώρα «έως» πρέπει να είναι μετά την «από».')}</p>
                        )}
                      </div>
                    )}

                    <button
                      onClick={saveException}
                      disabled={!exceptionDate || (exceptionMode === 'hours' && exceptionFrom >= exceptionTo)}
                      className="w-full bg-gray-900 text-white text-sm font-medium py-3.5 rounded-xl disabled:opacity-40"
                    >
                      {t('Αποθήκευση')}
                    </button>
                  </div>
                </div>
              )}
              </div>
            )
          })()}

          {activeTab === 'settings' && (
            <div className="space-y-5">
              {/* Σκάνερ καταστήματος: link για τους υπαλλήλους (check-in με QR χωρίς login) — σε ΟΛΑ τα πλυντήρια */}
              {location?.id && (
                <StoreScannerLink locationId={location.id} locationName={location.name} />
              )}
              <div
                className="bg-white border border-gray-100 rounded-[14px] p-4"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
              >
                <p className="text-[15px] font-semibold tracking-tight text-gray-900">{t('Γλώσσα')}</p>
                <p className="text-[13px] text-gray-500 mt-1 leading-relaxed">{t('Η γλώσσα του dashboard σε αυτή τη συσκευή.')}</p>
                <div className="grid grid-cols-2 gap-2 mt-4 p-1 bg-gray-50 rounded-xl border border-gray-100">
                  {([['el', 'Ελληνικά'], ['en', 'English']] as const).map(([code, name]) => (
                    <button
                      key={code}
                      type="button"
                      onClick={() => { setLocale(code); selectionHaptic() }}
                      className={`h-10 rounded-lg text-[14px] font-semibold tracking-tight transition-all ${
                        locale === code ? 'bg-gray-900 text-white' : 'text-gray-600'
                      }`}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              </div>

              <div
                className="bg-white border border-gray-100 rounded-[14px] p-4"
                style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
              >
                <p className="text-[15px] font-semibold tracking-tight text-gray-900">{t('Μάνικες / θέσεις εξυπηρέτησης')}</p>
                <p className="text-[13px] text-gray-500 mt-1 leading-relaxed">
                  {t('Πόσα αυτοκίνητα μπορείς να εξυπηρετείς')} <span className="font-semibold text-gray-900">{t('ταυτόχρονα')}</span>;
                  {t('Αν έχεις 2 μάνικες, η ίδια ώρα μπορεί να κλειστεί 2 φορές.')}
                </p>

                <div className="flex items-center justify-center gap-5 mt-5">
                  <button
                    onClick={() => { setCapacity(c => Math.max(1, c - 1)); lightTap() }}
                    className="w-12 h-12 rounded-full bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-900 text-xl font-semibold disabled:opacity-30"
                    disabled={capacity <= 1}
                  >
                    −
                  </button>
                  <div className="w-20 text-center">
                    <p className="text-[34px] font-bold tracking-tight text-gray-900" style={{ fontVariantNumeric: 'tabular-nums' }}>
                      {capacity}
                    </p>
                    <p className="text-[11px] font-semibold tracking-[1.2px] uppercase text-gray-400 -mt-1">
                      {capacity === 1 ? t('μάνικα') : t('μάνικες')}
                    </p>
                  </div>
                  <button
                    onClick={() => { setCapacity(c => Math.min(10, c + 1)); lightTap() }}
                    className="w-12 h-12 rounded-full bg-gray-50 border border-gray-200 flex items-center justify-center text-gray-900 text-xl font-semibold disabled:opacity-30"
                    disabled={capacity >= 10}
                  >
                    +
                  </button>
                </div>

                <button
                  onClick={saveCapacity}
                  disabled={savingCapacity}
                  className="w-full h-12 mt-5 rounded-xl bg-gray-900 text-white text-[14px] font-semibold tracking-tight disabled:opacity-40"
                >
                  {savingCapacity ? t('Αποθήκευση...') : capacitySaved ? t('✓ Αποθηκεύτηκε') : t('Αποθήκευση')}
                </button>
              </div>

              <p className="text-[12px] text-gray-400 leading-relaxed px-1">
                {t('Η αλλαγή ισχύει αμέσως: αν δηλώσεις 2 μάνικες, οι πελάτες στην εφαρμογή θα βλέπουν διαθέσιμη μια ώρα μέχρι να έχει 2 κρατήσεις.')}
              </p>
            </div>
          )}

          {activeTab === 'staff' && (() => {
            const roleConfig = (role: string) => {
              if (role === 'Διευθυντής') return { bg: '#EAF2FD', fg: '#1A6FD4' }
              if (role === 'Ταμίας') return { bg: '#FEF3C7', fg: '#92400E' }
              return { bg: '#F7F7F7', fg: '#666666' } // Τεχνικός / default
            }

            return (
              <div className="space-y-5">
                {/* Existing staff section */}
                <div>
                  <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500 mb-3">
                    {t('Ομάδα')} ({staff.length})
                  </p>

                  {staff.length === 0 ? (
                    <div className="bg-white border border-gray-100 rounded-2xl py-8 flex flex-col items-center text-center"
                         style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                      <div className="w-14 h-14 rounded-2xl bg-gray-50 flex items-center justify-center text-gray-400 mb-3">
                        <svg width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round">
                          <circle cx="12" cy="8" r="4"/>
                          <path d="M4 21c0-4.4 3.6-8 8-8s8 3.6 8 8"/>
                        </svg>
                      </div>
                      <p className="text-[14px] font-semibold text-gray-900">{t('Δεν υπάρχει προσωπικό')}</p>
                      <p className="text-[12px] text-gray-500 mt-1">{t('Πρόσθεσε το πρώτο μέλος της ομάδας')}</p>
                    </div>
                  ) : (
                    <div className="space-y-2">
                      {staff.map(member => {
                        const role = roleConfig(member.role)
                        const initial = (member.full_name || '?')[0].toUpperCase()
                        return (
                          <div
                            key={member.id}
                            className="bg-white border border-gray-100 rounded-2xl px-3.5 py-3 flex items-center gap-3"
                            style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                          >
                            <div className="w-11 h-11 rounded-full bg-gray-900 text-white flex items-center justify-center text-[15px] font-semibold tracking-tight shrink-0">
                              {initial}
                            </div>
                            <div className="flex-1 min-w-0">
                              <div className="flex items-center gap-2">
                                <p className="text-[14px] font-semibold tracking-tight text-gray-900 truncate">
                                  {member.full_name}
                                </p>
                                <span
                                  className="px-2 py-0.5 rounded-md text-[10px] font-semibold tracking-tight shrink-0"
                                  style={{ background: role.bg, color: role.fg }}
                                >
                                  {t(member.role)}
                                </span>
                              </div>
                              <div className="flex items-center gap-1.5 mt-0.5">
                                <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="#999" strokeWidth="1.6" strokeLinecap="round">
                                  <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A16 16 0 0 1 4 5a1 1 0 0 1 1-1"/>
                                </svg>
                                <p className="text-[12px] text-gray-500" style={{ fontVariantNumeric: 'tabular-nums' }}>
                                  {member.phone}
                                </p>
                              </div>
                            </div>
                            <button
                              onClick={() => deleteStaff(member.id)}
                              className="w-9 h-9 rounded-full flex items-center justify-center text-gray-400 shrink-0"
                            >
                              <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round">
                                <path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13"/>
                              </svg>
                            </button>
                          </div>
                        )
                      })}
                    </div>
                  )}
                </div>

                {/* Divider */}
                <div className="h-px bg-gray-100" />

                {/* Add new member */}
                <div>
                  <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500 mb-3">
                    {t('Προσθήκη μέλους')}
                  </p>

                  <div className="bg-white border border-gray-100 rounded-2xl p-4 space-y-3"
                       style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}>
                    <div>
                      <p className="text-[11px] font-semibold tracking-[1.4px] uppercase text-gray-500 mb-1.5">
                        {t('Όνομα')}
                      </p>
                      <input
                        value={newStaffName}
                        onChange={e => setNewStaffName(e.target.value)}
                        placeholder={t('π.χ. Γιώργος Παπαδόπουλος')}
                        className="w-full bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 text-[14px] text-gray-900 placeholder-gray-300 focus:outline-none focus:border-gray-400"
                      />
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold tracking-[1.4px] uppercase text-gray-500 mb-1.5">
                        {t('Ρόλος')}
                      </p>
                      <div className="grid grid-cols-3 gap-2">
                        {['Τεχνικός', 'Ταμίας', 'Διευθυντής'].map(r => {
                          const active = newStaffRole === r
                          return (
                            <button
                              key={r}
                              onClick={() => setNewStaffRole(r)}
                              className={`py-2.5 rounded-xl border text-[13px] font-semibold tracking-tight transition-all ${
                                active
                                  ? 'bg-gray-900 border-gray-900 text-white'
                                  : 'bg-white border-gray-200 text-gray-600'
                              }`}
                            >
                              {t(r)}
                            </button>
                          )
                        })}
                      </div>
                    </div>

                    <div>
                      <p className="text-[11px] font-semibold tracking-[1.4px] uppercase text-gray-500 mb-1.5">
                        {t('Τηλέφωνο')}
                      </p>
                      <input
                        value={newStaffPhone}
                        onChange={e => setNewStaffPhone(e.target.value)}
                        placeholder="69x xxx xxxx"
                        type="tel"
                        className="w-full bg-white border border-gray-200 rounded-xl px-3.5 py-2.5 text-[14px] text-gray-900 placeholder-gray-300 focus:outline-none focus:border-gray-400"
                        style={{ fontVariantNumeric: 'tabular-nums' }}
                      />
                    </div>

                    <button
                      onClick={addStaff}
                      disabled={!newStaffName.trim() || !newStaffPhone.trim()}
                      className="w-full h-12 rounded-xl bg-gray-900 text-white text-[14px] font-semibold tracking-tight flex items-center justify-center gap-1.5 disabled:opacity-40"
                    >
                      <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14"/></svg>
                      {t('Προσθήκη μέλους')}
                    </button>
                  </div>
                </div>
              </div>
            )
          })()}

          {activeTab === 'feedback' && (() => {
            // Rating distribution
            const distribution = [5, 4, 3, 2, 1].map(stars => {
              const count = reviews.filter(r => Number(r.rating) === stars).length
              const percent = reviews.length > 0 ? (count / reviews.length) * 100 : 0
              return { stars, count, percent }
            })

            const Star = ({ filled, size = 14 }: { filled: boolean; size?: number }) => (
              <svg width={size} height={size} viewBox="0 0 24 24" fill={filled ? '#F59E0B' : 'none'} stroke={filled ? '#F59E0B' : '#E5E5E5'} strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
                <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2"/>
              </svg>
            )

            return (
              <div className="space-y-5">
                {/* Summary card */}
                <div
                  className="bg-white border border-gray-100 rounded-2xl p-5"
                  style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                >
                  <div className="flex items-start gap-5">
                    {/* Big number */}
                    <div className="text-center">
                      <p className="text-[42px] font-bold tracking-tight text-gray-900 leading-none" style={{ fontVariantNumeric: 'tabular-nums' }}>
                        {reviews.length > 0 ? avgRating.toFixed(1) : '—'}
                      </p>
                      <div className="flex items-center gap-0.5 mt-1.5 justify-center">
                        {[1, 2, 3, 4, 5].map(s => (
                          <Star key={s} filled={s <= Math.round(avgRating)} size={12} />
                        ))}
                      </div>
                      <p className="text-[10px] font-semibold tracking-[1.4px] uppercase text-gray-500 mt-1.5">
                        {reviews.length} {reviews.length === 1 ? t('κριτική') : t('κριτικές')}
                      </p>
                    </div>

                    {/* Distribution bars */}
                    <div className="flex-1 flex flex-col gap-1.5">
                      {distribution.map(d => (
                        <div key={d.stars} className="flex items-center gap-2">
                          <span className="text-[11px] font-semibold text-gray-500 w-3" style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {d.stars}
                          </span>
                          <Star filled size={10} />
                          <div className="flex-1 h-1.5 bg-gray-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-amber-400 rounded-full transition-all"
                              style={{ width: `${d.percent}%` }}
                            />
                          </div>
                          <span className="text-[11px] font-medium text-gray-500 w-5 text-right" style={{ fontVariantNumeric: 'tabular-nums' }}>
                            {d.count}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Reviews list */}
                {reviews.length > 0 ? (
                  <div>
                    <p className="text-[11px] font-semibold tracking-[1.6px] uppercase text-gray-500 mb-3">
                      {t('Πρόσφατες κριτικές')}
                    </p>
                    <div className="space-y-2">
                      {reviews.map(review => {
                        const rating = Number(review.rating || 0)
                        return (
                          <div
                            key={review.id}
                            className="bg-white border border-gray-100 rounded-2xl p-4"
                            style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                          >
                            <div className="flex items-center justify-between">
                              <div className="flex items-center gap-0.5">
                                {[1, 2, 3, 4, 5].map(s => (
                                  <Star key={s} filled={s <= rating} size={14} />
                                ))}
                              </div>
                              <p className="text-[11px] font-medium text-gray-400">
                                {new Date(review.created_at).toLocaleDateString(dl, {
                                  day: 'numeric',
                                  month: 'short',
                                  year: 'numeric',
                                  timeZone: 'Europe/Athens',
                                })}
                              </p>
                            </div>
                            <p className="text-[13px] font-semibold text-gray-900 mt-2">{review.name || t('Πελάτης Washio')}</p>
                            {review.comment && (
                              <p className="text-[14px] text-gray-900 mt-1 leading-relaxed">
                                {review.comment}
                              </p>
                            )}
                          </div>
                        )
                      })}
                    </div>
                  </div>
                ) : (
                  <div className="flex flex-col items-center text-center pt-8">
                    <div
                      className="w-16 h-16 rounded-2xl bg-white border border-gray-100 flex items-center justify-center text-gray-400 mb-4"
                      style={{ boxShadow: '0 1px 3px rgba(0,0,0,0.03)' }}
                    >
                      <Star filled={false} size={28} />
                    </div>
                    <p className="text-[15px] font-semibold tracking-tight text-gray-900">
                      {t('Δεν υπάρχουν αξιολογήσεις ακόμα')}
                    </p>
                    <p className="text-[13px] text-gray-500 mt-1.5 max-w-[280px]">
                      {t('Όταν οι πελάτες αξιολογήσουν τις κρατήσεις τους, θα εμφανιστούν εδώ.')}
                    </p>
                  </div>
                )}
              </div>
            )
          })()}

        </div>
      </div>
      </div>

      {/* ── Κινητό: κάτω μπάρα πλοήγησης με κεντρικό «Σκάναρε» ── */}
      <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 px-3 pointer-events-none"
        style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 14px)' }}>
        <div className="pointer-events-auto max-w-md mx-auto grid grid-cols-5 items-end px-1.5 pt-2 pb-2 rounded-[26px] bg-white/97 backdrop-blur"
          style={{ border: '1px solid #E6EEF3', boxShadow: '0 12px 32px rgba(16,24,42,0.16)' }}>
          {([['overview', t('Αρχική')], ['bookings', t('Κρατήσεις')], ['scan', t('Σκάναρε')], ['calendar', t('Ημερολόγιο')], ['more', t('Περισσότερα')]] as [string, string][]).map(([k, l]) => {
            if (k === 'scan') return (
              <button key={k} onClick={() => { lightTap(); setScanOpen(true) }} className="flex flex-col items-center -mt-9">
                <span className="w-[66px] h-[66px] rounded-full flex items-center justify-center text-white" style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)', boxShadow: '0 10px 22px rgba(25,168,199,0.45)', border: '4px solid #fff' }}>
                  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M7 12h10" /></svg>
                </span>
                <span className="text-[12.5px] font-bold mt-1" style={{ color: '#078EAD' }}>{l}</span>
              </button>
            )
            const more = k === 'more'
            const active = more ? (moreOpen || !['overview', 'bookings', 'calendar'].includes(activeTab)) : activeTab === k
            return (
              <button key={k} onClick={() => { lightTap(); if (more) { setMoreOpen(o => !o); return } setMoreOpen(false); setActiveTab(k as TabKey); if (k !== 'bookings') setFocusBookingId(null); if (k === 'bookings') setNewBookingsCount(0) }}
                className="relative flex flex-col items-center gap-1 py-1.5" style={{ color: active ? '#078EAD' : '#7A8594' }}>
                {more ? <svg width="25" height="25" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.9" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg> : <NavIcon k={k} size={25} />}
                <span className={`text-[12px] leading-tight ${active ? 'font-bold' : 'font-semibold'}`}>{l}</span>
                {k === 'bookings' && newBookingsCount > 0 && <span className="absolute top-0.5 right-[22%] min-w-[16px] h-4 px-1 rounded-full bg-red-500 text-white text-[9px] font-bold flex items-center justify-center">{newBookingsCount}</span>}
                {more && unreadUpdates > 0 && <span className="absolute top-1 right-[28%] w-2 h-2 rounded-full bg-red-500" />}
              </button>
            )
          })}
        </div>
      </nav>

      {moreOpen && (
        <div className="lg:hidden fixed inset-0 z-40" onClick={() => setMoreOpen(false)}>
          <div className="absolute inset-0 bg-black/30" />
          <div className="absolute inset-x-0 bottom-0 bg-white rounded-t-[24px] px-4 pt-3" onClick={e => e.stopPropagation()}
            style={{ paddingBottom: 'calc(env(safe-area-inset-bottom) + 118px)' }}>
            <div className="w-10 h-1 rounded-full bg-gray-200 mx-auto mb-3" />
            <div className="grid grid-cols-3 gap-2.5">
              {navTabs.filter(([k]) => !['overview', 'bookings', 'calendar'].includes(k)).map(([k, l]) => (
                <button key={k} onClick={() => { lightTap(); setActiveTab(k); setFocusBookingId(null); setMoreOpen(false) }}
                  className="relative rounded-2xl py-4 flex flex-col items-center gap-1.5 text-[12px] font-semibold"
                  style={{ background: activeTab === k ? '#EAF7FB' : '#F5FAFC', color: activeTab === k ? '#078EAD' : '#10182A', border: '1px solid #E6EEF3' }}>
                  <NavIcon k={k} />
                  {l.replace(/\s\(\d+\)$/, '')}
                  {k === 'updates' && unreadUpdates > 0 && <span className="absolute top-2 right-2 min-w-[18px] h-[18px] px-1 rounded-full bg-red-500 text-white text-[10px] font-bold flex items-center justify-center">{unreadUpdates}</span>}
                </button>
              ))}
            </div>
            {/* Υποστήριξη: κλήση απευθείας στην ομάδα (Γιώργος) */}
            <a href={`tel:${SUPPORT_PHONE}`} onClick={() => { lightTap(); setMoreOpen(false) }}
              className="mt-2.5 flex items-center gap-3 px-4 h-14 rounded-2xl text-[14px] font-semibold"
              style={{ background: '#10182A', color: '#fff' }}>
              <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M3 18v-6a9 9 0 0 1 18 0v6" /><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z" /></svg>
              <span className="flex-1">{t('Υποστήριξη')}</span>
              <span className="text-[12px] font-medium text-white/60">{t('Κλήση')} ›</span>
            </a>
          </div>
        </div>
      )}
    </main>
  )
}

// Διάρκεια σε λεπτά ή ώρες (π.χ. βιολογικός 24 ώρες αντί για 1440 λεπτά).
// Αποθηκεύεται ΠΑΝΤΑ σε λεπτά· η μονάδα είναι μόνο για εύκολη πληκτρολόγηση.
function DurationField({ minutes, onSave }: { minutes: number | null; onSave: (val: number | null) => void }) {
  const { locale } = useLocale()
  const [unit, setUnit] = useState<'min' | 'h'>(minutes != null && minutes >= 60 && minutes % 60 === 0 ? 'h' : 'min')
  const shown = minutes == null ? '' : unit === 'h' ? String(+(minutes / 60).toFixed(2)) : String(minutes)
  const [text, setText] = useState(shown)
  useEffect(() => { setText(shown) }, [shown])
  const commit = (raw: string, u: 'min' | 'h') => {
    const n = parseFloat(raw.replace(',', '.'))
    const val = raw.trim() === '' || !(n > 0) ? null : Math.round(u === 'h' ? n * 60 : n)
    if (val !== minutes) onSave(val)
  }
  return (
    <div className="flex items-center gap-1.5">
      <input
        type="text"
        inputMode="decimal"
        value={text}
        placeholder="—"
        onChange={e => setText(e.target.value)}
        onBlur={() => commit(text, unit)}
        className="w-12 bg-transparent text-right text-[15px] font-bold tracking-tight text-gray-900 focus:outline-none"
        style={{ fontVariantNumeric: 'tabular-nums' }}
      />
      <div className="flex rounded-lg bg-white border border-gray-200 p-0.5">
        {(['min', 'h'] as const).map(u => (
          <button
            key={u}
            type="button"
            onClick={() => {
              if (u === unit) return
              // Ίδια διάρκεια, άλλη μονάδα: 1440 λεπτά ⇄ 24 ώρες.
              if (minutes != null) setText(u === 'h' ? String(+(minutes / 60).toFixed(2)) : String(minutes))
              setUnit(u)
            }}
            className={`px-2 py-0.5 rounded-md text-[12px] font-semibold ${unit === u ? 'bg-gray-900 text-white' : 'text-gray-500'}`}
          >
            {u === 'min' ? (locale === 'en' ? 'min' : 'λεπτά') : (locale === 'en' ? 'hours' : 'ώρες')}
          </button>
        ))}
      </div>
    </div>
  )
}

// Εικονίδια πλοήγησης (sidebar desktop).
function NavIcon({ k, size = 19 }: { k: string; size?: number }) {
  const p = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.8, strokeLinecap: 'round' as const, strokeLinejoin: 'round' as const }
  switch (k) {
    case 'overview': return <svg {...p}><path d="M3 11 12 4l9 7" /><path d="M5 10v10h14V10" /></svg>
    case 'bookings': return <svg {...p}><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M16 3v4M8 3v4M3 10h18" /><path d="m9 15 2 2 4-4" /></svg>
    case 'calendar': return <svg {...p}><rect x="3" y="5" width="18" height="16" rx="2.5" /><path d="M16 3v4M8 3v4M3 10h18M8 14h.01M12 14h.01M16 14h.01M8 18h.01M12 18h.01" /></svg>
    case 'services': return <svg {...p}><path d="m12 3 9 5-9 5-9-5z" /><path d="m3 13 9 5 9-5" /></svg>
    case 'promotions': return <svg {...p}><path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" /><circle cx="7.5" cy="7.5" r="1.3" /></svg>
    case 'supplies': return <svg {...p}><path d="M6 2h12l-1 5H7z" /><path d="M7 7v13a2 2 0 0 0 2 2h6a2 2 0 0 0 2-2V7" /><path d="M10 12h4" /></svg>
    case 'hours': return <svg {...p}><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></svg>
    case 'settings': return <svg {...p}><circle cx="12" cy="12" r="3" /><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z" /></svg>
    case 'feedback': return <svg {...p}><path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" /></svg>
    case 'updates': return <svg {...p}><path d="M6 8a6 6 0 0 1 12 0c0 5 2 6 2 6H4s2-1 2-6" /><path d="M10 19a2 2 0 0 0 4 0" /></svg>
    default: return <svg {...p}><circle cx="12" cy="12" r="9" /></svg>
  }
}
