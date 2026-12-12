'use client'
// «Ποιο αμάξι έχεις;» — η επιλογή οχήματος του πελάτη (χάρτης / σελίδα πλυντηρίου / checkout).
// Αποθηκεύεται τοπικά (localStorage) και, για συνδεδεμένους, γεμίζει από το αποθηκευμένο όχημα.
// Τιμές ΔΕΝ φαίνονται πριν διαλέξει → δεν «ανεβαίνει» ποτέ η τιμή που είδε.
import { useEffect, useSyncExternalStore } from 'react'
import { createClient } from '@/lib/supabase/client'
import { sizeOfModel, type SizeClass } from '@/lib/car-models'

export type CarChoice =
  | { kind: 'car'; label: string; size: SizeClass; known: boolean } // known=false → δήλωσε μόνος του κατηγορία
  | { kind: 'moto'; label?: string }

const KEY = 'washio_car_choice_v1'
const EVT = 'washio-car-choice'
let cache: { raw: string | null; val: CarChoice | null } = { raw: null, val: null }

function read(): CarChoice | null {
  if (typeof window === 'undefined') return null
  let raw: string | null = null
  try { raw = localStorage.getItem(KEY) } catch { return null }
  if (raw === cache.raw) return cache.val
  let val: CarChoice | null = null
  try { val = raw ? JSON.parse(raw) as CarChoice : null } catch { val = null }
  cache = { raw, val }
  return val
}

export function setCarChoice(c: CarChoice | null) {
  try { if (c) localStorage.setItem(KEY, JSON.stringify(c)); else localStorage.removeItem(KEY) } catch { /* private mode */ }
  window.dispatchEvent(new Event(EVT))
}

/** Μοντέλο από λίστα → επιλογή με σωστή κατηγορία. */
export function choiceFromModel(label: string): CarChoice | null {
  const size = sizeOfModel(label)
  if (!size) return null
  return size === 'Μοτοσικλέτα' ? { kind: 'moto', label } : { kind: 'car', label, size, known: true }
}

const subscribe = (cb: () => void) => {
  window.addEventListener(EVT, cb); window.addEventListener('storage', cb)
  return () => { window.removeEventListener(EVT, cb); window.removeEventListener('storage', cb) }
}

// ── «Τα οχήματά μου» (garage): ΟΛΑ τα οχήματα του χρήστη (π.χ. αυτοκίνητο + μηχανή + της γυναίκας του).
// Το ενεργό = η τρέχουσα επιλογή (KEY). Εναλλαγή με ΕΝΑ πάτημα, προσθήκη χωρίς να χάνεται το προηγούμενο.
const GKEY = 'washio_garage_v1'
let gcache: { raw: string | null; val: CarChoice[] } = { raw: null, val: [] }
export const choiceKey = (c: CarChoice) => c.kind === 'moto' ? `moto:${(c.label || '').toLowerCase()}` : `car:${c.label.toLowerCase()}`

function readGarage(): CarChoice[] {
  if (typeof window === 'undefined') return gcache.val
  let raw: string | null = null
  try { raw = localStorage.getItem(GKEY) } catch { return gcache.val }
  if (raw === gcache.raw) return gcache.val
  let val: CarChoice[] = []
  try { val = raw ? (JSON.parse(raw) as CarChoice[]).filter(Boolean) : [] } catch { val = [] }
  // Μετάβαση: παλιοί χρήστες με μία επιλογή → γίνεται το πρώτο όχημα.
  // ΜΟΝΟ όταν δεν υπάρχει καθόλου λίστα (raw null). Άδεια λίστα «[]» = ο χρήστης έσβησε το τελευταίο του
  // όχημα → μένει άδεια (πριν «ξαναεμφανιζόταν» και δεν μπορούσε να το αφαιρέσει και να βάλει άλλο).
  if (!val.length && raw === null) { const c = read(); if (c) val = [c] }
  gcache = { raw, val }
  return val
}
function writeGarage(list: CarChoice[]) {
  try { localStorage.setItem(GKEY, JSON.stringify(list.slice(0, 8))) } catch { /* ignore */ }
  window.dispatchEvent(new Event(EVT))
}
/** Προσθήκη (ή ενημέρωση) στα οχήματά μου + ενεργό. */
export function addToGarage(c: CarChoice) {
  // Ξαναπρόσθεσε κάτι που είχε αφαιρέσει → βγαίνει από τη λίστα αφαιρεμένων.
  try { const k = choiceKey(c); const r = readRemoved(); if (r.includes(k)) localStorage.setItem(RKEY, JSON.stringify(r.filter(x => x !== k))) } catch { /* ignore */ }
  const list = readGarage()
  const i = list.findIndex(x => choiceKey(x) === choiceKey(c))
  // Υπάρχει ήδη → ίδια θέση (σταθερή σειρά στα κουμπιά) · νέο → στο τέλος
  writeGarage(i >= 0 ? list.map((x, k) => k === i ? c : x) : [...list, c])
  setCarChoice(c)
}
// Οχήματα που ο χρήστης αφαίρεσε: δεν ξαναμπαίνουν από τα αποθηκευμένα του λογαριασμού (vehicles) σε κάθε φόρτωση.
const RKEY = 'washio_garage_removed_v1'
function readRemoved(): string[] {
  try { return JSON.parse(localStorage.getItem(RKEY) || '[]') as string[] } catch { return [] }
}
export function removeFromGarage(c: CarChoice) {
  const k = choiceKey(c)
  const list = readGarage().filter(x => choiceKey(x) !== k)
  try { localStorage.setItem(RKEY, JSON.stringify([...new Set([...readRemoved(), k])].slice(-20))) } catch { /* ignore */ }
  // Πρώτα η ενεργή επιλογή, μετά η λίστα (αλλιώς για μια στιγμή η λίστα «ξαναγέμιζε» από την παλιά επιλογή).
  const cur = read()
  if (cur && choiceKey(cur) === k) {
    try { if (list[0]) localStorage.setItem(KEY, JSON.stringify(list[0])); else localStorage.removeItem(KEY) } catch { /* ignore */ }
  }
  writeGarage(list)
}
export function useGarage(): CarChoice[] {
  return useSyncExternalStore(subscribe, readGarage, () => gcache.val)
}

