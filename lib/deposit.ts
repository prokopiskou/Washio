// ============================================================
// Προκαταβολή (deposit) στους βιολογικούς — κόβει τα no-show (27/12/2026).
//  • Ποιοι: υπηρεσία «Βιολογικ…» με διάρκεια ≥ 60' (όχι το παιδικό κάθισμα).
//  • Ποσό: 10% της τιμής, ελάχιστο 5€ (στρογγυλό ευρώ). Σε εύρος τιμής: 10% του μέσου όρου.
//  • Πληρώνεται με κάρτα (Stripe) → bookings.stripe_payment_status = 'deposit', deposit_amount.
//  • Το υπόλοιπο πληρώνεται στο πλυντήριο. Η προκαταβολή = η προμήθεια του Washio.
//  • Ακύρωση ≥ 24 ώρες πριν → επιστροφή. Αργότερα / no-show → κρατιέται.
// ============================================================
export const DEPOSIT_PCT = 10
export const DEPOSIT_MIN = 5
export const DEPOSIT_REFUND_HOURS = 24

// ΑΠΕΝΕΡΓΟΠΟΙΗΜΕΝΟ 1/1/2027: με προκαταβολή, όσοι πατούσαν «Πληρωμή» στον βιολογικό έπεσαν 48% → 14%
// (κρατήσεις 41% → 3%). Ο βιολογικός ξανά με «πληρωμή στο κατάστημα». Μένει ο κανόνας no-show → μόνο κάρτα.
// Για να ξανανοίξει: true. Οι ήδη πληρωμένες προκαταβολές (status 'deposit') δουλεύουν κανονικά (ακύρωση/επιστροφή/εκκαθάριση).
export const DEPOSIT_ENABLED = false

export function isDepositService(s: { name?: string | null; duration_minutes?: number | null } | null | undefined): boolean {
  if (!DEPOSIT_ENABLED || !s) return false
  return /^βιολογικ/i.test(String(s.name || '').trim()) && Number(s.duration_minutes || 0) >= 60
}

export function depositFor(amount: number): number {
  const a = Number(amount) || 0
  if (!(a > 0)) return 0
  return Math.min(a, Math.max(DEPOSIT_MIN, Math.round(a * DEPOSIT_PCT / 100)))
}

/** Βιολογικός (όχι παιδικό κάθισμα) — ανεξάρτητα από την προκαταβολή. Κουπόνι/Club εδώ ΜΟΝΟ με κάρτα (2/1/2027). */
export function isBioService(s: { name?: string | null; duration_minutes?: number | null } | null | undefined): boolean {
  if (!s) return false
  return /^βιολογικ/i.test(String(s.name || '').trim()) && Number(s.duration_minutes || 0) >= 60
}
