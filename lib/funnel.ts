// Καταγραφή βημάτων της διαδρομής κράτησης → /api/funnel (μία φορά ανά βήμα/πλυντήριο ανά συνεδρία).
// Σκοπός: να δούμε σε ποιο βήμα φεύγουν όσοι ανοίγουν τον χάρτη και δεν κλείνουν.
import { isInternalDevice } from '@/lib/internal'

export type FunnelStep =
  | 'map_open' | 'washer_open' | 'washer_page' | 'no_slots' | 'service_select' | 'slot_select'
  | 'book_click' | 'login_wall' | 'booking_page' | 'pay_click' | 'booked' | 'date_select'
  // Μετά την κράτηση: ακύρωση vs αλλαγή ώρας.
  | 'cancel_open' | 'cancel_save_click' | 'rescheduled' | 'cancelled'
  // Χάρτης: άνοιξε τη λίστα όλων των πλυντηρίων (swipe up).
  | 'list_open' | 'map_region' | 'map_noloc'
  // «Ποιο αμάξι έχεις;»: μοντέλο που δεν υπάρχει στη λίστα (lib/car-models) → να προστεθεί.
  | 'car_model_unknown'
  // «Τι όχημα έχεις;»: άνοιξε / διάλεξε / έκλεισε χωρίς επιλογή
  | 'car_picker_open' | 'car_picked' | 'car_picker_close'
  // Banner cookies: τι διάλεξε (χωρίς προσωπικά στοιχεία) → πόσοι επιτρέπουν μέτρηση Meta
  | 'consent_all' | 'consent_reject' | 'consent_custom'
  // Βαθμολογία εφαρμογής: native παράθυρο Apple/Google ζητήθηκε · ή άνοιξε το store (web / fallback)
  | 'app_review_prompt' | 'app_review_store' | 'app_coupon_cta' | 'guest_push_prompt' | 'guest_push_yes' | 'guest_push_no' | 'checkout_blocked' | 'app_coupon_screen' | 'app_coupon_skip' | 'calendar_open' | 'calendar_add' | 'wallet_add' | 'push_btn_view' | 'push_btn_yes' | 'push_btn_ok' | 'push_btn_denied' | 'push_btn_app' | 'pack_view' | 'pack_buy_click' | 'pack_use' | 'pack_upsell_click'
  // Δώρο πλυσίματος: σελίδα δώρου → χάρτης (δώρο) → φόρμα → πληρωμή → πληρώθηκε · φίλος: άνοιξε link → άνοιξε κουτί → παρέλαβε
  | 'washer_leave' | 'co_view' | 'co_phone_focus' | 'co_phone_ok' | 'co_phone_bad' | 'co_email_focus' | 'co_email_ok' | 'co_email_exists' | 'co_model_focus' | 'co_vehicle_change' | 'co_ready' | 'co_leave' | 'phone_code_open' | 'phone_code_ok' | 'gift_view' | 'gift_open_pick' | 'gift_map' | 'gift_form' | 'gift_pay_open' | 'gift_paid' | 'gift_open' | 'gift_unwrap' | 'gift_claimed'

function storageId(store: 'local' | 'session', key: string): string {
  try {
    const s = store === 'local' ? localStorage : sessionStorage
    let id = s.getItem(key)
    if (!id) {
      id = (crypto?.randomUUID?.() || `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`).slice(0, 40)
      s.setItem(key, id)
    }
    return id
  } catch { return '' }
}

export function funnel(step: FunnelStep, opts: { locationId?: string | null; meta?: Record<string, unknown>; once?: boolean } = {}): void {
  if (typeof window === 'undefined') return
  if (isInternalDevice()) return
  const loc = opts.locationId || ''
  if (opts.once !== false) {
    try {
      const k = `fx_${step}_${loc}`
      if (sessionStorage.getItem(k)) return
      sessionStorage.setItem(k, '1')
    } catch { /* ignore */ }
  }
  const cap = (window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor
  try {
    fetch('/api/funnel', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        step,
        sessionId: storageId('session', 'ws_sid'),
        deviceId: storageId('local', 'ws_did'),
        locationId: loc || null,
        meta: opts.meta || null,
        native: !!cap?.isNativePlatform?.(),
      }),
      keepalive: true,
    }).catch(() => {})
  } catch { /* ignore */ }
}
