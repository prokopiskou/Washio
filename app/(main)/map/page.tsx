'use client'

import { Suspense, useEffect, useRef, useState, useCallback } from 'react'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { Search, X, ChevronRight, Clock, Calendar, ChevronDown, AlertTriangle, MapPin, Locate, SlidersHorizontal, Home as HomeIcon, Star, Heart } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { openDirections, directionsWebUrl } from '@/lib/open-directions'
import { track } from '@vercel/analytics'
import { track as trackEvent } from '@/lib/analytics'
import { athensToday, athensMinutesOfDay, weekdayMon1FromYmd } from '@/lib/time'
import { computeSlots, toMinutes, type OccupancyBooking, type HoursException } from '@/lib/availability'
import { getCurrentPosition, getFastPosition } from '@/lib/geo'
import { startMapOpenLog } from '@/lib/map-open-log'
import { funnel } from '@/lib/funnel'
import { useWasherLeave, daysAhead } from '@/lib/use-washer-leave'
import { useCouponCredit, couponDiscount, eur, couponExpiryLabel } from '@/lib/use-coupon-credit'
import { giftLabel, giftShort } from '@/lib/service-gift'
import { couponAllowedAt, NO_COUPON_NOTICE } from '@/lib/coupon-locations'
import { applyPromo, promoAppliesTo } from '@/lib/promotions'
import { selectionHaptic, errorHaptic } from '@/lib/haptics'
import { WashioLoader } from '@/components/WashioLoader'
import { isMotoService, compareServices } from '@/lib/services-catalog'
import { TunnelPacks } from '@/components/TunnelPacks'
import { BottomNav } from '@/components/BottomNav'
import { isNativeApp } from '@/lib/native-auth'
import { useT, useLocale, Locale } from '@/lib/i18n'
import { translateCatalogName } from '@/lib/catalog-i18n'
import { useBodyScrollLock } from '@/lib/useBodyScrollLock'
import { useCarChoice, vehicleTypeOf, soleServiceId, type CarChoice } from '@/lib/car-choice'
import { flattenRange, fromPrice as fromPriceLabel } from '@/lib/range-price'
import { isCanary, stripWatermark } from '@/lib/canary'
import { VehicleSelector, type VehicleSelectorHandle } from '@/components/VehiclePicker'
import { AppCouponHint } from '@/components/AppCouponHint'
import { useSwipeToClose, useSwipeToOpen } from '@/lib/useSwipeToClose'
import { type WxDay, bestWashDay, isWet, wxEmoji, dayMeta } from '@/lib/weather'

// Κέντρα περιοχών για τοπικές διαφημίσεις: /map?area=vyronas → ο χάρτης ανοίγει εκεί
// και η λίστα ταξινομείται από εκεί (μέχρι να έρθει η πραγματική θέση του χρήστη).
// Χωρίς θέση: η λίστα ταξινομείται από το κέντρο της Αθήνας (όχι πια κατά πλήθος κρατήσεων —
// έβγαζε Κω/Θεσσαλονίκη ανάμεσα στα αθηναϊκά).
const ATHENS_CENTER = { lat: 37.9755, lng: 23.7348 }
const FAR_KM = 40 // πιο μακριά από το σημείο ταξινόμησης → στο τέλος της λίστας
// Επιλογή περιοχής όταν δεν έχουμε θέση.
const REGION_CHIPS: { key: string; el: string; en: string; lat: number; lng: number; zoom: number }[] = [
  { key: 'notia', el: 'Νότια', en: 'South', lat: 37.9150, lng: 23.7330, zoom: 13 },
  { key: 'kentro', el: 'Κέντρο', en: 'Centre', lat: 37.9838, lng: 23.7275, zoom: 13 },
  { key: 'anatolika', el: 'Ανατολικά', en: 'East', lat: 37.9550, lng: 23.7600, zoom: 13 },
  { key: 'peiraias', el: 'Πειραιάς', en: 'Piraeus', lat: 37.9420, lng: 23.6465, zoom: 13 },
  { key: 'dytika', el: 'Δυτικά', en: 'West', lat: 38.0050, lng: 23.6800, zoom: 13 },
  { key: 'voreia', el: 'Βόρεια', en: 'North', lat: 38.0450, lng: 23.8050, zoom: 13 },
  { key: 'thessaloniki', el: 'Θεσσαλονίκη', en: 'Thessaloniki', lat: 40.6401, lng: 22.9444, zoom: 12 },
]

const AREA_CENTERS: Record<string, { lat: number; lng: number }> = {
  vyronas: { lat: 37.9616, lng: 23.7530 },
  zografou: { lat: 37.9750, lng: 23.7700 },
  ilioupoli: { lat: 37.9310, lng: 23.7590 },
  argyroupoli: { lat: 37.9050, lng: 23.7480 },
  alimos: { lat: 37.9110, lng: 23.7180 },
  'agios-dimitrios': { lat: 37.9340, lng: 23.7310 },
  'palaio-faliro': { lat: 37.9300, lng: 23.7020 },
  anatolika: { lat: 37.9550, lng: 23.7600 },
  notia: { lat: 37.9150, lng: 23.7330 },
  // Ζώνες καμπάνιας washio_ola_ta_plyntiria (20/12/2026)
  kallithea: { lat: 37.9530, lng: 23.7030 },
  peiraias: { lat: 37.9640, lng: 23.6420 },
  dytika: { lat: 38.0290, lng: 23.6990 },
  kentro: { lat: 38.0050, lng: 23.7400 },
  thessaloniki: { lat: 40.6100, lng: 22.9500 },
}

const T = {
  el: {
    searchPlaceholder: 'Αναζήτηση περιοχής', now: 'Τώρα', schedule: 'Προγραμματισμός',
    loadingMap: 'Φόρτωση χάρτη...', washroomOne: 'πλυντήριο', washroomMany: 'πλυντήρια',
    near: 'κοντά', list: 'Λίστα', noSpots: 'Δεν υπάρχουν διαθέσιμα σημεία',
    tryScheduleLater: 'Δοκίμασε να προγραμματίσεις για αργότερα',
    moto: 'Μοτο', noTimes: 'Δεν υπάρχουν διαθέσιμες ώρες.',
    book: 'Κράτηση', pickService: 'Επίλεξε υπηρεσία', otherDay: 'Άλλη μέρα',
    reassure: 'Πληρώνεις στο πλυντήριο · Ακυρώνεις δωρεάν',
    appointmentIn: 'Το ραντεβού είναι σε', minutes: 'λεπτά',
    lateWarning: 'Αν καθυστερήσεις, το πλύσιμο ενδέχεται να ακυρωθεί από το σημείο.',
    pickOtherTime: 'Επίλεξε άλλη ώρα', understandContinue: 'Κατανοώ, συνέχεια',
    whenTitle: 'Πότε θέλεις;', dateLabel: 'Ημερομηνία', timeLabel: 'Ώρα',
    bestDay: 'Ιδανική', bestHint: 'Καλύτερη μέρα για πλύσιμο', bestWhy: 'χωρίς βροχή', rainWarn: 'Πιθανή βροχή', rainTry: 'Δοκίμασε', pick: 'Επιλογή', moreDates: 'Άλλη',
    wkd: ['Κυρ', 'Δευ', 'Τρι', 'Τετ', 'Πεμ', 'Παρ', 'Σαβ'],
    pickTime: 'Επίλεξε ώρα', apply: 'Εφαρμογή', loading: 'Φόρτωση...',
    passed: 'πέρασε', newRating: 'Νέο',
    noLocTitle: 'Δεν βρήκαμε την τοποθεσία σου', noLocDenied: 'Ενεργοποίησε την τοποθεσία στις ρυθμίσεις ή διάλεξε περιοχή:', noLocPick: 'Διάλεξε περιοχή:',
    allWashers: 'Όλα τα πλυντήρια', seeList: 'Λίστα', fromPrice: 'από', closedToday: 'Κλειστό σήμερα', laterToday: 'Αργότερα',
    waitTitle: 'Δεν έχουμε ακόμα πλυντήριο εδώ',
    waitSub: 'Άσε το email σου και σε ειδοποιούμε μόλις έρθει το Washio στην περιοχή σου.',
    waitEmail: 'Το email σου',
    waitSubmit: 'Ειδοποίησέ με',
    waitSubmitting: 'Αποθήκευση...',
    waitThanks: 'Τέλεια! Θα σε ειδοποιήσουμε μόλις ανοίξουμε εδώ.',
    waitClose: 'Όχι τώρα',
    availSub: 'Άσε το email σου και σε ειδοποιούμε μόλις ανοίξει ώρα κοντά σου.',
    availThanks: 'Τέλεια! Θα σε ειδοποιήσουμε μόλις ανοίξει ώρα.',
    availNow: 'διαθέσιμα τώρα', availNowOne: 'διαθέσιμο τώρα', availAt: 'διαθέσιμα στις',
    closedCount: 'κλειστά', allClosedNow: 'Κλειστά τώρα · κλείσε για αργότερα',
    closedNow: 'Κλειστό τώρα', notAvailAt: 'Μη διαθέσιμο στις', closedChip: 'Κλειστό',
    firstFree: 'Πρώτο διαθέσιμο', today: 'Σήμερα', tomorrow: 'Αύριο',
    couponGuest: 'Τιμές με −3€ για την 1η σου κράτηση', couponUser: 'Τιμές με το κουπόνι σου',
    timesFor: 'Ώρες για', noFree14: 'Δεν υπάρχουν ελεύθερες ώρες τις επόμενες 2 εβδομάδες.',
    finding: 'Βρίσκουμε το πρώτο διαθέσιμο…',
  },
  en: {
    searchPlaceholder: 'Search area', now: 'Now', schedule: 'Schedule',
    loadingMap: 'Loading map...', washroomOne: 'car wash', washroomMany: 'car washes',
    near: 'nearby', list: 'List', noSpots: 'No available spots',
    tryScheduleLater: 'Try scheduling for later',
    moto: 'Moto', noTimes: 'No available times.',
    book: 'Book', pickService: 'Select a service', otherDay: 'Other day',
    reassure: 'Pay at the car wash · Free cancellation',
    appointmentIn: 'Your appointment is in', minutes: 'minutes',
    lateWarning: 'If you are late, the wash may be cancelled by the location.',
    pickOtherTime: 'Pick another time', understandContinue: 'I understand, continue',
    whenTitle: 'When do you want it?', dateLabel: 'Date', timeLabel: 'Time',
    bestDay: 'Best', bestHint: 'Best day to wash', bestWhy: 'no rain expected', rainWarn: 'Rain likely', rainTry: 'Try', pick: 'Pick', moreDates: 'More',
    wkd: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'],
    pickTime: 'Select a time', apply: 'Apply', loading: 'Loading...',
    passed: 'passed', newRating: 'New',
    noLocTitle: "We couldn't find your location", noLocDenied: 'Turn on location in settings or pick an area:', noLocPick: 'Pick an area:',
    allWashers: 'All car washes', seeList: 'List', fromPrice: 'from', closedToday: 'Closed today', laterToday: 'Later',
    waitTitle: 'No car wash here yet',
    waitSub: "Leave your email and we'll notify you the moment Washio arrives in your area.",
    waitEmail: 'Your email',
    waitSubmit: 'Notify me',
    waitSubmitting: 'Saving...',
    waitThanks: "Great! We'll let you know as soon as we open here.",
    waitClose: 'Not now',
    availSub: "Leave your email and we'll notify you the moment a slot opens near you.",
    availThanks: "Great! We'll let you know as soon as a slot opens.",
    availNow: 'available now', availNowOne: 'available now', availAt: 'available at',
    closedCount: 'closed', allClosedNow: 'Closed right now · book for later',
    closedNow: 'Closed now', notAvailAt: 'Not available at', closedChip: 'Closed',
    firstFree: 'First available', today: 'Today', tomorrow: 'Tomorrow',
    couponGuest: 'Prices include −€3 on your first booking', couponUser: 'Prices include your coupon',
    timesFor: 'Times for', noFree14: 'No free times in the next 2 weeks.',
    finding: 'Finding the first free time…',
  },
}

const LOCALE_MAP: Record<Locale, string> = { el: 'el-GR', en: 'en-US' }

declare global {
  interface Window { google: any; initMap: () => void }
}

type Location = {
  id: string
  name: string
  address: string
  city: string
  slug: string
  lat: number
  lng: number
  distance?: number
  sortKm?: number // απόσταση από το σημείο ταξινόμησης (θέση χρήστη ή περιοχή/Αθήνα) — ΜΟΝΟ για σειρά
  bookingCount?: number
  hasAvailability?: boolean
  nextSlot?: string | null
  laterSlot?: string | null // «Τώρα» μη διαθέσιμο, αλλά έχει ώρα αργότερα σήμερα
  photos?: string[] | null
}

type NextCache = {
  hours: { day_of_week: number; open_time: string; close_time: string; is_closed: boolean }[]
  excs: ({ exception_date: string } & Record<string, unknown>)[]
  bks: { slot_date: string; slot_start_time: string; duration_minutes: number }[]
  capacity: number
}

// YYYY-MM-DD + n μέρες (ημερολογιακά, χωρίς ζώνη ώρας).
function addDaysYmd(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + n))
  return dt.toISOString().slice(0, 10)
}

/** «30′» · «1ω» · «1ω 30′» — διάρκεια υπηρεσίας για την κάρτα του χάρτη. */
function durLabel(s: { duration_minutes?: number; display_duration_minutes?: number | null }): string {
  const m = Number(s.display_duration_minutes || s.duration_minutes || 0)
  if (!m) return ''
  if (m < 60) return `~${m}′`
  const h = Math.floor(m / 60), r = m % 60
  return `~${h}ω${r ? ` ${r}′` : ''}`
}

type Service = {
  id: string
  name: string
  price: number
  price_moto?: number
  price_suv?: number
  duration_minutes?: number
  display_duration_minutes?: number | null
  is_range?: boolean
  price_min?: number | null
  price_max?: number | null
  price_min_suv?: number | null
  price_max_suv?: number | null
}

type Slot = {
  time: string
  available: boolean
}

type Timing = 'now' | 'later'

const TIGHT_SLOT_THRESHOLD = 20
const LABEL_ZOOM = 12.5 // από αυτό το zoom και πάνω εμφανίζονται τα ονόματα στις πινέζες
const NO_COVERAGE_KM = 10 // αν το πιο κοντινό πλυντήριο είναι πιο μακριά → «κενό κάλυψης» → capture

function generateSlots(openTime: string, closeTime: string): string[] {
  const slots: string[] = []
  const [openH, openM] = openTime.split(':').map(Number)
  const [closeH, closeM] = closeTime.split(':').map(Number)
  let current = openH * 60 + openM
  const endMinutes = closeH * 60 + closeM
  while (current < endMinutes) {
    const h = Math.floor(current / 60).toString().padStart(2, '0')
    const m = (current % 60).toString().padStart(2, '0')
    slots.push(`${h}:${m}`)
    current += 30
  }
  return slots
}

function getDistance(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371
  const dLat = (lat2 - lat1) * Math.PI / 180
  const dLng = (lng2 - lng1) * Math.PI / 180
  const a = Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2)
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a))
}

const DIST_UNITS: Record<Locale, { m: string; km: string; away: string }> = {
  el: { m: 'μ', km: 'χλμ', away: 'μακριά' },
  en: { m: 'm', km: 'km', away: 'away' },
}

function formatDistance(km: number, locale: Locale): string {
  const u = DIST_UNITS[locale]
  if (km < 1) return `${Math.round(km * 1000)} ${u.m} ${u.away}`
  const val = locale === 'el' ? km.toFixed(1).replace('.', ',') : km.toFixed(1)
  return `${val} ${u.km} ${u.away}`
}

function getTodayValue() {
  return athensToday()
}

function getTimeSlots() {
  const slots: string[] = []
  for (let h = 8; h < 22; h++) {
    slots.push(`${String(h).padStart(2, '0')}:00`)
    slots.push(`${String(h).padStart(2, '0')}:30`)
  }
  return slots
}

function getMinutesUntilSlot(slotTime: string): number {
  const [h, m] = slotTime.split(':').map(Number)
  const slotMinutes = h * 60 + m
  const nowMinutes = athensMinutesOfDay()
  return slotMinutes - nowMinutes
}

