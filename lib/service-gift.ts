// Δώρο που συνοδεύει μια υπηρεσία (π.χ. Kristos: βιολογικός €50 + ΔΩΡΟ πλύσιμο Μέσα & Έξω).
// Εμφανίζεται σε χάρτη, σελίδα πλυντηρίου, checkout και γράφεται στην κράτηση ως πρόσθετο €0
// (το βλέπει το πλυντήριο στο dashboard / στο σκανάρισμα). Ισχύει για ΚΡΑΤΗΣΕΙΣ έως και `until` (ώρα Αθήνας).
export const SERVICE_GIFT: Record<string, { el: string; en: string; short: { el: string; en: string }; lines: string[]; until: string }> = {
  '49ec7bcc-4044-47a5-b912-f6004d4414cd': { // Kristos · Βιολογικός
    el: 'Δώρο πλύσιμο Μέσα & Έξω + αρωματικό', en: 'Free inside & outside wash + air freshener',
    short: { el: 'δώρο πλύσιμο + αρωματικό', en: 'free wash + freshener' },
    lines: ['ΔΩΡΟ: Πλύσιμο Μέσα & Έξω', 'ΔΩΡΟ: Αρωματικό'], until: '2026-12-27',
  },
}

const athensToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())

export function giftFor(serviceId: string | null | undefined, today: string = athensToday()) {
  const g = serviceId ? SERVICE_GIFT[serviceId] : undefined
  return g && today <= g.until ? g : null
}
export function giftLabel(serviceId: string | null | undefined, locale: string): string {
  const g = giftFor(serviceId)
  return g ? (locale === 'en' ? g.en : g.el) : ''
}
export function giftShort(serviceId: string | null | undefined, locale: string): string {
  const g = giftFor(serviceId)
  return g ? (locale === 'en' ? g.short.en : g.short.el) : ''
}