const choiceFromVehicle = (v: { type?: string; car_model?: string | null }): CarChoice | null =>
  v.type === 'Μοτοσικλέτα' ? (v.car_model ? { kind: 'moto', label: v.car_model } : { kind: 'moto' })
    : v.car_model ? (choiceFromModel(v.car_model) || { kind: 'car', label: v.car_model, size: v.type === 'SUV' ? 'SUV' : 'ΙΧ', known: false }) : null

let triedSaved = false
export function useCarChoice(): [CarChoice | null, (c: CarChoice | null) => void] {
  const choice = useSyncExternalStore(subscribe, read, () => null)
  // Συνδεδεμένος → φέρε ΟΛΑ τα αποθηκευμένα του οχήματα στα «οχήματά μου» (μία φορά ανά φόρτωση).
  useEffect(() => {
    if (triedSaved) return
    triedSaved = true
    ;(async () => {
      const sb = createClient()
      const { data: { session } } = await sb.auth.getSession()
      if (!session?.user) return
      const { data, error } = await sb.from('vehicles').select('type, car_model, is_primary').eq('user_id', session.user.id)
        .order('is_primary', { ascending: false }).order('created_at', { ascending: false }).limit(8)
      if (error || !data?.length) return
      const removed = new Set(readRemoved())
      const saved = ((data as { type?: string; car_model?: string | null }[]).map(choiceFromVehicle).filter(Boolean) as CarChoice[])
        .filter(c => !removed.has(choiceKey(c)))
      if (!saved.length) return
      const have = readGarage()
      const merged = [...have, ...saved.filter(s => !have.some(h => choiceKey(h) === choiceKey(s)))]
      if (merged.length !== have.length) writeGarage(merged)
      if (!read()) setCarChoice(merged[0])
    })().catch(() => {})
  }, [])
  // Έχει οχήματα αλλά κανένα επιλεγμένο (π.χ. ένα μόνο όχημα) → επιλέγεται αυτόματα το πρώτο.
  // Πριν: έβλεπε το όχημά του αλλά όχι επιλεγμένο, και ο χάρτης δεν έδειχνε υπηρεσίες.
  const garage = useGarage()
  // Το ίδιο αν η «επιλογή» είναι παλιό όχημα που δεν υπάρχει πια στα οχήματά του (φαινόταν κανένα επιλεγμένο).
  useEffect(() => {
    if (!garage.length) return
    if (!choice || !garage.some(g => choiceKey(g) === choiceKey(choice))) setCarChoice(garage[0])
  }, [choice, garage])
  // Κάθε επιλογή μπαίνει και στα οχήματά μου (δεν χάνεται το προηγούμενο).
  const set = (c: CarChoice | null) => { if (c) addToGarage(c); else setCarChoice(null) }
  return [choice, set]
}

/** Τύπος οχήματος για τις τιμές/κράτηση (ΙΧ / SUV / Μοτοσικλέτα). */
export const vehicleTypeOf = (c: CarChoice | null): 'ΙΧ' | 'SUV' | 'Μοτοσικλέτα' =>
  !c ? 'ΙΧ' : c.kind === 'moto' ? 'Μοτοσικλέτα' : c.size

type SvcLite = { id: string; name: string; price?: number | null; price_moto?: number | null; price_suv?: number | null; is_range?: boolean | null; price_min?: number | null; price_max?: number | null; price_min_suv?: number | null; price_max_suv?: number | null; is_active?: boolean | null }
/** Αν για τον τύπο οχήματος υπάρχει ΜΟΝΟ μία υπηρεσία (π.χ. μηχανή) → αυτή (επιλέγεται αυτόματα). */
export function soleServiceId(services: SvcLite[], vt: 'ΙΧ' | 'SUV' | 'Μοτοσικλέτα', isMoto: (name: string) => boolean): string | null {
  const ok = services.filter(s => {
    if (s.is_active === false) return false
    if (vt === 'Μοτοσικλέτα') return !s.is_range && isMoto(s.name) && Number(s.price_moto || s.price) > 0
    if (isMoto(s.name)) return false
    if (s.is_range) return Number(vt === 'SUV' ? s.price_min_suv : s.price_min) > 0 && Number(vt === 'SUV' ? s.price_max_suv : s.price_max) > 0
    return Number(vt === 'SUV' && s.price_suv ? s.price_suv : s.price) > 0
  })
  return ok.length === 1 ? ok[0].id : null
}