// Clean premium style — λίγο πιο ζωντανό χρώμα (μπλε νερό, πράσινα πάρκα, χρυσά highways)
const COOL_MAP_STYLES = [
  { elementType: 'geometry', stylers: [{ color: '#EBF0F2' }] },
  { elementType: 'labels.text.fill', stylers: [{ color: '#7E848C' }] },
  { elementType: 'labels.text.stroke', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'administrative.land_parcel', stylers: [{ visibility: 'off' }] },
  { featureType: 'administrative.neighborhood', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi', stylers: [{ visibility: 'off' }] },
  { featureType: 'poi.park', elementType: 'geometry', stylers: [{ visibility: 'on' }, { color: '#C4E4BE' }] },
  { featureType: 'poi.park', elementType: 'labels', stylers: [{ visibility: 'off' }] },
  { featureType: 'transit', stylers: [{ visibility: 'off' }] },
  { featureType: 'road', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road', elementType: 'labels.icon', stylers: [{ visibility: 'off' }] },
  { featureType: 'road.highway', elementType: 'geometry', stylers: [{ color: '#FCE9BE' }] },
  { featureType: 'road.highway', elementType: 'geometry.stroke', stylers: [{ color: '#F3D99A' }] },
  { featureType: 'road.arterial', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'road.local', elementType: 'geometry', stylers: [{ color: '#FFFFFF' }] },
  { featureType: 'water', elementType: 'geometry', stylers: [{ color: '#A7CBEA' }] },
  { featureType: 'landscape.natural', stylers: [{ color: '#D8E8CF' }] },
]

function MapPageContent() {
  const router = useRouter()
  const t = useT(T)
  const { locale } = useLocale()
  const params = useSearchParams()
  const mapRef = useRef<HTMLDivElement>(null)
  const searchContainerRef = useRef<HTMLDivElement>(null)
  const mapInstanceRef = useRef<any>(null)
  const markersRef = useRef<any[]>([])
  const userMarkerRef = useRef<any>(null)
  const userCircleRef = useRef<any>(null)
  const didFitRef = useRef(false)
  const autocompleteServiceRef = useRef<any>(null)
  const placesServiceRef = useRef<any>(null)

  const [mapLoaded, setMapLoaded] = useState(false)
  const [mapZoom, setMapZoom] = useState(13)
  const [userLat, setUserLat] = useState<number | null>(null)
  // Χωρίς θέση (άρνηση / browser του Instagram χωρίς prompt / αποτυχία) → banner επιλογής περιοχής.
  const [noLoc, setNoLoc] = useState<null | 'auto' | 'denied'>(null)
  const sortCenterRef = useRef<{ lat: number; lng: number } | null>(null)
  const [userLng, setUserLng] = useState<number | null>(null)
  const [allLocations, setAllLocations] = useState<Location[]>([])
  const [filteredLocations, setFilteredLocations] = useState<Location[]>([])
  const [selectedLocation, setSelectedLocation] = useState<Location | null>(null)
  // Swipe κάτω στο sheet του πλυντηρίου → κλείνει, φαίνεται όλος ο χάρτης.
  const sheetSwipe = useSwipeToClose<HTMLDivElement>(useCallback(() => setSelectedLocation(null), []))
  // Έκλεισε πλυντήριο (χωρίς κράτηση — η κράτηση φεύγει από τον χάρτη) → σήμα για την ερώτηση ειδοποιήσεων επισκέπτη.
  const prevSelRef = useRef<Location | null>(null)
  useEffect(() => {
    const prev = prevSelRef.current
    prevSelRef.current = selectedLocation
    if (prev && !selectedLocation) window.dispatchEvent(new CustomEvent('washio:washer-closed', { detail: { name: prev.name } }))
  }, [selectedLocation])
  // Swipe πάνω στη λίστα (μαζεμένη) → όλα τα πλυντήρια σε κάθετη λίστα · swipe κάτω → μαζεύει.
  const [listExpanded, setListExpanded] = useState(false)
  const listExpandedRef = useRef(false)
  listExpandedRef.current = listExpanded
  const openList = useCallback(() => {
    if (!listExpandedRef.current) funnel('list_open', { once: false })
    setListExpanded(true)
  }, [])
  const peekSwipe = useSwipeToOpen(openList)
  const listSwipe = useSwipeToClose<HTMLDivElement>(useCallback(() => setListExpanded(false), []))
  const [locationServices, setLocationServices] = useState<Service[]>([])
  // Προφορτωμένα δεδομένα ανά πλυντήριο (από το ίδιο query με τον χάρτη) →
  // στο tap σε σημείο υπηρεσίες/βαθμολογία/ώρες εμφανίζονται ΑΜΕΣΑ, χωρίς νέο round-trip.
  const servicesByLocRef = useRef<Record<string, Service[]>>({})
  const ratingByLocRef = useRef<Record<string, { avg: number; count: number }>>({})
  const availCacheRef = useRef<{ date: string; hours: Record<string, any>; exceptions: Record<string, any>; bookings: Record<string, OccupancyBooking[]>; capacity: Record<string, number> } | null>(null)
  const [selectedRating, setSelectedRating] = useState<{ avg: number; count: number } | null>(null)
  const [pickedService, setSelectedService] = useState<string | null>(null)
  const [slots, setSlots] = useState<Slot[]>([])
  // Η μέρα στην οποία αναφέρονται οι ώρες του sheet. Για μη διαθέσιμο πλυντήριο
  // = η πρώτη μέρα με ελεύθερη ώρα (π.χ. αύριο), ώστε ο χρήστης να κλείσει αμέσως.
  const [sheetDate, setSheetDate] = useState<string | null>(null)
  // Ενεργές προωθήσεις όλων των πλυντηρίων (χρυσή πινέζα, χρυσό πλαίσιο στη λίστα, κάρτα προσφοράς).
  const [promos, setPromos] = useState<{ id: string; location_id: string; service_id: string; discount_type: 'percent' | 'amount' | 'fixed'; discount_value: number; starts_on: string; ends_on: string; by_booking_date?: boolean }[]>([])
  useEffect(() => {
    let alive = true
    fetch('/api/promotions?all=1').then(r => r.json()).then(j => { if (alive) setPromos(j.promotions || []) }).catch(() => {})
    return () => { alive = false }
  }, [])
  const [findingNext, setFindingNext] = useState(false)
  // «Τώρα» αλλά η ΣΥΓΚΕΚΡΙΜΕΝΗ υπηρεσία (π.χ. βιολογικός 90') δεν χωράει σήμερα → πήγαινε στην πρώτη ελεύθερη μέρα.
  const [forceNextKey, setForceNextKey] = useState('')
  const nextCacheRef = useRef<Record<string, NextCache>>({})
  const [selectedSlot, setSelectedSlot] = useState<string | null>(null)
  // Η πρώτη ελεύθερη ώρα μπαίνει αυτόματα· true μόνο αν ο χρήστης πάτησε ο ίδιος ώρα (μέτρηση).
  const userPickedSlotRef = useRef(false)
  const [search, setSearch] = useState('')
  const [suggestions, setSuggestions] = useState<any[]>([])
  const [showSuggestions, setShowSuggestions] = useState(false)
  const [showTightSlotModal, setShowTightSlotModal] = useState(false)
  const [pendingBookingUrl, setPendingBookingUrl] = useState<string | null>(null)
  const [minutesUntilSlot, setMinutesUntilSlot] = useState(0)

  // «Ειδοποίησέ με» capture — εμφανίζεται ΜΟΝΟ όταν δεν υπάρχει πλυντήριο κοντά
  // (στην τοποθεσία του χρήστη ή σε searched περιοχή), όχι σε τυχαίο pan.
  const [showWaitlist, setShowWaitlist] = useState(false)
  const [waitArea, setWaitArea] = useState('')
  const [waitCoords, setWaitCoords] = useState<{ lat: number; lng: number } | null>(null)
  const [waitEmail, setWaitEmail] = useState('')
  const [waitSubmitting, setWaitSubmitting] = useState(false)
  const [waitDone, setWaitDone] = useState(false)
  const [userEmail, setUserEmail] = useState('')
  const [userId, setUserId] = useState<string | null>(null)
  // Αγαπημένα πλυντήρια του χρήστη → καρδιά στο σημείο της πινέζας + κουμπί ♥ στην κάρτα.
  const [favIds, setFavIds] = useState<Set<string>>(new Set())
  // Πλυντήρια-τούνελ με πακέτα (lib/packs) → κουμπί «Πακέτα» στην κάρτα.
  const [packLocIds, setPackLocIds] = useState<Set<string>>(new Set())
  const [packSvcIds, setPackSvcIds] = useState<Set<string>>(new Set())
  // Πλυντήρια ΜΕ ραντεβού που έχουν πακέτα → «Πακέτα από Χ€/πλύσιμο» (μία γραμμή στην κάρτα).
  const [packFrom, setPackFrom] = useState<Record<string, number>>({})
  const [packFromName, setPackFromName] = useState<Record<string, string>>({})
  // Τούνελ: «Πλύσιμο τώρα» (πακέτα, χωρίς ραντεβού) ή «Με ραντεβού» (βιολογικός κ.ά.).
  const [tunnelTab, setTunnelTab] = useState<'now' | 'appt'>('now')
  useEffect(() => {
    fetch('/api/packs?tunnels=1').then(r => r.json()).then(d => { setPackLocIds(new Set(d.ids || [])); setPackSvcIds(new Set(d.svc || [])); setPackFrom(d.from || {}); setPackFromName(d.fromName || {}) }).catch(() => {})
  }, [])
  // Επισκέπτης χωρίς λογαριασμό (π.χ. από διαφήμιση lp=map) → banner προσφοράς.
  const [isGuest, setIsGuest] = useState(false)
  const locWaitCheckedRef = useRef(false)

  // #3 — capture όταν υπάρχει πλυντήριο αλλά γεμάτο (καμία διαθέσιμη ώρα).
  const [availEmail, setAvailEmail] = useState('')
  const [availSubmitting, setAvailSubmitting] = useState(false)
  const [availDone, setAvailDone] = useState(false)

  const [timing, setTiming] = useState<Timing>('now')
  const [showSchedule, setShowSchedule] = useState(false)

  // iOS fix: κλείδωμα body όσο είναι ανοιχτό sheet (πεδία ορατά αλλά «νεκρά» με keyboard).
  useBodyScrollLock(showWaitlist || showTightSlotModal || showSchedule)
  const [selectedDate, setSelectedDate] = useState(getTodayValue())
  const [selectedTime, setSelectedTime] = useState('')
  const [showTimePicker, setShowTimePicker] = useState(false)
  // Όχημα: «Ποιο αμάξι έχεις;» (μάρκα/μοντέλο → ΙΧ/SUV). Χωρίς επιλογή → καμία τιμή στο sheet.
  const [carChoice, setCarChoice] = useCarChoice()
  const vehicleType = vehicleTypeOf(carChoice)
  const carPickerRef = useRef<VehicleSelectorHandle>(null)
  // Χωρίς όχημα: στο πάτημα πλυντηρίου ανοίγει ΠΡΩΤΑ μόνο του το «Πρόσθεσε το όχημά σου» (Βήμα 1).
  const gateRef = useRef<VehicleSelectorHandle>(null)
  const [gateFor, setGateFor] = useState('')
  const carChoiceRef = useRef(carChoice)
  useEffect(() => { carChoiceRef.current = carChoice }, [carChoice])
  const pendingSvcRef = useRef<string | null>(null)
  const onCarPicked = (c: CarChoice) => {
    setCarChoice(c)
    if (pendingSvcRef.current) { userPickedSlotRef.current = false; setSelectedService(pendingSvcRef.current); pendingSvcRef.current = null }
  }
  const timePickerRef = useRef<HTMLDivElement>(null)

  const activeDate = timing === 'now' ? getTodayValue() : selectedDate

  // Καιρός στο «Πότε θέλεις;» — φορτώνει όταν ανοίξει το sheet (θέση χρήστη ή Αθήνα).
  const [wx, setWx] = useState<WxDay[]>([])
  const wxLoadedRef = useRef(false)
  useEffect(() => {
    if ((!showSchedule && !selectedLocation) || wxLoadedRef.current) return
    wxLoadedRef.current = true
    const q = userLat && userLng ? `?lat=${userLat}&lng=${userLng}` : ''
    fetch(`/api/weather${q}`).then(r => r.json()).then(j => setWx(Array.isArray(j?.days) ? j.days : [])).catch(() => { wxLoadedRef.current = false })
  }, [showSchedule, selectedLocation, userLat, userLng])
  const stripDays = (() => {
    const out: string[] = []
    const [y, m, d] = getTodayValue().split('-').map(Number)
    for (let i = 0; i < 14; i++) {
      const dt = new Date(Date.UTC(y, m - 1, d + i))
      out.push(dt.toISOString().slice(0, 10))
    }
    return out
  })()
  const wxBy = new Map(wx.map(d => [d.date, d]))
  // Διαθεσιμότητα ανά μέρα (7 μέρες) για το επιλεγμένο πλυντήριο/υπηρεσία: 'closed' (κλειστό, π.χ. Κυριακή)
  // · 'full' (γεμάτο) · 'free'. Οι μη διαθέσιμες μέρες φαίνονται γκρι — να μη νομίζει ο πελάτης ότι είναι ανοιχτό.
  const [svcAtEnd, setSvcAtEnd] = useState(false) // swipe υπηρεσιών έφτασε στο τέλος → κρύβεται το βελάκι
  const [dayAvail, setDayAvail] = useState<{ key: string; map: Record<string, 'closed' | 'full' | 'free'> } | null>(null)
  const dowOf = (ymd: string) => { const [y, m, d] = ymd.split('-').map(Number); return new Date(Date.UTC(y, m - 1, d)).getUTCDay() }
  // Κυριακή (τα περισσότερα κλειστά) και σήμερα μετά τις 17:00 δεν προτείνονται.
  // + μέρες που το επιλεγμένο πλυντήριο είναι γεμάτο/κλειστό (π.χ. Kristos 28/12) — «Ιδανική» μόνο αν κλείνεται.
  const availNow = dayAvail && selectedLocation && dayAvail.key.startsWith(`${selectedLocation.id}|`) ? dayAvail.map : null
  const bestYmd = bestWashDay(wx, ymd => dowOf(ymd) === 0 || (ymd === getTodayValue() && athensMinutesOfDay() >= 17 * 60)
    || (!!availNow?.[ymd] && availNow[ymd] !== 'free'))
  const selWx = wxBy.get(selectedDate)
  // Sheet πλυντηρίου: αλλαγή μέρας από τη λωρίδα (σήμερα → «Τώρα»).
  // Λωρίδα ημερών (14 μέρες, swipe)
  const dayStripRef = useRef<HTMLDivElement | null>(null)
  const pickSheetDay = (ymd: string) => {
    selectionHaptic()
    userPickedSlotRef.current = false
    setSelectedSlot(null)
    setSelectedTime('')
    if (ymd === getTodayValue()) { setTiming('now'); setSelectedDate(ymd) }
    else { setSelectedDate(ymd); setTiming('later') }
  }

  // Τιμή ανά τύπο οχήματος: ΙΧ = βασική, SUV = price_suv, Μοτο = price_moto.
  // Υπηρεσία εύρους (βιολογικός): min–max ανά ΙΧ/SUV, όχι μοτο.
  const rangeFor = (s: Service): [number, number] => [
    Number(vehicleType === 'SUV' ? s.price_min_suv : s.price_min) || 0,
    Number(vehicleType === 'SUV' ? s.price_max_suv : s.price_max) || 0,
  ]
  // Τιμή καταλόγου (χωρίς προώθηση).
  const listPriceFor = (s: Service) => {
    if (s.is_range) { const [a, b] = rangeFor(s); return (a + b) / 2 }
    return vehicleType === 'Μοτοσικλέτα' && s.price_moto ? s.price_moto
      : vehicleType === 'SUV' && s.price_suv ? s.price_suv
      : s.price
  }
  // Προωθήσεις πλυντηρίων (dashboard → Προωθήσεις). Η κράτηση εφαρμόζει την τιμή server-side.
  const promoDate = sheetDate || activeDate
  // Υπηρεσία εύρους (βιολογικός): μόνο προσφορά σταθερής τιμής («μόνο 120€») — το εύρος σβήνει.
  const promoForSvc = (s: Service) => promos.find(p => p.service_id === s.id && promoAppliesTo(p, promoDate, getTodayValue()) && (!s.is_range || p.discount_type === 'fixed'))
  // Πελάτης: «από €120» (μόνο το κάτω όριο).
  const rangeText = (s: Service) => fromPriceLabel(rangeFor(s)[0], locale === 'en' ? 'en' : 'el')
  // Σε προσφορά: διαγραμμένο όλο το εύρος (άγκυρα), π.χ. ~~€120–280~~ €120 μόνο.
  const promoTag = (p: { discount_type: string; discount_value: number }) => p.discount_type === 'fixed'
    ? (locale === 'en' ? `only €${eur(Number(p.discount_value))}` : `μόνο €${eur(Number(p.discount_value))}`)
    : `−${p.discount_type === 'percent' ? `${Number(p.discount_value)}%` : `€${eur(Number(p.discount_value))}`}`
  const priceFor = (s: Service) => {
    const lp = listPriceFor(s)
    const pr = promoForSvc(s)
    return pr ? applyPromo(Number(lp) || 0, pr) : lp
  }
  const priceLabel = (s: Service) => {
    if (s.is_range && promoForSvc(s)) return `€${eur(Number(priceFor(s)) || 0)}`
    if (s.is_range) return rangeText(s)
    return `€${priceFor(s)}`
  }
  // Κουπόνι ήδη μέσα στην τιμή (~~15€~~ 12€) — ίδιοι κανόνες με το checkout.
  const coupon = useCouponCredit()
  // Συνολική έκπτωση που βλέπει ο πελάτης = προώθηση + κουπόνι (το κουπόνι στην τιμή μετά την προώθηση).
  const discFor = (s: Service) => s.is_range ? 0 : ((Number(listPriceFor(s)) || 0) - (Number(priceFor(s)) || 0)) + couponDiscount(coupon, Number(priceFor(s)) || 0, s.is_range, selectedLocation?.id)

  const visibleServices = locationServices.filter(s => {
    // Τούνελ: όσες υπηρεσίες έχουν πακέτο/μεμονωμένο ΔΕΝ κλείνονται με ώρα (μόνο στο «Πλύσιμο τώρα»).
    if (packSvcIds.has(s.id)) return false
    // Χωρίς τιμή για τον επιλεγμένο τύπο οχήματος → δεν εμφανίζεται.
    if (s.is_range) {
      if (vehicleType === 'Μοτοσικλέτα') return false
      const [a, b] = rangeFor(s)
      return a > 0 && b > 0
    }
    if (!(Number(priceFor(s)) > 0)) return false
    if (vehicleType === 'ΙΧ' || vehicleType === 'SUV') return !isMotoService(s.name)
    if (vehicleType === 'Μοτοσικλέτα') return isMotoService(s.name)
    return true
  })

  // Προσφορά που ισχύει ΣΗΜΕΡΑ σε ένα πλυντήριο (για χρυσή πινέζα / λίστα).
  const locPromoNow = (locId: string) => { const d = getTodayValue(); return promos.find(p => p.location_id === locId && p.starts_on <= d && d <= p.ends_on) } // σήμερα ισχύει (για κρατήσεις ή ραντεβού σήμερα)

  // Λίστα: «από X €» = φθηνότερη υπηρεσία για τον τύπο οχήματος, με το κουπόνι ήδη μέσα.
  const fromPrice = (locId: string): number | null => {
    let best: number | null = null
    for (const s of servicesByLocRef.current[locId] || []) {
      if (s.is_range) continue
      const p = Number(listPriceFor(s)) || 0
      if (!(p > 0)) continue
      const moto = isMotoService(s.name)
      if (vehicleType === 'Μοτοσικλέτα' ? !moto : moto) continue
      const v = p - discFor(s)
      if (best === null || v < best) best = v
    }
    return best
  }

  // Μία μόνο υπηρεσία για το όχημα (π.χ. μηχανή) → επιλεγμένη αυτόματα, κατευθείαν μέρα/ώρα.
  const selectedService = pickedService ?? (carChoice ? soleServiceId(locationServices, vehicleType, isMotoService) : null)
  const service = visibleServices.find(s => s.id === selectedService)
  const selectedServicePrice = service ? priceFor(service) : undefined
  const canBook = selectedService && selectedSlot
  // «Έφυγε χωρίς κράτηση» από το παράθυρο πλυντηρίου (κλείσιμο / άλλο πλυντήριο / έξοδος) αφού διάλεξε ώρα.
  const markBooked = useWasherLeave(selectedLocation?.id || null, () => {
    const day = sheetDate || activeDate
    return selectedLocation && selectedSlot && service ? {
      locationId: selectedLocation.id, src: 'map', svc: service.name, price: Number(selectedServicePrice) || 0, range: !!service.is_range,
      day, ahead: daysAhead(day, getTodayValue()), slot: selectedSlot, auto: !userPickedSlotRef.current, vehicle: vehicleType,
    } : null
  })
  // Λειτουργία δώρου (/map?gift=1): διαλέγεις πλυντήριο + υπηρεσία → «Κάνε δώρο» (χωρίς ώρα).
  const giftMode = params.get('gift') === '1'

  // Get price for marker (lowest available service price for ΙΧ)
  const getMarkerPrice = (loc: Location): number | null => {
    // We don't have services loaded here, so return null and use distance/availability
    return null
  }

  const loadLocations = useCallback(async (lat?: number, lng?: number) => {
    const supabase = createClient()
    const checkDate = timing === 'later' ? selectedDate : getTodayValue()
    const checkTime = timing === 'later' ? selectedTime : null
    // Η μέρα της εβδομάδας από την ΕΠΙΛΕΓΜΕΝΗ ημερομηνία — όχι από σήμερα
    // (πριν: «Αργότερα» για Κυριακή έδειχνε ωράριο της σημερινής μέρας).
    const dayOfWeek = weekdayMon1FromYmd(checkDate)

    // ΕΝΑ αίτημα στο /api/map-data (cached στο CDN, δίπλα στη βάση) αντί για 4 προς Supabase
    // από το κινητό — οι πινέζες έρχονται σε κλάσματα του δευτερολέπτου. Fallback: απευθείας Supabase.
    let locsData: any[] | null = null, hoursData: any[] | null = null, bookingsData: any[] | null = null, exceptionsData: any[] | null = null
    try {
      const r = await fetch(`/api/map-data?date=${checkDate}&dow=${dayOfWeek}`)
      if (!r.ok) throw new Error('map-data ' + r.status)
      const j = await r.json()
      // Παγίδες αντιγραφής (lib/canary): κρύψε το «ψεύτικο» πλυντήριο και αφαίρεσε το αόρατο υδατογράφημα.
      locsData = (j.locations || []).filter((l: { id: string }) => !isCanary(l.id)).map((l: { name: string }) => ({ ...l, name: stripWatermark(l.name || '') })); hoursData = j.hours; bookingsData = j.busy; exceptionsData = j.exceptions
    } catch {
      const [a, b, c, d] = await Promise.all([
        supabase.from('locations').select('id, name, address, city, slug, lat, lng, capacity, photos, services(id, name, price, price_moto, price_suv, duration_minutes, display_duration_minutes, is_range, price_min, price_max, price_min_suv, price_max_suv, is_active, sort_order), reviews(rating)').eq('is_active', true),
        supabase.from('location_hours').select('location_id, open_time, close_time, open_time2, close_time2, is_closed').eq('day_of_week', dayOfWeek),
        // busy_slots (RPC, security definer): ΟΛΕΣ οι πιασμένες ώρες χωρίς προσωπικά στοιχεία.
        supabase.rpc('busy_slots', { p_from: checkDate, p_to: checkDate }),
        supabase.from('location_hours_exceptions').select('location_id, is_closed, closed_from, closed_to, periods').eq('exception_date', checkDate),
      ])
      locsData = (a.data || []).map((l: { services?: Service[] }) => ({ ...l, services: (l.services || []).map(flattenRange) })); hoursData = b.data; bookingsData = c.data as any[] | null; exceptionsData = d.data
    }

    const hoursMap: Record<string, any> = {}
    ;(hoursData || []).forEach((h: any) => { hoursMap[h.location_id] = h })

    const exceptionsMap: Record<string, any> = {}
    ;(exceptionsData || []).forEach((e: any) => { exceptionsMap[e.location_id] = e })

    const bookingsMap: Record<string, OccupancyBooking[]> = {}
    ;(bookingsData || []).forEach((b: any) => {
      if (!bookingsMap[b.location_id]) bookingsMap[b.location_id] = []
      bookingsMap[b.location_id].push({ slot_start_time: b.slot_start_time, duration_minutes: b.duration_minutes })
    })

    const isCheckToday = checkDate === getTodayValue()
    const nowMinutes = athensMinutesOfDay()

    const capMap: Record<string, number> = {}
    ;(locsData || []).forEach((loc: any) => {
      capMap[loc.id] = Math.max(1, Number(loc.capacity) || 1)
      servicesByLocRef.current[loc.id] = ((loc.services || []) as any[])
        .filter(sv => sv.is_active !== false)
        .sort(compareServices) as Service[]
      const r = ((loc.reviews || []) as { rating: number }[]).map(x => Number(x.rating)).filter(x => x > 0)
      ratingByLocRef.current[loc.id] = r.length ? { avg: r.reduce((a, b) => a + b, 0) / r.length, count: r.length } : { avg: 0, count: 0 }
    })
    availCacheRef.current = { date: checkDate, hours: hoursMap, exceptions: exceptionsMap, bookings: bookingsMap, capacity: capMap }

    let locs: Location[] = (locsData || []).map((loc: any) => {
      // ΚΟΙΝΗ λογική διαθεσιμότητας — ίδια με σελίδα πλυντηρίου & server.
      const slotsForLoc = computeSlots({
        dayHours: hoursMap[loc.id] || null,
        exception: exceptionsMap[loc.id] as HoursException,
        bookings: bookingsMap[loc.id] || [],
        capacity: Math.max(1, Number(loc.capacity) || 1),
        durationMinutes: 30,
        isToday: isCheckToday,
        nowMinutes,
      })

      let hasAvailability = false
      let nextSlot: string | null = null

      if (timing === 'later' && checkTime) {
        hasAvailability = slotsForLoc.some(s => s.time === checkTime && s.available)
        nextSlot = checkTime
      } else {
        const maxMinutes = nowMinutes + 60
        nextSlot = slotsForLoc.find(s => s.available && toMinutes(s.time) <= maxMinutes)?.time || null
        // «Τώρα» = ΑΝΟΙΧΤΟ τώρα. Πριν: στις 8:21 ένα πλυντήριο που ανοίγει 9:00 έβγαινε «διαθέσιμο τώρα»
        // (slot μέσα στην επόμενη ώρα). Τώρα: μόνο αν έχει ήδη ανοίξει· αλλιώς πάει στο «αργότερα» (laterSlot).
        let openNow = true
        if (isCheckToday) {
          const dayAll = computeSlots({
            dayHours: hoursMap[loc.id] || null,
            exception: exceptionsMap[loc.id] as HoursException,
            bookings: [], capacity: 1, durationMinutes: 30, isToday: false, nowMinutes: 0,
          })
          openNow = !!dayAll[0] && toMinutes(dayAll[0].time) <= nowMinutes
        }
        if (!openNow) nextSlot = null
        hasAvailability = nextSlot !== null
      }
      // Μη διαθέσιμο τώρα αλλά με ελεύθερη ώρα αργότερα την ίδια μέρα (π.χ. γεμάτο τώρα, ελεύθερο 21:30).
      const laterSlot = !hasAvailability ? (slotsForLoc.find(s => s.available)?.time || null) : null

      return {
        ...loc,
        // Χωρίς πόλη (π.χ. νέα πλυντήρια εκτός Αθήνας) → δείξε τη διεύθυνση, να μη μένει κενή η «τοποθεσία».
        city: (loc.city || '').trim() || String(loc.address || '').replace(/,\s*$/, '').trim(),
        distance: lat && lng ? getDistance(lat, lng, loc.lat, loc.lng) : undefined,
        hasAvailability,
        nextSlot,
        laterSlot,
        bookingCount: (bookingsMap[loc.id]?.length || 0),
      }
    })

    // Σειρά: από τη θέση του χρήστη · αλλιώς από την περιοχή που διάλεξε (ή διαφήμιση ?area=) · αλλιώς από την Αθήνα.
    const ref = lat && lng ? { lat, lng } : (sortCenterRef.current || ATHENS_CENTER)
    locs = locs.map(l => ({ ...l, sortKm: getDistance(ref.lat, ref.lng, l.lat, l.lng) }))
      .sort((a, b) => (a.sortKm || 0) - (b.sortKm || 0))

    setAllLocations(locs)
    // ΟΛΑ τα πλυντήρια φαίνονται πάντα: πρώτα τα διαθέσιμα (μπλε), μετά τα μη διαθέσιμα (γκρι).
    const near = (l: Location) => (l.sortKm ?? 0) <= FAR_KM
    const available = locs.filter(l => l.hasAvailability && near(l))
    const unavailable = locs.filter(l => !l.hasAvailability && near(l))
    const far = locs.filter(l => !near(l)) // άλλη πόλη/νησί → πάντα στο τέλος

    if (timing === 'now') {
      available.sort((a, b) => {
        if (!a.nextSlot || !b.nextSlot) return 0
        return a.nextSlot.localeCompare(b.nextSlot)
      })
    }

    setFilteredLocations([...available, ...unavailable, ...far])
    // Cache για ΑΜΕΣΕΣ πινέζες στο επόμενο άνοιγμα (ανανεώνεται αμέσως μετά με φρέσκα δεδομένα).
    if (timing === 'now') {
      try { localStorage.setItem(LOCS_CACHE_KEY, JSON.stringify({ at: Date.now(), locs: [...available, ...unavailable, ...far] })) } catch { /* ignore */ }
    }
  }, [timing, selectedDate, selectedTime])

  // Πινέζες ΑΜΕΣΑ από την τελευταία επίσκεψη (≤30') — τα φρέσκα δεδομένα έρχονται σε <1″.
  useEffect(() => {
    try {
      const raw = localStorage.getItem(LOCS_CACHE_KEY)
      if (!raw) return
      const c = JSON.parse(raw) as { at: number; locs: Location[] }
      if (Date.now() - c.at < 30 * 60_000 && Array.isArray(c.locs) && c.locs.length) {
        setAllLocations(prev => (prev.length ? prev : c.locs))
        setFilteredLocations(prev => (prev.length ? prev : c.locs))
      }
    } catch { /* ignore */ }
  }, [])

  useEffect(() => {
    track('map_viewed')
    trackEvent('ViewContent', { content_type: 'map' }) // browse signal (Pixel/GA4)
    funnel('map_open')
    // Φόρτωσε τα πλυντήρια ΑΜΕΣΩΣ — χωρίς να περιμένεις το geolocation.
    // Από τοπική διαφήμιση (?area=): ταξινόμηση από το κέντρο της περιοχής.
    const areaC = AREA_CENTERS[(params.get('area') || '').toLowerCase()]
    if (areaC) sortCenterRef.current = areaC
    loadLocations()
    // Παράλληλα ζήτα τη θέση· όταν έρθει, ξαναφόρτωσε με ταξινόμηση/κεντράρισμα.
    // Θέση σε φάσεις: cache → γρήγορη (δίκτυο) → ακριβής GPS στο παρασκήνιο.
    // Ο χάρτης κεντράρει ΑΜΕΣΩΣ και διορθώνει μόνο αν μετακινήθηκες αισθητά.
    // Μέτρηση: πόσο μακριά από το κοντινότερο πλυντήριο είναι όσοι ανοίγουν τον χάρτη (~1 χλμ. ακρίβεια).
    const openLog = startMapOpenLog()
    let gotPos = false
    getFastPosition((pos, source) => {
      gotPos = true
      setNoLoc(null)
      setUserLat(pos.latitude)
      setUserLng(pos.longitude)
      loadLocations(pos.latitude, pos.longitude)
      openLog.onPosition(pos, source)
    }).catch(() => { /* χωρίς θέση — τα πλυντήρια ήδη φορτώθηκαν */ })
      .finally(() => {
        // Η γρήγορη προσπάθεια τελείωσε χωρίς θέση → δείξε επιλογή περιοχής (αν έρθει αργότερα η ακριβής, κρύβεται).
        if (!gotPos && !areaC) { setNoLoc('auto'); funnel('map_noloc') }
      })
    return () => openLog.stop()
  }, [])

  // ΖΩΝΤΑΝΗ διαθεσιμότητα: αν ο χάρτης μείνει ανοιχτός (ή η εφαρμογή στο παρασκήνιο)
  // και ο χρήστης επιστρέψει ώρες μετά, ΠΡΕΠΕΙ να ξαναϋπολογιστεί τι είναι ανοιχτό τώρα.
  // • επιστροφή στην οθόνη (visibilitychange / pageshow / app resume) → ανανέωση αν πέρασε > 30″
  // • όσο είναι ανοιχτός → ανανέωση κάθε 60″ (αλλάζει το «τώρα» και κλείνουν/ανοίγουν σημεία)
  const refreshRef = useRef<() => void>(() => {})
  const lastLoadRef = useRef(Date.now())
  const [refreshTick, setRefreshTick] = useState(0)
  refreshRef.current = () => {
    lastLoadRef.current = Date.now()
    loadLocations(userLat ?? undefined, userLng ?? undefined)
    setRefreshTick(t => t + 1) // ξαναϋπολογίζει και τις ώρες του ανοιχτού πλυντηρίου
  }
  useEffect(() => {
    const maybeRefresh = () => {
      if (document.visibilityState !== 'visible') return
      if (Date.now() - lastLoadRef.current > 30_000) refreshRef.current()
    }
    document.addEventListener('visibilitychange', maybeRefresh)
    window.addEventListener('pageshow', maybeRefresh)
    window.addEventListener('focus', maybeRefresh)
    const iv = window.setInterval(() => {
      if (document.visibilityState === 'visible') refreshRef.current()
    }, 60_000)
    // Native app: επιστροφή από το παρασκήνιο.
    let removeResume: (() => void) | null = null
    import('@capacitor/app').then(({ App }) => {
      App.addListener('resume', maybeRefresh).then(h => { removeResume = () => h.remove() }).catch(() => {})
    }).catch(() => {})
    return () => {
      document.removeEventListener('visibilitychange', maybeRefresh)
      window.removeEventListener('pageshow', maybeRefresh)
      window.removeEventListener('focus', maybeRefresh)
      window.clearInterval(iv)
      removeResume?.()
    }
  }, [])

  // Με το που είναι έτοιμος ο χάρτης ΚΑΙ ξέρουμε τη θέση: κεντράρουμε πάνω στον χρήστη,
  // δείχνουμε μια περίμετρο ~5–10' δρόμος και κάνουμε fitBounds ώστε να φαίνονται τα κοντινά.
  useEffect(() => {
    if (!mapLoaded || userLat == null || userLng == null || !mapInstanceRef.current) return
    const g = window.google?.maps
    if (!g) return
    const map = mapInstanceRef.current
    const center = { lat: userLat, lng: userLng }

    // «Είσαι εδώ» — διακριτική μπλε κουκκίδα με απαλό παλμό (custom overlay,
    // όπως Apple/Google Maps) ώστε να ξεχωρίζει αμέσως η θέση σου.
    const latLng = new g.LatLng(userLat, userLng)
    if (!userMarkerRef.current) {
      class UserDot extends g.OverlayView {
        div: HTMLDivElement | null = null
        pos: any
        constructor(pos: any) { super(); this.pos = pos }
        onAdd() {
          const d = document.createElement('div')
          d.className = 'washio-userdot'
          d.innerHTML = '<span class="washio-userdot__pulse"></span><span class="washio-userdot__core"></span>'
          this.div = d
          this.getPanes()!.overlayLayer.appendChild(d)
        }
        draw() {
          if (!this.div) return
          const p = this.getProjection()?.fromLatLngToDivPixel(this.pos)
          if (p) { this.div.style.left = `${p.x}px`; this.div.style.top = `${p.y}px` }
        }
        setPosition(pos: any) { this.pos = pos; this.draw() }
        onRemove() { this.div?.remove(); this.div = null }
      }
      userMarkerRef.current = new UserDot(latLng)
      userMarkerRef.current.setMap(map)
    } else {
      userMarkerRef.current.setPosition(latLng)
    }

    // Περίμετρος ~3km (≈ 5–10' δρόμος)
    if (!userCircleRef.current) {
      userCircleRef.current = new g.Circle({
        map,
        center,
        radius: 3000,
        strokeColor: '#19A8C7',
        strokeOpacity: 0.25,
        strokeWeight: 1,
        fillColor: '#19A8C7',
        fillOpacity: 0.06,
      })
    } else {
      userCircleRef.current.setCenter(center)
    }

    // Auto-fit ΜΙΑ φορά: κεντράρουμε στη θέση σου + τα κοντινά πλυντήρια, ώστε το zoom
    // να «πιάνει» ακριβώς τα κοντινά σημεία (προσαρμοσμένο, όχι σταθερό zoom).
    if (didFitRef.current) return

    const nearby = filteredLocations
      .filter(l => l.distance != null)
      .sort((a, b) => (a.distance || 0) - (b.distance || 0))
    let pts = nearby.filter(l => (l.distance || 0) <= 5)
    if (pts.length === 0) pts = nearby.slice(0, 3)

    const bounds = new g.LatLngBounds()
    bounds.extend(center)

    if (pts.length > 0) {
      pts.forEach(l => bounds.extend({ lat: l.lat, lng: l.lng }))
    } else if (allLocations.length > 0) {
      // Καμία κοντινή επιλογή — δείξε τουλάχιστον την περίμετρο.
      bounds.union(userCircleRef.current.getBounds())
    } else {
      return // τα πλυντήρια δεν έχουν φορτώσει ακόμα — περίμενε, θα ξανατρέξει
    }

    // Padding ώστε πινέζες/ονόματα να μην κρύβονται πίσω από την αναζήτηση (πάνω) & τη λίστα (κάτω).
    map.fitBounds(bounds, { top: 170, right: 56, bottom: 240, left: 56 })

    // Απόφυγε υπερβολικό zoom-in όταν τα σημεία είναι πολύ κοντά.
    g.event.addListenerOnce(map, 'idle', () => {
      const z = map.getZoom()
      if (z != null && z > 15) map.setZoom(15)
    })

    didFitRef.current = true
  }, [mapLoaded, userLat, userLng, filteredLocations, allLocations])

  useEffect(() => {
    if (allLocations.length > 0) {
      loadLocations(userLat ?? undefined, userLng ?? undefined)
    }
  }, [timing, selectedDate, selectedTime])

  // Αν αλλάξει η διαθεσιμότητα (π.χ. Τώρα → Προγραμματισμός) ενώ είναι ανοιχτό ένα πλυντήριο,
  // ενημέρωσε το επιλεγμένο ώστε το sheet να δείχνει σωστά μπλε/γκρι κατάσταση.
  useEffect(() => {
    if (!selectedLocation) return
    const fresh = filteredLocations.find(l => l.id === selectedLocation.id)
    if (fresh && fresh.hasAvailability !== selectedLocation.hasAvailability) setSelectedLocation(fresh)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filteredLocations])

  useEffect(() => {
    if (!selectedLocation) {
      setSelectedRating(null)
      return
    }
    // Άμεσα από την cache του χάρτη· το fetch μόνο ως ανανέωση/fallback.
    const cachedSvc = servicesByLocRef.current[selectedLocation.id]
    const cachedRating = ratingByLocRef.current[selectedLocation.id]
    setLocationServices(cachedSvc || [])
    setSelectedRating(cachedRating || null)
    if (cachedSvc && cachedRating) return
    const loadServices = async () => {
      const supabase = createClient()
      const { data } = await supabase.from('services').select('id, name, price, price_moto, price_suv, duration_minutes, display_duration_minutes, is_range, price_min, price_max, price_min_suv, price_max_suv')
        .eq('location_id', selectedLocation.id).eq('is_active', true).order('sort_order', { ascending: true })
      setLocationServices(((data as Service[]) || []).map(flattenRange).sort(compareServices))
    }
    const loadRating = async () => {
      const supabase = createClient()
      const { data } = await supabase.from('reviews').select('rating').eq('location_id', selectedLocation.id)
      const arr = (data as { rating: number }[]) || []
      setSelectedRating(arr.length ? { avg: arr.reduce((s, r) => s + r.rating, 0) / arr.length, count: arr.length } : { avg: 0, count: 0 })
    }
    loadServices()
    loadRating()
  }, [selectedLocation])

  // Λωρίδα ημερών (14): ξεκινά από την ΠΡΩΤΗ διαθέσιμη μέρα (οι γεμάτες/κλειστές πριν από αυτή μένουν αριστερά, με swipe).
  useEffect(() => {
    const box = dayStripRef.current
    if (!box) return
    const first = box.querySelector<HTMLElement>('button:not([disabled])')
    if (!first) return
    const b = box.getBoundingClientRect(), r = first.getBoundingClientRect()
    // Αφήνουμε να φαίνεται λίγο η προηγούμενη (γκρι) μέρα, για να καταλαβαίνει ότι υπάρχουν κι άλλες αριστερά.
    box.scrollTo({ left: Math.max(0, box.scrollLeft + (r.left - b.left) - 28), behavior: 'smooth' })
  }, [dayAvail, selectedLocation?.id, selectedService])
  // Νέο πλυντήριο → το βελάκι των υπηρεσιών ξαναφαίνεται.
  // eslint-disable-next-line react-hooks/set-state-in-effect
  useEffect(() => { setSvcAtEnd(false) }, [selectedLocation?.id])
  useEffect(() => {
    if (!selectedLocation || !selectedService) return
    const locId = selectedLocation.id
    const from = getTodayValue()
    const to = addDaysYmd(from, 13)
    const dur = Math.max(30, locationServices.find(s => s.id === selectedService)?.duration_minutes || 30)
    const key = `${locId}|${from}`
    let cancelled = false
    const compute = (data: NextCache) => {
      const map: Record<string, 'closed' | 'full' | 'free'> = {}
      for (let i = 0; i < 14; i++) {
        const d = addDaysYmd(from, i)
        const dow = weekdayMon1FromYmd(d)
        const computed = computeSlots({
          dayHours: data.hours.find(h => h.day_of_week === dow) || null,
          exception: data.excs.find(e => e.exception_date === d) as HoursException,
          bookings: data.bks.filter(b => b.slot_date === d) as OccupancyBooking[],
          capacity: data.capacity, durationMinutes: dur, isToday: d === from, nowMinutes: athensMinutesOfDay(),
        })
        map[d] = computed.some(s => s.available) ? 'free' : computed.length === 0 ? 'closed' : 'full'
      }
      if (!cancelled) setDayAvail({ key: `${locId}|${selectedService}`, map })
    }
    const cached = nextCacheRef.current[key]
    if (cached) { compute(cached); return () => { cancelled = true } }
    ;(async () => {
      const supabase = createClient()
      const [{ data: hoursAll }, { data: excs }, { data: bks }, { data: capRow }] = await Promise.all([
        supabase.from('location_hours').select('day_of_week, open_time, close_time, open_time2, close_time2, is_closed').eq('location_id', locId),
        supabase.from('location_hours_exceptions').select('exception_date, periods, is_closed, closed_from, closed_to').eq('location_id', locId).gte('exception_date', from).lte('exception_date', to),
        supabase.rpc('busy_slots', { p_from: from, p_to: to, p_location: locId }),
        supabase.from('locations').select('capacity').eq('id', locId).maybeSingle(),
      ])
      if (cancelled) return
      const data = { hours: (hoursAll || []) as NextCache['hours'], excs: (excs || []) as NextCache['excs'], bks: (bks || []) as NextCache['bks'], capacity: Math.max(1, Number(capRow?.capacity) || 1) }
      nextCacheRef.current[key] = data
      compute(data)
    })()
    return () => { cancelled = true }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedLocation?.id, selectedService, locationServices])

  useEffect(() => {
    if (!selectedLocation) return
    let cancelled = false

    // ΜΗ ΔΙΑΘΕΣΙΜΟ (γκρι): βρες την ΠΡΩΤΗ μέρα με ελεύθερη ώρα (έως 14 μέρες)
    // και δείξε κατευθείαν τις ώρες εκείνης της μέρας.
    const forceNext = forceNextKey !== '' && forceNextKey === `${selectedLocation.id}|${selectedService || ''}`
    if (!selectedLocation.hasAvailability || forceNext) {
      const from = activeDate
      const to = addDaysYmd(from, 13)
      const locId = selectedLocation.id
      const key = `${locId}|${from}`
      const dur = Math.max(30, locationServices.find(s => s.id === selectedService)?.duration_minutes || 30)
      // Υπολογισμός πρώτης ελεύθερης μέρας από ήδη φορτωμένα δεδομένα (συγχρονα, χωρίς αναμονή).
      const compute = (data: NextCache) => {
        const today = getTodayValue()
        for (let i = 0; i < 14; i++) {
          const d = addDaysYmd(from, i)
          const dow = weekdayMon1FromYmd(d)
          const computed = computeSlots({
            dayHours: data.hours.find(h => h.day_of_week === dow) || null,
            exception: data.excs.find(e => e.exception_date === d) as HoursException,
            bookings: data.bks.filter(b => b.slot_date === d) as OccupancyBooking[],
            capacity: data.capacity,
            durationMinutes: dur,
            isToday: d === today,
            nowMinutes: athensMinutesOfDay(),
          })
          const first = computed.find(s => s.available)
          if (first) {
            setSlots(computed)
            setSheetDate(d)
            // Κράτα την ώρα που είχε διαλέξει ο χρήστης αν ισχύει ακόμα.
            setSelectedSlot(prev => (prev && computed.some(s => s.time === prev && s.available)) ? prev : first.time)
            setFindingNext(false)
            return
          }
        }
        setSlots([])
        setSheetDate(null)
        setFindingNext(false)
      }
      const cachedNext = nextCacheRef.current[key]
      if (cachedNext) {
        compute(cachedNext) // αλλαγή υπηρεσίας = άμεσος επανυπολογισμός, χωρίς «δεν υπάρχουν διαθέσιμες»
      } else {
        setFindingNext(true)
        setSlots([])
        setSelectedSlot(null)
      }
      const fetchNext = async () => {
        const supabase = createClient()
        const [{ data: hoursAll }, { data: excs }, { data: bks }, { data: capRow }] = await Promise.all([
          supabase.from('location_hours').select('day_of_week, open_time, close_time, open_time2, close_time2, is_closed').eq('location_id', locId),
          supabase.from('location_hours_exceptions').select('exception_date, periods, is_closed, closed_from, closed_to')
            .eq('location_id', locId).gte('exception_date', from).lte('exception_date', to),
          supabase.rpc('busy_slots', { p_from: from, p_to: to, p_location: locId }),
          supabase.from('locations').select('capacity').eq('id', locId).maybeSingle(),
        ])
        if (cancelled) return
        const data = {
          hours: (hoursAll || []) as NextCache['hours'],
          excs: (excs || []) as NextCache['excs'],
          bks: (bks || []) as NextCache['bks'],
          capacity: Math.max(1, Number(capRow?.capacity) || 1),
        }
        nextCacheRef.current[key] = data
        compute(data)
      }
      fetchNext()
      return () => { cancelled = true }
    }
    setSheetDate(activeDate)
    setFindingNext(false)

    const loadSlots = async () => {
      const supabase = createClient()
      const checkDate = timing === 'now' ? getTodayValue() : selectedDate
      const dayOfWeek = weekdayMon1FromYmd(checkDate)

      const serviceDurationQuick = Math.max(
        30,
        locationServices.find(s => s.id === selectedService)?.duration_minutes || 30
      )
      const applySlots = (computedSlots: ReturnType<typeof computeSlots>) => {
        setSlots(computedSlots)
        if (timing === 'later' && selectedTime) {
          const isAvailable = computedSlots.find(s => s.time === selectedTime && s.available)
          if (isAvailable) setSelectedSlot(selectedTime)
        } else if (timing === 'now') {
          const next = computedSlots.find(s => s.available)
          if (next) setSelectedSlot(next.time)
          // Καμία ώρα σήμερα για αυτή την υπηρεσία → βρες την πρώτη ελεύθερη μέρα (όπως στα «μη διαθέσιμα»).
          else if (selectedService) setForceNextKey(`${selectedLocation.id}|${selectedService}`)
        }
      }
      // 1) ΑΜΕΣΑ από τα δεδομένα που ήδη φόρτωσε ο χάρτης (ίδια μέρα).
      const cache = availCacheRef.current
      if (cache && cache.date === checkDate) {
        applySlots(computeSlots({
          dayHours: cache.hours[selectedLocation.id] || null,
          exception: cache.exceptions[selectedLocation.id] as HoursException,
          bookings: cache.bookings[selectedLocation.id] || [],
          capacity: cache.capacity[selectedLocation.id] || 1,
          durationMinutes: serviceDurationQuick,
          isToday: checkDate === getTodayValue(),
          nowMinutes: athensMinutesOfDay(),
        }))
      }

      // 2) Φρέσκια επιβεβαίωση από τη βάση (π.χ. μόλις κλείστηκε κάποια ώρα).
      // ΚΟΙΝΗ λογική διαθεσιμότητας (lib/availability) — ίδια με σελίδα
      // πλυντηρίου & server: ωράριο, εξαιρέσεις, capacity, διάρκεια, lead time.
      const [{ data: exceptionData }, { data: hoursData }, { data: bookedData }, { data: capRow }] = await Promise.all([
        supabase
          .from('location_hours_exceptions')
          .select('periods, is_closed, closed_from, closed_to')
          .eq('location_id', selectedLocation.id)
          .eq('exception_date', checkDate)
          .maybeSingle(),
        supabase.from('location_hours')
          .select('open_time, close_time, open_time2, close_time2, is_closed')
          .eq('location_id', selectedLocation.id).eq('day_of_week', dayOfWeek).maybeSingle(),
        supabase.rpc('busy_slots', { p_from: checkDate, p_to: checkDate, p_location: selectedLocation.id }),
        supabase.from('locations').select('capacity').eq('id', selectedLocation.id).maybeSingle(),
      ])

      const serviceDuration = Math.max(
        30,
        locationServices.find(s => s.id === selectedService)?.duration_minutes || 30
      )

      const computedSlots = computeSlots({
        dayHours: hoursData as { is_closed: boolean; open_time: string; close_time: string } | null,
        exception: exceptionData as HoursException,
        bookings: (bookedData || []) as OccupancyBooking[],
        capacity: Math.max(1, Number(capRow?.capacity) || 1),
        durationMinutes: serviceDuration,
        isToday: checkDate === getTodayValue(),
        nowMinutes: athensMinutesOfDay(),
      })

      if (!cancelled) applySlots(computedSlots)
    }
    loadSlots()
    return () => { cancelled = true }
  }, [selectedLocation, timing, selectedDate, selectedTime, selectedService, locationServices, refreshTick, forceNextKey])

  const selectLocation = (loc: Location, src: 'map' | 'list' = 'map') => {
    setListExpanded(false)
    setSelectedLocation(loc)
    setTunnelTab('now')
    setSelectedService(null)
    setSelectedSlot(null)
    mapInstanceRef.current?.panTo({ lat: loc.lat, lng: loc.lng })
    // Συγχρονισμένα μέσα στο πάτημα (iOS ανοίγει πληκτρολόγιο μόνο έτσι).
    // (24/11) Παράθυρο «Πρόσθεσε το όχημά σου» στο πάτημα πλυντηρίου: ΑΝΕΝΕΡΓΟ — όπως πριν (μεγάλο κουμπί μέσα στο πλυντήριο).
    // Δυνατότερο intent signal: είδε συγκεκριμένο πλυντήριο (χτίζει retargeting pool).
    trackEvent('ViewContent', { content_type: 'wash', content_ids: [loc.slug || loc.id], content_name: loc.name })
    // (5/12) Το AddToCart ΔΕΝ στέλνεται πια εδώ — στέλνεται όταν φτάνει στο checkout (booking page).
    funnel('washer_open', { locationId: loc.id, meta: { avail: !!loc.hasAvailability, km: loc.distance ?? -1, timing, src } })
  }

  // ΟΛΕΣ οι διαθέσιμες ώρες της μέρας (ποτέ κομμένο «παράθυρο» γύρω από την επιλεγμένη ώρα).
  const visibleSlots = slots.filter(s => s.available)

  // Μέτρηση: διάλεξε πλυντήριο + υπηρεσία αλλά δεν βγαίνει καμία ώρα.
  const noSlotsKey = selectedLocation && selectedService && !findingNext && visibleSlots.length === 0
    ? `${selectedLocation.id}|${selectedService}` : ''
  useEffect(() => {
    if (!noSlotsKey) return
    const tm = window.setTimeout(() => funnel('no_slots', { locationId: noSlotsKey.split('|')[0], meta: { src: 'map', timing } }), 1500)
    return () => window.clearTimeout(tm)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [noSlotsKey])

  // «Σήμερα» / «Αύριο» / «Πέμ 2 Οκτ»
  const dayLabel = (ymd: string) => {
    const today = getTodayValue()
    if (ymd === today) return t.today
    if (ymd === addDaysYmd(today, 1)) return t.tomorrow
    const [y, m, d] = ymd.split('-').map(Number)
    return new Date(Date.UTC(y, m - 1, d, 12)).toLocaleDateString(LOCALE_MAP[locale], { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })
  }
  const availableCount = filteredLocations.filter(l => l.hasAvailability).length
  const unavailableCount = filteredLocations.length - availableCount

  const handleBookingAttempt = () => {
    if (!canBook || !selectedLocation) return
    markBooked()
    funnel('book_click', { locationId: selectedLocation.id, meta: { src: 'map', ...dayMeta(selectedDate, getTodayValue(), bestYmd, selWx), svc: service?.name || '', price: Number(selectedServicePrice) || 0, disc: service ? discFor(service) : 0, guest: coupon.guest, slot_auto: !userPickedSlotRef.current } })

    const bookDate = sheetDate || activeDate
    const bookingUrl = `/booking?location=${selectedLocation.id}&service=${selectedService}&slot=${encodeURIComponent(selectedSlot!)}&date=${bookDate}&vehicleType=${encodeURIComponent(vehicleType)}${carChoice?.label ? `&carModel=${encodeURIComponent(carChoice.label)}` : ''}`

    if (timing === 'now' && bookDate === getTodayValue()) {
      const minutes = getMinutesUntilSlot(selectedSlot!)
      if (minutes <= TIGHT_SLOT_THRESHOLD) {
        setMinutesUntilSlot(minutes)
        setPendingBookingUrl(bookingUrl)
        setShowTightSlotModal(true)
        return
      }
    }

    router.push(bookingUrl)
  }

  const handleLocateMe = () => {
    // Αν έχουμε ήδη θέση → πήγαινε εκεί.
    if (userLat && userLng && mapInstanceRef.current) {
      mapInstanceRef.current.panTo({ lat: userLat, lng: userLng })
      mapInstanceRef.current.setZoom(15)
      return
    }
    // Αλλιώς ξαναζήτα θέση (π.χ. αν είχε απορριφθεί/αποτύχει το permission).
    getCurrentPosition({ maximumAge: 60000 }).then(
      pos => {
        setUserLat(pos.latitude)
        setUserLng(pos.longitude)
        loadLocations(pos.latitude, pos.longitude)
        mapInstanceRef.current?.panTo({ lat: pos.latitude, lng: pos.longitude })
        mapInstanceRef.current?.setZoom(15)
        setNoLoc(null)
      }
    ).catch(() => { setNoLoc('denied'); errorHaptic() }) // πριν: τίποτα ορατό → ο χρήστης νόμιζε ότι χάλασε
  }

  // Επιλογή περιοχής χωρίς θέση: κεντράρει τον χάρτη και ταξινομεί τη λίστα από εκεί.
  const pickRegion = (r: typeof REGION_CHIPS[number]) => {
    selectionHaptic()
    sortCenterRef.current = { lat: r.lat, lng: r.lng }
    mapInstanceRef.current?.panTo({ lat: r.lat, lng: r.lng })
    mapInstanceRef.current?.setZoom(r.zoom)
    loadLocations()
    setNoLoc(null)
    funnel('map_region', { meta: { region: r.key } })
  }

  // Μόνο η ΑΛΛΑΓΗ αυτού του boolean ξαναζωγραφίζει πινέζες — όχι κάθε zoom tick.
  const showLabels = mapZoom >= LABEL_ZOOM

  const updateMarkers = useCallback(() => {
    if (!mapLoaded || !mapInstanceRef.current) return
    markersRef.current.forEach(m => m.setMap(null))
    markersRef.current = []

    // Render το SVG στην πραγματική πυκνότητα pixel της συσκευής (retina) ώστε τα
    // ονόματα να βγαίνουν εντελώς καθαρά, όχι θολά.
    const dpr = Math.min(3, Math.max(2, Math.ceil(window.devicePixelRatio || 2)))

    filteredLocations.forEach(loc => {
      const isSelected = selectedLocation?.id === loc.id
      const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;')
      const rawName = loc.name || ''
      const isPromo = promos.some(p => p.location_id === loc.id && p.starts_on <= getTodayValue() && getTodayValue() <= p.ends_on)
      const nm = isPromo ? '★ ' + rawName : rawName
      const label = nm.length > 22 ? nm.slice(0, 21) + '…' : nm
      // Το όνομα εμφανίζεται μόνο όταν έχει γίνει αρκετό zoom (καθαρό, χωρίς μπούχτισμα).
      const showLabel = showLabels || promos.some(p => p.location_id === loc.id && p.starts_on <= getTodayValue() && getTodayValue() <= p.ends_on)
      // Διαθέσιμο τώρα = μπλε έξω/άσπρο μέσα · Μη διαθέσιμο (εκτός ωραρίου/γεμάτο) = γκρι έξω/άσπρο μέσα.
      // Επιλεγμένο = navy, για να ξεχωρίζει από τα μπλε.
      const avail = !!loc.hasAvailability
      // Προσφορά σήμερα → χρυσή πινέζα + χρυσό όνομα, πάντα ορατό (και σε μικρό zoom).
      const todayP = getTodayValue()
      const gold = promos.some(p => p.location_id === loc.id && p.starts_on <= todayP && todayP <= p.ends_on)
      const pinFill = isSelected ? '#10182A' : gold ? '#C9A227' : avail ? '#19A8C7' : '#B4BCC7'
      const pillFill = isSelected ? '#10182A' : gold ? '#C9A227' : '#FFFFFF'
      const pillText = isSelected ? '#FFFFFF' : gold ? '#FFFFFF' : avail ? '#10182A' : '#8A93A0'
      // Αγαπημένο → αντί για τη λευκή κουκκίδα, μικρή κόκκινη καρδιά πάνω σε λευκό.
      const center = favIds.has(loc.id)
        ? `<circle cx="22" cy="18" r="9.5" fill="#FFFFFF"/><path d="M22 25.2 C22 25.2 14.8 20.9 14.8 16.1 C14.8 13.9 16.5 12.3 18.6 12.3 C20.1 12.3 21.3 13.1 22 14.3 C22.7 13.1 23.9 12.3 25.4 12.3 C27.5 12.3 29.2 13.9 29.2 16.1 C29.2 20.9 22 25.2 22 25.2 Z" fill="#E5484D"/>`
        : `<circle cx="22" cy="18" r="5.5" fill="#FFFFFF"/>`

      let svgString: string
      let W: number, H: number, aX: number, aY: number

      if (showLabel) {
        // Πλάτος από το ΠΡΑΓΜΑΤΙΚΟ μέγεθος του κειμένου (canvas) → ίδιο κενό αριστερά/δεξιά σε όλα τα ονόματα.
        W = Math.max(48, Math.min(230, Math.ceil(labelTextWidth(label)) + 2 * 11 + 2))
        H = 78
        const cx = W / 2
        aX = cx; aY = 70
        svgString = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${W * dpr}" height="${78 * dpr}" viewBox="0 0 ${W} 78">
    <defs>
      <filter id="shadow-${loc.id}" x="-30%" y="-30%" width="160%" height="160%">
        <feDropShadow dx="0" dy="2" stdDeviation="3" flood-opacity="0.18"/>
      </filter>
    </defs>
    <g filter="url(#shadow-${loc.id})">
      <rect x="1" y="0" width="${W - 2}" height="22" rx="11" fill="${pillFill}"/>
    </g>
    <text x="${cx}" y="15" text-anchor="middle" text-rendering="geometricPrecision" font-family="-apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif" font-size="11" font-weight="600" fill="${pillText}">${esc(label)}</text>
    <g filter="url(#shadow-${loc.id})" transform="translate(${cx - 22}, 28)">
      <path d="M16 32 L22 42 L28 32 Z" fill="${pinFill}"/>
      <circle cx="22" cy="18" r="16" fill="${pinFill}" stroke="#FFFFFF" stroke-width="2"/>
      ${center}
    </g>
  </svg>
`
      } else {
        W = 44; H = 50; aX = 22; aY = 42
        svgString = `
  <svg xmlns="http://www.w3.org/2000/svg" width="${44 * dpr}" height="${50 * dpr}" viewBox="0 0 44 50">
    <defs>
      <filter id="shadow-${loc.id}" x="-20%" y="-20%" width="140%" height="140%">
        <feDropShadow dx="0" dy="2" stdDeviation="3" flood-opacity="0.15"/>
      </filter>
    </defs>
    <g filter="url(#shadow-${loc.id})">
      <path d="M16 32 L22 42 L28 32 Z" fill="${pinFill}"/>
      <circle cx="22" cy="18" r="16" fill="${pinFill}" stroke="#FFFFFF" stroke-width="2"/>
      ${center}
    </g>
  </svg>
`
      }

      // Πατήσιμη περιοχή = ΜΟΝΟ η πινέζα (+ το όνομα αν φαίνεται), όχι όλο το διάφανο κουτί του εικονιδίου.
      // (Bug 20/11: το φαρδύ διάφανο κουτί μιας μπλε πινέζας με όνομα κάλυπτε τη διπλανή γκρι → δεν πατιόταν.)
      const pinL = Math.round(aX - 19), pinR = Math.round(aX + 19), pinB = Math.round(aY + 2)
      const shape = showLabel
        ? { type: 'poly', coords: [1, 0, W - 1, 0, W - 1, 23, pinR, 23, pinR, pinB, pinL, pinB, pinL, 23, 1, 23] }
        : { type: 'rect', coords: [pinL, 0, pinR, pinB] }

      const marker = new window.google.maps.Marker({
        position: { lat: loc.lat, lng: loc.lng },
        shape,
        map: mapInstanceRef.current,
        optimized: false, // καθαρό (crisp) render σε retina — αλλιώς τα ονόματα βγαίνουν θολά
        // Μπροστινές (πιο νότιες) πινέζες πάνω-πάνω ώστε να είναι πάντα πατήσιμες όταν στοιβάζονται.
        zIndex: isSelected ? 1000000 : (pinFill === '#C9A227' ? 500000 : 0) + (loc.hasAvailability ? 200000 : 0) + Math.round(100000 - loc.lat * 100),
        icon: {
          url: 'data:image/svg+xml;charset=UTF-8,' + encodeURIComponent(svgString),
          scaledSize: new window.google.maps.Size(W, H),
          anchor: new window.google.maps.Point(aX, aY),
        },
      })
      marker.addListener('click', () => selectLocation(loc))
      markersRef.current.push(marker)
    })
  }, [mapLoaded, filteredLocations, selectedLocation, showLabels, promos, favIds])

  useEffect(() => { updateMarkers() }, [updateMarkers])

  useEffect(() => {
    window.initMap = () => {
      if (!mapRef.current) return
      const areaC = AREA_CENTERS[(new URLSearchParams(window.location.search).get('area') || '').toLowerCase()]
      const map = new window.google.maps.Map(mapRef.current, {
        center: areaC || { lat: 37.8878, lng: 23.7436 },
        zoom: areaC ? 14 : 13,
        disableDefaultUI: true,
        gestureHandling: 'greedy', // μετακίνηση με ΕΝΑ δάχτυλο σε όλους τους browsers
        styles: COOL_MAP_STYLES,
        // Zoom-out ως όλη την Ελλάδα (πλυντήρια και εκτός Αττικής, π.χ. Κως) — όχι όλο τον κόσμο.
        // ΧΩΡΙΣ restriction: σε κινητό, με zoom-out η οθόνη ξεπερνούσε τα όρια και ο χάρτης «πεταγόταν» πίσω.
        minZoom: 6,
      })
      mapInstanceRef.current = map
      map.addListener('zoom_changed', () => setMapZoom(map.getZoom() ?? 13))
      setMapZoom(map.getZoom() ?? 13)
      autocompleteServiceRef.current = new window.google.maps.places.AutocompleteService()
      placesServiceRef.current = new window.google.maps.places.PlacesService(map)
      setMapLoaded(true)
    }

    // Ήδη φορτωμένο (επιστροφή από σελίδα πλυντηρίου); Μην ξαναβάλεις το script —
    // η Google το απαγορεύει («included multiple times») και σπάει ο χάρτης.
    if (typeof window !== 'undefined' && (window as any).google?.maps?.Map) {
      ;(window as any).initMap()
      return
    }
    // Αν ήδη φορτώνει από προηγούμενο mount, απλώς περίμενε το callback.
    if (document.querySelector('script[data-washio-gmaps]')) return

    const script = document.createElement('script')
    script.src = `https://maps.googleapis.com/maps/api/js?key=${process.env.NEXT_PUBLIC_GOOGLE_MAPS_API_KEY}&callback=initMap&libraries=places&loading=async`
    script.async = true
    script.setAttribute('data-washio-gmaps', '1')
    document.head.appendChild(script)
    // ΔΕΝ το αφαιρούμε στο unmount: το Maps API μένει φορτωμένο για όλη τη συνεδρία.
  }, [])

  useEffect(() => {
    if (!search.trim() || !autocompleteServiceRef.current || !window.google?.maps?.places) {
      setSuggestions([]); return
    }
    const timeoutId = window.setTimeout(() => {
      autocompleteServiceRef.current.getPlacePredictions(
        { input: search, componentRestrictions: { country: 'gr' } },
        (predictions: any[] | null, status: string) => {
          setSuggestions(status === window.google.maps.places.PlacesServiceStatus.OK && predictions ? predictions : [])
        }
      )
    }, 200)
    return () => window.clearTimeout(timeoutId)
  }, [search])

  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (!searchContainerRef.current?.contains(event.target as Node)) setShowSuggestions(false)
      if (timePickerRef.current && !timePickerRef.current.contains(event.target as Node)) setShowTimePicker(false)
    }
    document.addEventListener('mousedown', handleClickOutside)
    return () => document.removeEventListener('mousedown', handleClickOutside)
  }, [])

  // Απόσταση από το πιο κοντινό πλυντήριο (Infinity αν δεν έχουν φορτώσει δεδομένα).
  const nearestKm = (lat: number, lng: number): number => {
    if (allLocations.length === 0) return Infinity
    return Math.min(...allLocations.map(l => getDistance(lat, lng, l.lat, l.lng)))
  }

  // Δείξε το capture ΜΟΝΟ αν όντως δεν υπάρχει πλυντήριο κοντά σε αυτό το σημείο.
  const maybeShowWaitlist = (lat: number, lng: number, areaLabel: string) => {
    if (waitDone || showWaitlist || allLocations.length === 0) return
    if (nearestKm(lat, lng) > NO_COVERAGE_KM) {
      setWaitArea(areaLabel)
      setWaitCoords({ lat, lng })
      setWaitEmail(prev => prev || userEmail)
      setShowWaitlist(true)
      trackEvent('Search', { content_type: 'no_coverage_area', content_name: areaLabel })
    }
  }

  const handleWaitlistSubmit = async () => {
    const email = waitEmail.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return
    setWaitSubmitting(true)
    try {
      await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, areaLabel: waitArea, lat: waitCoords?.lat, lng: waitCoords?.lng, userId }),
      })
      trackEvent('Lead', { content_name: waitArea }) // capture ως Meta Lead + GA4
    } catch { /* ignore */ }
    setWaitSubmitting(false)
    setWaitDone(true)
  }

  // #3 — «ειδοποίησέ με όταν ανοίξει ώρα» (γεμάτα όλα τα κοντινά).
  const handleAvailNotify = async () => {
    const email = availEmail.trim()
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return
    setAvailSubmitting(true)
    const center = mapInstanceRef.current?.getCenter?.()
    const lat = userLat ?? (center ? center.lat() : null)
    const lng = userLng ?? (center ? center.lng() : null)
    try {
      await fetch('/api/waitlist', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, areaLabel: search || 'Διαθεσιμότητα κοντά μου', lat, lng, userId, source: 'no_availability' }),
      })
      trackEvent('Lead', { content_name: 'no_availability' })
    } catch { /* ignore */ }
    setAvailSubmitting(false)
    setAvailDone(true)
  }

  // email/id χρήστη — για prefill + σύνδεση της waitlist εγγραφής.
  useEffect(() => {
    // getSession = τοπικό (χωρίς network), αντί για getUser που χτυπά τον auth server.
    createClient().auth.getSession().then(({ data }) => {
      const u = data.session?.user
      if (u?.email) { setUserEmail(u.email); setAvailEmail(prev => prev || u.email || '') }
      if (u?.id) setUserId(u.id)
      if (!u) setIsGuest(true)
    }).catch(() => {})
  }, [])

  useEffect(() => {
    if (!userId) { setFavIds(new Set()); return }
    createClient().from('favorites').select('location_id').eq('user_id', userId)
      .then(({ data }) => setFavIds(new Set((data || []).map((f: { location_id: string }) => f.location_id))))
  }, [userId])

  const toggleFav = async (locId: string) => {
    if (!userId) { router.push('/login?redirect=%2Fmap'); return }
    selectionHaptic()
    const sb = createClient()
    const on = favIds.has(locId)
    setFavIds(prev => { const n = new Set(prev); if (on) n.delete(locId); else n.add(locId); return n })
    const { error } = on
      ? await sb.from('favorites').delete().eq('user_id', userId).eq('location_id', locId)
      : await sb.from('favorites').insert({ user_id: userId, location_id: locId })
    if (error) setFavIds(prev => { const n = new Set(prev); if (on) n.add(locId); else n.delete(locId); return n })
  }

  // Trigger A: η τοποθεσία του χρήστη δεν έχει πλυντήριο κοντά → capture (μία φορά).
  useEffect(() => {
    if (locWaitCheckedRef.current) return
    if (userLat == null || userLng == null || allLocations.length === 0) return
    locWaitCheckedRef.current = true
    maybeShowWaitlist(userLat, userLng, locale === 'en' ? 'My location' : 'Η τοποθεσία μου')
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [userLat, userLng, allLocations, locale])

  const handleSelectSuggestion = (prediction: any) => {
    if (!placesServiceRef.current || !mapInstanceRef.current) return
    placesServiceRef.current.getDetails(
      { placeId: prediction.place_id, fields: ['geometry', 'name'] },
      (place: any, status: string) => {
        if (status !== window.google.maps.places.PlacesServiceStatus.OK || !place?.geometry?.location) return
        mapInstanceRef.current.panTo(place.geometry.location)
        mapInstanceRef.current.setZoom(15)
        const label = place.name || prediction.description || ''
        setSearch(label)
        setShowSuggestions(false)
        // Searched περιοχή χωρίς κοντινό πλυντήριο → capture.
        maybeShowWaitlist(place.geometry.location.lat(), place.geometry.location.lng(), label)
      }
    )
  }

  const handleApplySchedule = () => {
    setTiming('later')
    setShowSchedule(false)
  }

  const formattedSchedule = timing === 'later' && selectedDate && selectedTime
    ? `${new Date(selectedDate).toLocaleDateString(LOCALE_MAP[locale], { day: 'numeric', month: 'short' })} · ${selectedTime}`
    : null

  const mapsUrl = selectedLocation ? directionsWebUrl(selectedLocation) : '#'

  return (
    <main className="fixed inset-0 bg-white flex flex-col items-center overflow-hidden overscroll-none">
      <VehicleSelector ref={gateRef} gate context={gateFor} choice={carChoice} onPick={onCarPicked} locale={locale === 'en' ? 'en' : 'el'} />
      <div className="w-full max-w-md md:max-w-none relative overflow-hidden" style={{ height: '100dvh' }}>

        {/* Top controls — search + time chips */}
        <div className="absolute top-0 left-0 right-0 z-10 px-4 pt-[calc(var(--safe-top)+14px)] flex flex-col gap-2.5 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-full md:max-w-lg md:pt-6">

          {/* Search row */}
          <div ref={searchContainerRef} className="relative flex gap-2.5">
            <div className="flex-1 h-12 bg-white rounded-xl flex items-center px-3.5 gap-2.5"
                 style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)' }}>
              <Search size={18} className="text-gray-500 shrink-0" />
              <input
                type="text"
                value={search}
                onChange={e => { setSearch(e.target.value); setShowSuggestions(true) }}
                onFocus={() => setShowSuggestions(true)}
                placeholder={t.searchPlaceholder}
                className="flex-1 text-sm text-gray-900 placeholder-gray-500 focus:outline-none bg-transparent"
                autoFocus={params.get('source') === 'search'}
              />
            </div>
            {/* Επισκέπτης στην εφαρμογή: η αρχική ΕΙΝΑΙ ο χάρτης → το «X» δεν έχει πού να πάει. */}
            {!(isGuest && isNativeApp()) && <button
              onClick={() => router.push('/')}
              className="w-12 h-12 bg-white rounded-xl flex items-center justify-center text-gray-900 shrink-0"
              style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)' }}
            >
              <X size={18} />
            </button>}

            {showSuggestions && suggestions.length > 0 && (
              <div className="absolute top-14 left-0 right-14 bg-white rounded-xl shadow-lg border border-gray-100 py-1 overflow-hidden z-20">
                {suggestions.map(suggestion => (
                  <button key={suggestion.place_id} onClick={() => handleSelectSuggestion(suggestion)}
                    className="w-full px-3 py-2 text-left text-sm text-gray-700 hover:bg-gray-50">
                    {suggestion.description}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Επισκέπτης: η προσφορά φαίνεται ΠΡΙΝ ζητηθεί εγγραφή (A/B τεστ lp=map) */}
          {isGuest && (
            <div className="flex items-center gap-2">
              <div className="inline-flex items-center gap-2 px-3 py-2 rounded-full bg-gray-900 text-white text-[12px] font-semibold tracking-tight"
                   style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.12)' }}>
                <span>🎁</span>
                <span>{locale === 'en' ? '−€3 on your first wash' : '−3€ στο πρώτο σου πλύσιμο'}</span>
              </div>
              {/* Για όσους έχουν ήδη λογαριασμό (π.χ. κατέβασαν την εφαρμογή μετά το site). */}
              <Link
                href="/login?redirect=%2Fmap"
                className="ml-auto inline-flex items-center px-3 py-2 rounded-full bg-white text-gray-900 text-[12px] font-semibold tracking-tight"
                style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)' }}
              >
                {locale === 'en' ? 'Sign in' : 'Σύνδεση'}
              </Link>
            </div>
          )}

          {/* Segmented time chip */}
          <div className="inline-flex bg-white rounded-full p-1 self-start"
               style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)' }}>
            <button
              onClick={() => { selectionHaptic(); setTiming('now'); setSelectedTime(''); setSelectedSlot(null) }}
              className={`px-3.5 py-2 rounded-full text-[13px] font-semibold tracking-tight flex items-center gap-1.5 transition-all ${
                timing === 'now' ? 'bg-gray-900 text-white' : 'text-gray-500'
              }`}
            >
              {timing === 'now' && <span className="w-1.5 h-1.5 rounded-full bg-green-500" />}
              {t.now}
            </button>
            <button
              // Το μαύρο μεταφέρεται ΑΜΕΣΩΣ στον «Προγραμματισμό» μόλις πατηθεί
              // (φεύγει από το «Τώρα») + δόνηση. Αν κλείσει χωρίς επιλογή ώρας,
              // το modal-close επαναφέρει σε «Τώρα».
              onClick={() => { selectionHaptic(); setTiming('later'); setShowSchedule(true) }}
              className={`px-3.5 py-2 rounded-full text-[13px] font-medium tracking-tight flex items-center gap-1.5 transition-all ${
                timing === 'later' ? 'bg-gray-900 text-white font-semibold' : 'text-gray-500'
              }`}
            >
              <Clock size={13} />
              {formattedSchedule || t.schedule}
            </button>
          </div>
        </div>

        {/* Locate-me FAB — πάντα ορατό ώστε να μπορεί ο χρήστης να ζητήσει/ξαναζητήσει θέση */}
        <button
          onClick={handleLocateMe}
          className="absolute right-4 top-44 z-10 w-11 h-11 bg-white rounded-xl flex items-center justify-center text-gray-900"
          style={{ boxShadow: '0 4px 16px rgba(0,0,0,0.08), 0 0 0 1px rgba(0,0,0,0.04)' }}
        >
          <Locate size={18} className={userLat && userLng ? 'text-blue-600' : 'text-gray-900'} />
        </button>

        {noLoc && !selectedLocation && (
          <div className="absolute left-4 right-4 top-44 mr-14 z-10 bg-white rounded-2xl px-3.5 py-3"
               style={{ boxShadow: '0 6px 20px rgba(16,24,42,0.12), 0 0 0 1px rgba(0,0,0,0.04)' }}>
            <div className="flex items-start justify-between gap-2">
              <p className="text-[13px] font-semibold text-washio-navy leading-snug">{t.noLocTitle}</p>
              <button onClick={() => setNoLoc(null)} aria-label="close" className="shrink-0 -mt-0.5 text-gray-400"><X size={16} /></button>
            </div>
            <p className="text-[12px] text-gray-500 mt-0.5">{noLoc === 'denied' ? t.noLocDenied : t.noLocPick}</p>
            <div className="flex flex-wrap gap-1.5 mt-2">
              {REGION_CHIPS.map(r => (
                <button key={r.key} onClick={() => pickRegion(r)}
                        className="px-2.5 py-1 rounded-full border border-washio-border text-[12px] font-medium text-washio-navy active:bg-washio-cyan/10">
                  {locale === 'en' ? r.en : r.el}
                </button>
              ))}
            </div>
          </div>
        )}

        <div ref={mapRef} className="w-full h-full" />

        {!mapLoaded && (
          // Ελαφρύ placeholder (χρώμα χάρτη) — οι κάρτες των πλυντηρίων φαίνονται ήδη από κάτω, πριν φορτώσει το Google Maps.
          <div className="absolute inset-0 flex items-start justify-center pt-56" style={{ background: 'linear-gradient(180deg,#EEF3F6 0%,#E6EEF2 100%)' }}>
            <div className="bg-white/90 rounded-full px-3 py-1.5 shadow-sm"><WashioLoader label={t.loadingMap} /></div>
          </div>
        )}

        {/* Bottom Sheet — fixed ώστε να κάθεται ΠΑΝΤΑ ακριβώς πάνω από το nav
            (με absolute μέσα σε 100dvh ξεκολλούσε σε Safari και άφηνε χάρτη από κάτω). */}
        <div className="fixed left-0 right-0 z-20 md:left-1/2 md:right-auto md:-translate-x-1/2 md:w-full md:max-w-lg" style={{ bottom: 'calc(74px + env(safe-area-inset-bottom))' }}>

          {/* Collapsed peek — list of locations */}
          {/* Ανοιχτή λίστα — όλα τα πλυντήρια κάθετα (swipe up στη μαζεμένη λίστα). */}
          {!selectedLocation && listExpanded && filteredLocations.length > 0 && (
            <div ref={listSwipe.ref} {...listSwipe.handlers}
                 className="rounded-t-[26px] pt-2.5 border-t border-washio-border flex flex-col"
                 style={{ height: 'calc(100dvh - 74px - env(safe-area-inset-bottom) - 150px)', background: 'linear-gradient(180deg, #EAF8FB 0%, #FFFFFF 70px)', boxShadow: '0 -10px 30px rgba(16,24,42,0.14)' }}>
              <button onClick={() => setListExpanded(false)} aria-label="close" className="w-full pb-2.5 shrink-0">
                <div className="w-10 h-1 rounded-full bg-washio-cyan/30 mx-auto" />
              </button>
              <div className="flex justify-between items-center px-5 pb-2.5 shrink-0">
                <p className="text-[15px] font-bold tracking-tight text-washio-navy">{t.allWashers} · {filteredLocations.length}</p>
                <button onClick={() => setListExpanded(false)} className="w-8 h-8 rounded-full bg-white border border-washio-border text-gray-500 flex items-center justify-center">
                  <ChevronDown size={16} />
                </button>
              </div>
              <div className="flex-1 overflow-y-auto overscroll-contain px-4 pt-2.5 pb-4 space-y-3.5">  {/* pt: να μην κόβεται το badge «ΠΡΟΣΦΟΡΑ» (-top-2) της 1ης κάρτας */}
                {[...filteredLocations]
                  .sort((a, b) => (locPromoNow(b.id) ? 1 : 0) - (locPromoNow(a.id) ? 1 : 0) || (a.hasAvailability ? 0 : a.laterSlot ? 1 : 2) - (b.hasAvailability ? 0 : b.laterSlot ? 1 : 2))
                  .map(loc => {
                    const r = ratingByLocRef.current[loc.id]
                    const from = fromPrice(loc.id) // χωρίς όχημα = τιμή ΙΧ (πριν: καμία τιμή μέχρι να διαλέξει όχημα)
                    const open = !!loc.hasAvailability || !!loc.laterSlot
                    const lp = locPromoNow(loc.id)
                    return (
                      <button
                        key={loc.id}
                        onClick={() => selectLocation(loc, 'list')}
                        className={`relative w-full bg-white rounded-[18px] p-2.5 flex items-center gap-3 text-left active:scale-[0.99] transition-transform ${lp ? 'border-2 border-[#C9A227]' : 'border border-washio-border'}`}
                        style={{ boxShadow: lp ? '0 6px 18px rgba(201,162,39,0.25)' : '0 4px 14px rgba(16,24,42,0.06)' }}
                      >
                        {lp && (
                          <span className="absolute -top-2 right-3 px-2 py-0.5 rounded-full text-[10px] font-bold text-white tracking-wide" style={{ background: 'linear-gradient(135deg,#D4AF37,#B8901F)' }}>
                            ★ {locale === 'en' ? 'OFFER' : 'ΠΡΟΣΦΟΡΑ'} · {promoTag(lp)}
                          </span>
                        )}
                        <div className="w-[72px] h-[72px] rounded-[14px] overflow-hidden shrink-0 bg-washio-cyan/15 flex items-center justify-center">
                          {loc.photos && loc.photos.length > 0 ? (
                            // eslint-disable-next-line @next/next/no-img-element
                            <img src={loc.photos[0]} alt="" loading="lazy" decoding="async" className={`w-full h-full object-cover ${open ? '' : 'grayscale opacity-70'}`} />
                          ) : (
                            <span className="text-washio-navy text-[20px] font-semibold">{loc.name?.charAt(0)}</span>
                          )}
                        </div>
                        <div className="flex-1 min-w-0 flex flex-col gap-1">
                          <div className="flex items-start justify-between gap-2">
                            <p className="text-[14px] font-semibold tracking-tight text-washio-navy leading-tight truncate">{loc.name}</p>
                            <span className="shrink-0 inline-flex items-center gap-0.5 text-[12px] font-semibold text-washio-navy">
                              <Star size={12} className={r && r.count > 0 ? 'text-amber-400 fill-amber-400' : 'text-gray-300'} />
                              {r && r.count > 0 ? <>{r.avg.toFixed(1)}<span className="font-normal text-gray-400">({r.count})</span></> : <span className="font-normal text-gray-400">{t.newRating}</span>}
                            </span>
                          </div>
                          <div className="flex items-center gap-1.5 min-w-0 text-[12px] text-gray-500">
                            <span className="truncate">{loc.city}</span>
                            {loc.distance !== undefined && (<><span className="w-[3px] h-[3px] rounded-full bg-gray-300 shrink-0" /><span className="shrink-0">{formatDistance(loc.distance, locale)}</span></>)}
                          </div>
                          <div className="flex items-center justify-between gap-2">
                            {loc.hasAvailability ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-washio-success-bg text-[11px] font-semibold text-green-700">
                                <span className="w-1.5 h-1.5 rounded-full bg-washio-success" />{timing === 'now' ? `${t.today} ${loc.nextSlot || ''}` : (loc.nextSlot || '')}
                              </span>
                            ) : loc.laterSlot ? (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] font-semibold text-gray-600">
                                <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />{t.today} {loc.laterSlot}
                              </span>
                            ) : (
                              <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] font-semibold text-gray-500">
                                <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />{timing === 'now' ? t.closedToday : t.closedChip}
                              </span>
                            )}
                            {from !== null && (
                              <span className="text-[12px] text-gray-500 shrink-0">{t.fromPrice} <span className="text-[14px] font-bold text-washio-navy">{eur(from)} €</span></span>
                            )}
                          </div>
                        </div>
                      </button>
                    )
                  })}
              </div>
            </div>
          )}

          {/* Collapsed peek — list of locations */}
          {!selectedLocation && !listExpanded && filteredLocations.length > 0 && (
            <div {...peekSwipe} className="rounded-t-[26px] pt-2.5 border-t border-washio-border"
                 style={{ background: 'linear-gradient(180deg, #EAF8FB 0%, #FFFFFF 70px)', boxShadow: '0 -10px 30px rgba(16,24,42,0.10)' }}>
              {/* Swipe up οπουδήποτε (ή tap στη λαβή / «Λίστα») → όλα τα πλυντήρια. Το οριζόντιο scroll των καρτών μένει. */}
              <button onClick={openList} aria-label={t.allWashers} className="w-full pb-2.5 -mt-2.5 pt-2.5">
                <div className="w-10 h-1 rounded-full bg-washio-cyan/30 mx-auto" />
              </button>
              {/* Header */}
              <div className="flex justify-between items-center px-5 pb-2.5">
                {availableCount > 0 ? (
                  <p className="flex items-center gap-2 text-[14px] font-bold tracking-tight text-washio-navy">
                    <span className="w-2 h-2 rounded-full bg-washio-success" />
                    {timing === 'later' && selectedTime
                      ? `${availableCount} ${t.availAt} ${selectedTime}`
                      : `${availableCount} ${availableCount === 1 ? t.availNowOne : t.availNow}`}
                    {unavailableCount > 0 && (
                      <span className="font-medium text-gray-400">· {unavailableCount} {t.closedCount}</span>
                    )}
                  </p>
                ) : (
                  <p className="flex items-center gap-2 text-[14px] font-bold tracking-tight text-washio-navy">
                    <span className="w-2 h-2 rounded-full bg-gray-300" />
                    {t.allClosedNow}
                  </p>
                )}
                <button onClick={openList} className="shrink-0 inline-flex items-center gap-0.5 text-[12px] font-semibold text-washio-cyan-dark">
                  {t.seeList} <ChevronRight size={14} />
                </button>
              </div>

              {/* Horizontal compact cards */}
              <div className="flex gap-2.5 overflow-x-auto scrollbar-hide px-4 pb-3">
                {filteredLocations.map(loc => (
                  <button
                    key={loc.id}
                    onClick={() => selectLocation(loc)}
                    className="shrink-0 w-[236px] bg-white rounded-[18px] p-2.5 border border-washio-border flex items-center gap-2.5 text-left active:scale-[0.98] transition-transform"
                    style={{ boxShadow: '0 4px 14px rgba(16,24,42,0.06)' }}
                  >
                    <div className="w-12 h-12 rounded-[12px] overflow-hidden shrink-0 bg-washio-cyan/15 flex items-center justify-center">
                      {loc.photos && loc.photos.length > 0 ? (
                        // eslint-disable-next-line @next/next/no-img-element
                        <img src={loc.photos[0]} alt="" loading="lazy" decoding="async" className={`w-full h-full object-cover ${loc.hasAvailability ? '' : 'grayscale opacity-70'}`} />
                      ) : (
                        <span className="text-washio-navy text-[16px] font-semibold">{loc.name?.charAt(0)}</span>
                      )}
                    </div>
                    <div className="flex-1 min-w-0 flex flex-col gap-1">
                      {(() => {
                        const r = ratingByLocRef.current[loc.id]
                        return (
                          <div className="flex items-start justify-between gap-1.5">
                            <p className="text-[13px] font-semibold tracking-tight text-washio-navy leading-tight truncate">{loc.name}</p>
                            {r && r.count > 0 && (
                              <span className="shrink-0 inline-flex items-center gap-0.5 text-[11px] font-semibold text-washio-navy">
                                <Star size={11} className="text-amber-400 fill-amber-400" />{r.avg.toFixed(1)}
                              </span>
                            )}
                          </div>
                        )
                      })()}
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-[11px] text-gray-500 truncate">{loc.city}</span>
                        {loc.distance !== undefined && (
                          <>
                            <span className="w-[3px] h-[3px] rounded-full bg-gray-300 shrink-0" />
                            <span className="text-[11px] text-gray-500 shrink-0">{formatDistance(loc.distance, locale)}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center justify-between gap-1.5">
                      {loc.hasAvailability ? (
                        timing === 'now' && loc.nextSlot ? (
                          <span className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-washio-success-bg text-[11px] font-semibold text-green-700">
                            <span className="w-1.5 h-1.5 rounded-full bg-washio-success" />{loc.nextSlot}
                          </span>
                        ) : <span />
                      ) : (
                        <span className="self-start inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-gray-100 text-[11px] font-semibold text-gray-500">
                          <span className="w-1.5 h-1.5 rounded-full bg-gray-400" />
                          {loc.laterSlot ? `${t.today} ${loc.laterSlot}` : t.closedChip}
                        </span>
                      )}
                      {(() => { const f = fromPrice(loc.id); return f !== null ? (
                        <span className="shrink-0 text-[11px] text-gray-500">{t.fromPrice} <span className="text-[13px] font-bold text-washio-navy">{eur(f)}€</span></span>
                      ) : null })()}
                      </div>
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* Selected location — booking flow */}
          {selectedLocation && (
            <div ref={sheetSwipe.ref} {...sheetSwipe.handlers}
                 className="rounded-t-[26px] px-5 pt-2.5 pb-5 border-t border-washio-border"
                 style={{ background: 'linear-gradient(180deg, #EAF8FB 0%, #FFFFFF 90px)', boxShadow: '0 -10px 30px rgba(16,24,42,0.12)' }}>
              {/* Λαβή — swipe προς τα κάτω κλείνει το πλυντήριο και ανοίγει ο χάρτης. */}
              <div className="-mt-2.5 pt-2.5 pb-3.5 -mx-5 cursor-grab">
                <div className="w-10 h-1 bg-washio-cyan/30 rounded-full mx-auto" />
              </div>

              {/* Γραμμή 1: όνομα/απόσταση · κριτικές + κλείσιμο */}
              <div className="flex items-start justify-between gap-3 mb-3">
                <div className="min-w-0">
                  <p className="text-[17px] font-bold tracking-tight text-washio-navy truncate">{selectedLocation.name}</p>
                  {selectedLocation.distance !== undefined && (
                    <p className="text-xs text-gray-500 mt-0.5 truncate">{formatDistance(selectedLocation.distance, locale)} · {selectedLocation.city}</p>
                  )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  {selectedRating && (
                    <button
                      onClick={() => router.push(`/locations/${selectedLocation.slug}/reviews`)}
                      className="flex items-center gap-1 bg-white border border-washio-border rounded-full px-2.5 py-1"
                      style={{ boxShadow: '0 2px 8px rgba(16,24,42,0.05)' }}
                    >
                      <Star size={13} className="text-washio-cyan-dark fill-washio-cyan-dark" />
                      <span className="text-[13px] font-semibold text-washio-navy">
                        {selectedRating.count === 0 ? t.newRating : `${selectedRating.avg.toFixed(1)} (${selectedRating.count})`}
                      </span>
                    </button>
                  )}
                  <button onClick={() => toggleFav(selectedLocation.id)} aria-label={favIds.has(selectedLocation.id) ? 'Αφαίρεση από αγαπημένα' : 'Προσθήκη στα αγαπημένα'}
                    className="w-8 h-8 rounded-full bg-white border border-washio-border flex items-center justify-center">
                    <Heart size={16} className={favIds.has(selectedLocation.id) ? 'text-[#E5484D] fill-[#E5484D]' : 'text-gray-500'} />
                  </button>
                  <button onClick={() => setSelectedLocation(null)} className="w-8 h-8 rounded-full bg-white border border-washio-border text-gray-500 flex items-center justify-center">
                    <X size={16} />
                  </button>
                </div>
              </div>

              {/* Τούνελ (lib/packs): χωρίς ραντεβού → μεμονωμένο πλύσιμο + πακέτα, χωρίς ώρες. */}
              {packLocIds.has(selectedLocation.id) && (() => {
                // Υπηρεσίες με ραντεβού (βιολογικός, γυάλισμα…) = όσες ΔΕΝ έχουν πακέτο και έχουν τιμή.
                const appt = locationServices.filter(s => !packSvcIds.has(s.id) && (s.is_range || Number(s.price) > 0))
                const names = [...new Set(appt.map(s => /βιολογ/i.test(s.name) ? (locale === 'en' ? 'Deep clean' : 'Βιολογικός') : translateCatalogName(s.name, locale)))].slice(0, 2).join(', ')
                return (
                  <>
                    <div className="flex items-center justify-between gap-3 mb-3">
                      <span className="inline-flex items-center gap-1.5 rounded-full px-3 py-1.5 text-[12px] font-semibold text-white" style={{ background: '#10182A' }}>
                        <Clock size={13} className="text-white/70" /> {locale === 'en' ? 'Tunnel · no appointment' : 'Τούνελ · χωρίς ραντεβού'}
                      </span>
                      {tunnelTab === 'now' && selectedLocation.photos && selectedLocation.photos.length > 0 && (
                        <button onClick={() => router.push(`/locations/${selectedLocation.slug}`)} aria-label={selectedLocation.name}
                          className="w-[96px] h-[56px] rounded-xl overflow-hidden border-2 border-white shrink-0 active:opacity-80" style={{ boxShadow: '0 6px 16px rgba(16,24,42,0.12)' }}>
                          {/* eslint-disable-next-line @next/next/no-img-element */}
                          <img src={selectedLocation.photos[0]} alt={selectedLocation.name} decoding="async" className="w-full h-full object-cover" />
                        </button>
                      )}
                    </div>
                    {appt.length > 0 && (
                      <div className="grid grid-cols-2 gap-1 p-1 mb-3 rounded-[14px] bg-gray-100">
                        {([['now', locale === 'en' ? 'Wash now' : 'Πλύσιμο τώρα', locale === 'en' ? 'no appointment' : 'χωρίς ραντεβού'],
                           ['appt', names || (locale === 'en' ? 'Other services' : 'Άλλες υπηρεσίες'), locale === 'en' ? 'by appointment' : 'με ραντεβού']] as const).map(([k, title, sub]) => (
                          <button key={k} onClick={() => { setTunnelTab(k); setSelectedService(null); setSelectedSlot(null) }}
                            className={`rounded-[11px] py-2 px-2 text-center transition-all ${tunnelTab === k ? 'bg-white shadow-[0_2px_8px_rgba(16,24,42,0.10)]' : ''}`}>
                            <span className={`block text-[13px] font-semibold truncate ${tunnelTab === k ? 'text-washio-navy' : 'text-gray-500'}`}>{title}</span>
                            <span className="block text-[10.5px] text-gray-400">{sub}</span>
                          </button>
                        ))}
                      </div>
                    )}
                  </>
                )
              })()}
              {packLocIds.has(selectedLocation.id) && tunnelTab === 'now' ? (
                <TunnelPacks locationId={selectedLocation.id} locale={locale} />
              ) : (<>
              {/* Γραμμή 2: τύπος οχήματος · φωτογραφία (ίδια γραμμή, ίδιο ύψος) */}
              <div className="flex items-center justify-between gap-3 mb-3">
                {/* key = πλυντήριο → σε κάθε νέο πάτημα πλυντηρίου ξαναπαίζει το bounce του «Τι όχημα έχεις;» */}
                <div className="flex-1 min-w-0" key={selectedLocation?.id || 'none'}>
                  <VehicleSelector ref={carPickerRef} choice={carChoice} big={!carChoice} onPick={onCarPicked} onClose={() => { pendingSvcRef.current = null }} locale={locale === 'en' ? 'en' : 'el'} />
                </div>
                {/* Διακριτική φωτογραφία — tap → σελίδα πλυντηρίου (όλες οι φωτό). */}
                {selectedLocation.photos && selectedLocation.photos.length > 0 && (
                  <button
                    onClick={() => router.push(`/locations/${selectedLocation.slug}`)}
                    className="relative flex-1 min-w-[110px] max-w-[170px] h-[76px] rounded-2xl overflow-hidden border-2 border-white active:opacity-80"
                    style={{ boxShadow: '0 6px 16px rgba(16,24,42,0.12)' }}
                    aria-label={selectedLocation.name}
                  >
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={selectedLocation.photos[0]} alt={selectedLocation.name} decoding="async"
                      className="w-full h-full object-cover" />
                    {selectedLocation.photos.length > 1 && (
                      <span className="absolute bottom-1.5 right-1.5 px-1.5 rounded-md bg-black/55 text-[10px] font-semibold text-white leading-[16px]">
                        +{selectedLocation.photos.length - 1}
                      </span>
                    )}
                  </button>
                )}
              </div>

              {/* Πακέτα (πλυντήρια με ραντεβού) — ΜΙΑ γραμμή, όχι λίστα. Tap → σελίδα πακέτων (ΙΧ/SUV). */}
              {packFrom[selectedLocation.id] != null && vehicleType !== 'Μοτοσικλέτα' && (
                <button onClick={() => router.push(`/packs?l=${selectedLocation.id}&v=${vehicleType === 'SUV' ? 'suv' : 'car'}`)}
                  className="w-full flex items-center gap-2.5 mb-3 px-3 py-2.5 rounded-[14px] text-left active:scale-[0.99] transition-transform"
                  style={{ background: '#E7F6EF' }}>
                  <span className="text-[15px]" aria-hidden>🎟</span>
                  <span className="flex-1 min-w-0 text-[13px] font-semibold truncate" style={{ color: '#0F7A5C' }}>
                    {locale === 'en' ? 'Wash packs' : 'Πακέτα'} {packFromName[selectedLocation.id] ? translateCatalogName(packFromName[selectedLocation.id], locale) + ' ' : ''}{locale === 'en' ? 'from' : 'από'} {packFrom[selectedLocation.id].toFixed(2).replace('.', ',')}€ {locale === 'en' ? 'per wash' : '/ πλύσιμο'}
                  </span>
                  <ChevronRight size={16} style={{ color: '#0F7A5C' }} />
                </button>
              )}

              {/* Μη διαθέσιμο τώρα → καθαρό μήνυμα + πρώτη ελεύθερη μέρα/ώρα */}
              {!selectedLocation.hasAvailability && (
                <div className="flex items-center gap-2.5 mb-3 px-3 py-2.5 rounded-[14px] bg-gray-50 border border-washio-border">
                  <span className="w-7 h-7 rounded-full bg-gray-200 flex items-center justify-center shrink-0">
                    <Clock size={14} className="text-gray-500" />
                  </span>
                  <div className="min-w-0">
                    <p className="text-[13px] font-semibold text-washio-navy leading-tight">
                      {timing === 'later' && selectedTime ? `${t.notAvailAt} ${selectedTime}` : t.closedNow}
                    </p>
                    <p className="text-[12px] text-gray-500 leading-snug mt-0.5">
                      {findingNext
                        ? t.finding
                        : sheetDate && slots.some(s => s.available)
                          ? <>{t.firstFree}: <span className="font-semibold text-washio-cyan-dark">{dayLabel(sheetDate)} {slots.find(s => s.available)?.time}</span></>
                          : t.noFree14}
                    </p>
                  </div>
                </div>
              )}

              {/* Προσφορά πλυντηρίου — χρυσή κάρτα, πάνω από τις υπηρεσίες */}
              {selectedLocation && carChoice && promos.filter(p => p.location_id === selectedLocation.id).map(p => {
                const s = visibleServices.find(x => x.id === p.service_id)
                if (!s) return null
                const lp = Number(listPriceFor(s)) || 0
                const np = applyPromo(lp, p)
                const [, em, ed] = p.ends_on.split('-')
                const MON = locale === 'en' ? ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'] : ['Ιαν','Φεβ','Μαρ','Απρ','Μαΐ','Ιουν','Ιουλ','Αυγ','Σεπ','Οκτ','Νοε','Δεκ']
                const [, sm, sd] = p.starts_on.split('-')
                const started = p.starts_on <= getTodayValue()
                if (p.by_booking_date && !started) return null // ισχύει για κρατήσεις από starts_on → πριν δεν δείχνεται
                return (
                  <button key={p.id}
                    onClick={() => {
                      userPickedSlotRef.current = false
                      setSelectedService(s.id)
                      if (!started) pickSheetDay(p.starts_on)
                      funnel('service_select', { locationId: selectedLocation.id, meta: { src: 'promo', svc: s.name, price: lp, shown: np, disc: lp - np } })
                    }}
                    className="w-full mb-3 rounded-[16px] p-3 flex items-center gap-3 text-left"
                    style={{ background: 'linear-gradient(135deg,#FFF8E1 0%,#FCEBB6 100%)', border: '1.5px solid #C9A227', boxShadow: '0 6px 16px rgba(201,162,39,0.22)' }}>
                    <div className="w-10 h-10 rounded-full flex items-center justify-center shrink-0 text-white text-[18px]" style={{ background: 'linear-gradient(135deg,#D4AF37,#B8901F)' }}>★</div>
                    <div className="flex-1 min-w-0">
                      <p className="text-[10px] font-bold tracking-[1.2px] uppercase" style={{ color: '#8A6A0C' }}>{locale === 'en' ? 'Offer' : 'Προσφορά'} · {promoTag(p)}</p>
                      <p className="text-[14px] font-semibold text-washio-navy truncate">{translateCatalogName(s.name, locale)}</p>
                      {giftLabel(s.id, locale) && <p className="text-[12px] font-bold text-green-700">🎁 + {giftLabel(s.id, locale)}</p>}
                      <p className="text-[11px]" style={{ color: '#8A6A0C' }}>{started && p.by_booking_date ? (locale === 'en'
                        ? `book by ${t.wkd[dowOf(p.ends_on)]} ${Number(ed)} ${MON[Number(em) - 1]} (appointment can be later)`
                        : `για κρατήσεις έως ${t.wkd[dowOf(p.ends_on)]} ${Number(ed)} ${MON[Number(em) - 1]} (το ραντεβού μπορεί να είναι και μετά)`)
                        : started ? (locale === 'en' ? `until ${Number(ed)} ${MON[Number(em) - 1]}` : `έως ${Number(ed)} ${MON[Number(em) - 1]}`) : (locale === 'en' ? `${Number(sd)} ${MON[Number(sm) - 1]} – ${Number(ed)} ${MON[Number(em) - 1]}` : `${Number(sd)} ${MON[Number(sm) - 1]} – ${Number(ed)} ${MON[Number(em) - 1]}`)}</p>
                    </div>
                    <div className="text-right shrink-0">
                      {!s.is_range && lp > np && <p className="text-[12px] line-through text-gray-400 leading-none">€{eur(lp)}</p>}
                      <p className="text-[19px] font-bold leading-tight" style={{ color: '#8A6A0C' }}>€{eur(np)}{p.discount_type === 'fixed' && <span className="text-[11px] font-semibold ml-1">{locale === 'en' ? 'only' : 'μόνο'}</span>}</p>
                      <p className="text-[11px] font-semibold text-washio-navy underline">{locale === 'en' ? 'Book' : 'Κλείσε'}</p>
                    </div>
                  </button>
                )
              })}

              {/* Services */}
              {/* Πλυντήριο εκτός κουπονιού: ο πελάτης που έχει −3€ το μαθαίνει ΠΡΙΝ διαλέξει υπηρεσία. */}
              {selectedLocation && !couponAllowedAt(selectedLocation.id) && coupon.ready && coupon.credit > 0 && (
                <p className="text-[11px] font-semibold text-amber-700 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5 mb-2">{locale === 'en' ? NO_COUPON_NOTICE.en : NO_COUPON_NOTICE.el}</p>
              )}
              {carChoice && selectedLocation && couponAllowedAt(selectedLocation.id) && <AppCouponHint show={coupon.ready && coupon.credit > 0} src="map" locale={locale} />}
              {carChoice && visibleServices.some(s => discFor(s) > 0) && (
                <p className="text-[11px] font-semibold text-washio-cyan-dark mb-1.5">{coupon.guest ? t.couponGuest : t.couponUser}{!coupon.guest && (() => { const ex = couponExpiryLabel(coupon.expiresAt, locale); return ex ? <span className={ex.urgent ? 'text-red-600' : ''}> · {ex.text}</span> : null })()}</p>
              )}
              {/* Χωρίς όχημα → καμία υπηρεσία (πρώτα «Τι όχημα έχεις;») */}
              {/* Πάντα ορατές οι 4 πρώτες (Μέσα, Έξω, Μέσα & Έξω, Βιολογικός — compareServices).
                  Περισσότερες (>4) → οι υπόλοιπες με οριζόντιο scroll (snap) δεξιά. */}
              {carChoice && <div className="relative">
              <div key={`svc-${selectedLocation.id}`} className={visibleServices.length > 4 ? 'flex gap-2 mb-3 overflow-x-auto scrollbar-hide snap-x snap-mandatory -mx-5 px-5 scroll-px-5 overscroll-x-contain' : 'flex gap-2 mb-3'} style={visibleServices.length > 4 ? { WebkitOverflowScrolling: 'touch' } : undefined}
                onScroll={visibleServices.length > 4 ? (e => { const el = e.currentTarget; setSvcAtEnd(el.scrollLeft + el.clientWidth >= el.scrollWidth - 8) }) : undefined}>
                {visibleServices.map(s => {
                  const price = priceLabel(s)
                  const base = Number(listPriceFor(s)) || 0
                  const disc = discFor(s)
                  const isSelected = selectedService === s.id
                  return (
                    <button key={s.id} onClick={() => { if (!carChoice) { pendingSvcRef.current = s.id; carPickerRef.current?.open(); return } userPickedSlotRef.current = false; setSelectedService(s.id); funnel('service_select', { locationId: selectedLocation?.id, meta: { src: 'map', svc: s.name, price: base, shown: base - disc, disc, range: !!s.is_range, guest: coupon.guest } }) }}
                      className={`${visibleServices.length > 4 ? 'shrink-0 w-[calc(25%-6px)] min-w-[80px] snap-start px-1' : 'flex-1 min-w-0 px-1'} py-2.5 rounded-[14px] border text-center transition-all ${
                        isSelected ? 'border-washio-navy' : 'bg-white border-washio-border'
                      }`}
                      style={isSelected ? { background: 'linear-gradient(135deg, #16233A 0%, #10182A 100%)', boxShadow: '0 6px 16px rgba(16,24,42,0.20)' } : undefined}>
                      <p className={`text-xs font-semibold ${isSelected ? 'text-white' : 'text-washio-navy'}`}>{translateCatalogName(s.name, locale)}</p>
                      {giftLabel(s.id, locale) && <p className={`text-[10px] font-bold leading-tight ${isSelected ? 'text-green-300' : 'text-green-700'}`}>🎁 + {giftShort(s.id, locale)}</p>}
                      {!carChoice ? (
                        <p className="text-[11px] mt-0.5 font-medium text-washio-cyan-dark">{locale === 'en' ? 'see price' : 'δες τιμή'}</p>
                      ) : s.is_range && promoForSvc(s) ? (
                        <p className="text-xs mt-0.5 font-semibold">
                          <span className={isSelected ? 'text-washio-cyan' : 'text-washio-cyan-dark'}>€{eur(Number(priceFor(s)) || 0)} {locale === 'en' ? 'only' : 'μόνο'}</span>
                        </p>
                      ) : disc > 0 ? (
                        <p className="text-xs mt-0.5 font-semibold">
                          <span className={`line-through mr-1 font-medium ${isSelected ? 'text-white/50' : 'text-gray-400'}`}>€{eur(base)}</span>
                          <span className={isSelected ? 'text-washio-cyan' : 'text-washio-cyan-dark'}>€{eur(base - disc)}</span>
                        </p>
                      ) : (
                        <p className={`text-xs mt-0.5 font-semibold ${isSelected ? 'text-washio-cyan' : 'text-gray-500'}`}>{price}</p>
                      )}
                      {/* Διάρκεια — διακριτικά (display_duration_minutes = ό,τι βλέπει ο πελάτης, αλλιώς η πραγματική). */}
                      {durLabel(s) && <p className={`text-[10px] mt-0.5 ${isSelected ? 'text-white/55' : 'text-gray-400'}`}>{durLabel(s)}</p>}
                    </button>
                  )
                })}
              </div>
              {/* Αχνό βελάκι δεξιά: υπάρχουν κι άλλες υπηρεσίες → swipe. Χάνεται όταν φτάσει στο τέλος. */}
              {visibleServices.length > 4 && !svcAtEnd && (
                <div aria-hidden className="pointer-events-none absolute top-0 bottom-3 -right-5 w-12 flex items-center justify-end pr-1.5"
                  style={{ background: 'linear-gradient(90deg, rgba(255,255,255,0) 0%, rgba(255,255,255,0.92) 70%)' }}>
                  <ChevronRight size={18} className="text-gray-400 animate-[svcNudge_1.6s_ease-in-out_3]" />
                </div>
              )}
              </div>}

              {/* Μέρες + καιρός (14 μέρες, swipe) — η «Ιδανική» με αχνό πλαίσιο */}
              {selectedService && !giftMode && (() => {
                const cur = sheetDate || activeDate
                const days = stripDays // 14 μέρες — swipe δεξιά για τις επόμενες
                const curWx = wxBy.get(cur)
                const wet = isWet(curWx)
                return (
                  <>
                    <div ref={dayStripRef} className="flex gap-1.5 overflow-x-auto scrollbar-hide overscroll-x-contain touch-pan-x -mx-5 px-5 scroll-px-5 pt-2.5 pb-1 mb-1" style={{ WebkitOverflowScrolling: 'touch' }}>
                      {days.map(ymd => {
                        const sel = ymd === cur
                        const w = wxBy.get(ymd)
                        const best = ymd === bestYmd
                        const av = dayAvail && dayAvail.key === `${selectedLocation.id}|${selectedService}` ? dayAvail.map[ymd] : undefined
                        const off = av === 'closed' || av === 'full'
                        return (
                          <button key={ymd} data-sel={sel ? '1' : undefined} onClick={() => { if (!off) pickSheetDay(ymd) }} disabled={off} aria-disabled={off}
                            className={`relative shrink-0 w-[46px] h-[62px] rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-all ${
                              off ? 'bg-gray-50 border-gray-100 text-gray-300'
                                : sel ? 'bg-washio-navy border-washio-navy text-white'
                                : best ? 'bg-cyan-50/60 border-dashed border-cyan-500/60 text-washio-navy'
                                : 'bg-white border-washio-border text-washio-navy'}`}>
                            <span className={`text-[9.5px] uppercase tracking-wide ${off ? 'text-gray-300' : sel ? 'text-white/70' : 'text-gray-400'}`}>{t.wkd[dowOf(ymd)]}</span>
                            <span className={`text-[15px] font-semibold leading-none ${off ? 'line-through' : ''}`}>{Number(ymd.slice(8, 10))}</span>
                            {off
                              ? <span className="text-[8.5px] font-semibold leading-none text-gray-400">{av === 'closed' ? (locale === 'en' ? 'closed' : 'κλειστό') : (locale === 'en' ? 'full' : 'γεμάτο')}</span>
                              : w && <span className="text-[12px] leading-none">{wxEmoji(w.kind)}</span>}
                            {best && (
                              <span className={`absolute -top-2 left-1/2 -translate-x-1/2 px-1.5 rounded-full text-[7.5px] font-bold uppercase tracking-wide whitespace-nowrap ${sel ? 'bg-white text-washio-navy' : 'bg-cyan-600 text-white'}`}>{t.bestDay}</span>
                            )}
                          </button>
                        )
                      })}
                    </div>
                    {bestYmd && wet && cur !== bestYmd && (
                      <button onClick={() => pickSheetDay(bestYmd)} className="w-full mb-2 rounded-xl px-3 py-2 flex items-center gap-2 bg-amber-50 border border-amber-200 text-left">
                        <span className="text-[15px] leading-none">{wxEmoji(curWx!.kind)}</span>
                        <span className="flex-1 text-[11.5px] text-gray-800"><b>{t.rainWarn} ({curWx!.prob}%)</b> · {t.rainTry} <b>{t.wkd[dowOf(bestYmd)]} {Number(bestYmd.slice(8, 10))}/{Number(bestYmd.slice(5, 7))}</b></span>
                        <span className="text-[11px] font-semibold text-cyan-700">{t.pick}</span>
                      </button>
                    )}
                  </>
                )
              })()}

              {/* Time slots */}
              {selectedService && !giftMode && sheetDate && sheetDate !== getTodayValue() && visibleSlots.length > 0 && (
                <p className="text-[11px] font-semibold text-gray-400 uppercase tracking-wide mb-1.5">{t.timesFor} {dayLabel(sheetDate)}</p>
              )}
              {selectedService && !giftMode && (
                <div className="flex gap-2 mb-4 overflow-x-auto scrollbar-hide pb-1">
                  {visibleSlots.length === 0 ? (
                    findingNext
                      ? <div className="flex gap-2">{[0, 1, 2, 3].map(i => <span key={i} className="w-14 h-8 rounded-xl bg-gray-100 animate-pulse" />)}</div>
                      : <p className="text-xs text-gray-500">{t.noTimes}</p>
                  ) : (
                    visibleSlots.map(slot => {
                      const isSelected = selectedSlot === slot.time
                      return (
                        <button key={slot.time} onClick={() => { userPickedSlotRef.current = true; setSelectedSlot(slot.time); funnel('slot_select', { locationId: selectedLocation?.id, meta: { src: 'map' } }) }}
                          className={`shrink-0 px-3 py-2 rounded-xl border text-xs font-semibold transition-all ${
                            isSelected
                              ? 'bg-washio-cyan border-washio-cyan text-white shadow-[0_4px_12px_rgba(25,168,199,0.30)]'
                              : 'bg-white border-washio-border text-washio-navy'
                          }`}>
                          {slot.time}
                        </button>
                      )
                    })
                  )}
                </div>
              )}

              {/* CTAs */}
              {giftMode ? (
                <div>
                  {service && !service.is_range && vehicleType !== 'Μοτοσικλέτα' ? (
                    <button
                      onClick={() => { funnel('gift_map', { locationId: selectedLocation.id, meta: { svc: service.name } }); router.push(`/gift/new?l=${selectedLocation.id}&s=${service.id}&v=${vehicleType === 'SUV' ? 'suv' : 'car'}`) }}
                      className="w-full text-white text-sm font-semibold py-3.5 rounded-[14px] flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
                      style={{ background: 'linear-gradient(135deg, #C62828 0%, #8E1B1B 100%)', boxShadow: '0 8px 20px rgba(142,27,27,0.35)' }}>
                      <span>🎁 Κάνε δώρο αυτό το πλύσιμο</span>
                      <span className="w-px h-4 bg-white/25" />
                      <span>€{eur(Number(listPriceFor(service)) || 0)}</span>
                    </button>
                  ) : (
                    <div className="w-full bg-gray-100 text-gray-500 text-sm font-medium py-3.5 rounded-[14px] flex items-center justify-center">
                      {!service ? '🎁 Διάλεξε πλύσιμο για δώρο' : 'Διάλεξε πλύσιμο με σταθερή τιμή για δώρο'}
                    </div>
                  )}
                </div>
              ) : (
              <div className="flex gap-2">
                {canBook ? (
                  <button
                    onClick={handleBookingAttempt}
                    className="flex-1 text-white text-sm font-semibold py-3.5 rounded-[14px] flex items-center justify-center gap-1.5 active:scale-[0.99] transition-transform"
                    style={{ background: 'linear-gradient(135deg, #19A8C7 0%, #078EAD 100%)', boxShadow: '0 8px 20px rgba(25,168,199,0.35)' }}>
                    <span className="whitespace-nowrap">{t.book} · {(sheetDate || activeDate) === getTodayValue() ? '' : `${dayLabel(sheetDate || activeDate)} `}{selectedSlot}</span>
                    <span className="w-px h-4 bg-white/25" />
                    {/* Ίδια τιμή με την κάρτα υπηρεσίας: με το −3€ ήδη μέσα. */}
                    <span>{service && discFor(service) > 0 ? `€${eur((Number(priceFor(service)) || 0) - discFor(service))}` : service ? priceLabel(service) : `€${selectedServicePrice}`}</span>
                  </button>
                ) : (
                  <div className="flex-1 bg-gray-100 text-gray-400 text-sm font-medium py-3.5 rounded-[14px] flex items-center justify-center">
                    {/* Λέει τι ΛΕΙΠΕΙ: υπηρεσία → ώρα (ή άλλη μέρα αν η μέρα δεν έχει ώρες). */}
                    {!selectedService ? t.pickService
                      : visibleSlots.length === 0 && !findingNext ? (locale === 'en' ? 'Pick another day' : 'Διάλεξε άλλη μέρα')
                      : t.pickTime}
                  </div>
                )}
                <button
                  onClick={() => router.push(`/locations/${selectedLocation.slug}`)}
                  className="bg-white border border-washio-cyan/40 text-washio-cyan-dark text-xs px-3 py-3.5 rounded-[14px] font-semibold">
                  {t.otherDay}
                </button>
              </div>
              )}
              </>)}
            </div>
          )}
        </div>

        {/* Bottom Nav */}
        <BottomNav flat />
      </div>

      {/* «Ειδοποίησέ με» capture — κενό κάλυψης */}

      {showWaitlist && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowWaitlist(false)} />
          <div className="relative bg-white rounded-t-3xl px-6 pt-6 pb-10 w-full max-w-md z-10 text-center max-h-[82vh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            {waitDone ? (
              <div className="py-6">
                <div className="w-12 h-12 rounded-full bg-gray-900 flex items-center justify-center mx-auto mb-4">
                  <MapPin size={22} color="white" />
                </div>
                <p className="text-[16px] font-semibold text-gray-900">{t.waitThanks}</p>
              </div>
            ) : (
              <>
                <div className="w-12 h-12 rounded-full bg-gray-100 flex items-center justify-center mx-auto mb-4">
                  <MapPin size={22} className="text-gray-900" />
                </div>
                <p className="text-[18px] font-bold tracking-tight text-gray-900">{t.waitTitle}</p>
                <p className="text-[13px] text-gray-500 leading-relaxed mt-2 mb-5 px-2">{t.waitSub}</p>

                <input
                  type="email"
                  inputMode="email"
                  value={waitEmail}
                  onChange={e => setWaitEmail(e.target.value)}
                  placeholder={t.waitEmail}
                  className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm focus:outline-none focus:border-gray-400 text-center"
                />
                <button
                  onClick={handleWaitlistSubmit}
                  disabled={waitSubmitting || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(waitEmail.trim())}
                  className="w-full bg-gray-900 text-white text-[15px] font-semibold py-3.5 rounded-xl mt-3 disabled:opacity-40"
                >
                  {waitSubmitting ? t.waitSubmitting : t.waitSubmit}
                </button>
                <button onClick={() => setShowWaitlist(false)} className="mt-3 text-[13px] font-medium text-gray-400">
                  {t.waitClose}
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Tight Slot Modal */}
      {showTightSlotModal && selectedLocation && (
        <div className="fixed inset-0 z-50 flex items-end justify-center">
          <div className="absolute inset-0 bg-black/40" onClick={() => setShowTightSlotModal(false)} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-6 pb-10 w-full max-w-md z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />

            <div className="flex items-center gap-2 mb-4">
              <div className="w-9 h-9 bg-amber-50 rounded-full flex items-center justify-center shrink-0">
                <AlertTriangle size={18} className="text-amber-500" />
              </div>
              <p className="text-base font-semibold text-gray-900">
                {t.appointmentIn} {minutesUntilSlot} {t.minutes}
              </p>
            </div>

            <a
              href={mapsUrl}
              onClick={e => { e.preventDefault(); if (selectedLocation) openDirections(selectedLocation) }}
              className="flex items-center gap-2 bg-gray-50 rounded-xl px-4 py-3 mb-4 active:bg-gray-100 transition-colors"
            >
              <MapPin size={14} className="text-gray-400 shrink-0" />
              <div>
                <p className="text-sm font-medium text-gray-900">{selectedLocation.name}</p>
                <p className="text-xs text-gray-400">{selectedLocation.address}, {selectedLocation.city}</p>
              </div>
              <ChevronRight size={14} className="text-gray-300 ml-auto shrink-0" />
            </a>

            <p className="text-sm text-gray-500 mb-6 text-center">
              {t.lateWarning}
            </p>

            <div className="flex gap-2">
              <button
                onClick={() => setShowTightSlotModal(false)}
                className="flex-1 border border-gray-200 text-gray-600 text-sm font-medium py-3 rounded-xl">
                {t.pickOtherTime}
              </button>
              <button
                onClick={() => {
                  setShowTightSlotModal(false)
                  if (pendingBookingUrl) router.push(pendingBookingUrl)
                }}
                className="flex-1 bg-gray-900 text-white text-sm font-medium py-3 rounded-xl">
                {t.understandContinue}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Schedule Bottom Sheet */}
      {showSchedule && (
        <div className="fixed inset-0 z-50 flex flex-col justify-end">
          <div className="absolute inset-0 bg-black/30" onClick={() => { setShowSchedule(false); if (!selectedTime) setTiming('now') }} />
          <div className="relative bg-white rounded-t-3xl px-5 pt-5 pb-10 z-10 max-h-[82vh] overflow-y-auto overscroll-contain">
            <div className="w-10 h-1 bg-gray-200 rounded-full mx-auto mb-5" />
            <div className="flex items-center justify-between mb-5">
              <p className="text-base font-semibold text-gray-900">{t.whenTitle}</p>
              <button onClick={() => { setShowSchedule(false); if (!selectedTime) setTiming('now') }} className="text-gray-400"><X size={18} /></button>
            </div>

            <div className="mb-4">
              <p className="text-xs text-gray-400 mb-1.5">{t.dateLabel}</p>
              <div className="flex gap-1.5 overflow-x-auto scrollbar-hide -mx-5 px-5 pt-2.5 pb-1">
                {(stripDays.includes(selectedDate) ? stripDays : [...stripDays, selectedDate]).map(ymd => {
                  const sel = ymd === selectedDate
                  const w = wxBy.get(ymd)
                  const best = ymd === bestYmd
                  const sun = dowOf(ymd) === 0
                  return (
                    <button key={ymd} onClick={() => { setSelectedDate(ymd); selectionHaptic(); funnel('date_select', { locationId: selectedLocation?.id, meta: { src: 'map', ...dayMeta(ymd, getTodayValue(), bestYmd, wxBy.get(ymd)) } }) }}
                      className={`relative shrink-0 w-[50px] ${w ? 'h-[76px]' : 'h-[64px]'} rounded-xl border flex flex-col items-center justify-center gap-0.5 transition-all ${
                        sel ? 'bg-gray-900 border-gray-900 text-white'
                          : best ? 'bg-cyan-50/60 border-dashed border-cyan-500/60 text-gray-900'
                          : sun ? 'bg-gray-50 border-gray-200 text-gray-400'
                          : 'bg-white border-gray-200 text-gray-900'}`}>
                      <span className={`text-[10px] uppercase tracking-wide ${sel ? 'text-white/70' : 'text-gray-400'}`}>{t.wkd[dowOf(ymd)]}</span>
                      <span className="text-[17px] font-semibold leading-none">{Number(ymd.slice(8, 10))}</span>
                      {w && <span className="text-[12px] leading-none mt-0.5">{wxEmoji(w.kind)}</span>}
                      {best && (
                        <span className={`absolute -top-2 left-1/2 -translate-x-1/2 px-1.5 rounded-full text-[8px] font-bold uppercase tracking-wide whitespace-nowrap ${sel ? 'bg-white text-gray-900' : 'bg-cyan-600 text-white'}`}>{t.bestDay}</span>
                      )}
                    </button>
                  )
                })}
                {/* Πιο μακρινή ημερομηνία: ημερολόγιο συσκευής */}
                <div className="relative shrink-0 w-[50px] h-[64px] rounded-xl border border-gray-200 bg-gray-50 flex flex-col items-center justify-center gap-1 text-gray-500">
                  <input type="date" value={selectedDate} onChange={e => e.target.value && setSelectedDate(e.target.value)}
                    min={getTodayValue()} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer z-10" />
                  <Calendar size={15} />
                  <span className="text-[10px]">{t.moreDates}</span>
                </div>
              </div>
              {bestYmd && (() => {
                const lbl = `${t.wkd[dowOf(bestYmd)]} ${Number(bestYmd.slice(8, 10))}/${Number(bestYmd.slice(5, 7))}`
                const wet = isWet(selWx)
                return (
                  <div className={`mt-2.5 rounded-xl px-3 py-2.5 flex items-center gap-2.5 ${wet ? 'bg-amber-50 border border-amber-200' : 'bg-cyan-50/60 border border-cyan-500/20'}`}>
                    <span className="text-[17px] leading-none">{wet ? wxEmoji(selWx!.kind) : '☀️'}</span>
                    <p className="flex-1 text-[12px] leading-snug text-gray-800">
                      {wet ? <><b>{t.rainWarn} ({selWx!.prob}%)</b> · {t.rainTry} <b>{lbl}</b></> : <><b>{t.bestHint}: {lbl}</b> · {t.bestWhy}</>}
                    </p>
                    {selectedDate !== bestYmd && (
                      <button onClick={() => { setSelectedDate(bestYmd); selectionHaptic(); funnel('date_select', { locationId: selectedLocation?.id, meta: { src: 'map_hint', ...dayMeta(bestYmd, getTodayValue(), bestYmd, wxBy.get(bestYmd)) } }) }} className="shrink-0 text-[11px] font-semibold text-cyan-700 border border-cyan-600/40 rounded-full px-2.5 py-1">{t.pick}</button>
                    )}
                  </div>
                )
              })()}
            </div>

            <div className="mb-5" ref={timePickerRef}>
              <p className="text-xs text-gray-400 mb-1.5">{t.timeLabel}</p>
              <button onClick={() => setShowTimePicker(!showTimePicker)}
                className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm flex items-center justify-between bg-gray-50">
                <span className={selectedTime ? 'text-gray-900' : 'text-gray-400'}>
                  {selectedTime || t.pickTime}
                </span>
                <ChevronDown size={14} className="text-gray-400" />
              </button>
              {showTimePicker && (
                <div className="mt-1 border border-gray-200 rounded-xl bg-white shadow-md max-h-44 overflow-y-auto">
                  {getTimeSlots().map(slot => {
                    // Αν η επιλεγμένη μέρα είναι σήμερα, οι ώρες που πέρασαν δεν
                    // κλείνονται — δείξ' τες ανενεργές με ένδειξη «πέρασε».
                    const isTodaySel = selectedDate === getTodayValue()
                    const past = isTodaySel && getMinutesUntilSlot(slot) <= 0
                    return (
                      <button key={slot} disabled={past}
                        onClick={() => { if (past) return; setSelectedTime(slot); setShowTimePicker(false) }}
                        className={`w-full text-left px-4 py-2.5 text-sm transition-colors flex items-center justify-between ${
                          past ? 'text-gray-300 cursor-not-allowed'
                            : selectedTime === slot ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-50'
                        }`}>
                        <span>{slot}</span>
                        {past && <span className="text-[10px] uppercase tracking-wide">{t.passed}</span>}
                      </button>
                    )
                  })}
                </div>
              )}
            </div>

            <button onClick={handleApplySchedule} disabled={!selectedDate || !selectedTime}
              className="w-full bg-gray-900 text-white text-sm font-medium py-3.5 rounded-xl disabled:opacity-40">
              {t.apply}
            </button>
          </div>
        </div>
      )}
    </main>
  )
}

const LOCS_CACHE_KEY = 'washio_map_locs_v1'

// Μέτρηση πλάτους ονόματος πινέζας (ίδια γραμματοσειρά με το SVG: 11px / 600).
let _labelCtx: CanvasRenderingContext2D | null = null
function labelTextWidth(text: string): number {
  try {
    if (!_labelCtx) _labelCtx = document.createElement('canvas').getContext('2d')
    if (_labelCtx) {
      _labelCtx.font = '600 11px -apple-system, BlinkMacSystemFont, Helvetica, Arial, sans-serif'
      return _labelCtx.measureText(text).width
    }
  } catch { /* fallback */ }
  return text.length * 6.4
}

export default function MapPage() {
  return (
    <Suspense fallback={<div className="min-h-screen bg-white flex flex-col items-center"><div className="w-full max-w-md h-screen flex items-center justify-center"><WashioLoader /></div></div>}>
      <MapPageContent />
    </Suspense>
  )
}