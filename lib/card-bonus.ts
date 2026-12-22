// Έκπτωση ΜΟΝΟ για πληρωμή με κάρτα σε συγκεκριμένη υπηρεσία (π.χ. βιολογικός Alimos −3€).
// Ισχύει για ΚΡΑΤΗΣΕΙΣ που γίνονται έως και την ημερομηνία `until` (ώρα Αθήνας).
// Server (booking-charge) αφαιρεί το ποσό από την τιμή → η κράτηση γράφεται με την τελική τιμή.
// Client (checkout) δείχνει το −3€ στην επιλογή «Κάρτα» και στη σύνοψη.
export const CARD_BONUS: Record<string, { eur: number; until: string }> = {
  '5aa5f58e-35b3-48ed-ae8e-c5e1e3902da6': { eur: 3, until: '2026-12-13' }, // Car Wash Alimos · Βιολογικός
  '49ec7bcc-4044-47a5-b912-f6004d4414cd': { eur: 3, until: '2026-12-27' }, // Kristos · Βιολογικός (50€ → 47€ με κάρτα)
}

const athensToday = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())

export function cardBonusFor(serviceId: string | null | undefined, today: string = athensToday()): number {
  const b = serviceId ? CARD_BONUS[serviceId] : undefined
  return b && today <= b.until ? b.eur : 0
}
