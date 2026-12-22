// Πλυντήρια που ΔΕΝ δέχονται το κουπόνι −3€ (καλωσορίσματος / παραπομπής).
// Το κουπόνι το απορροφά το πλυντήριο· όποιο δεν το θέλει μπαίνει εδώ.
//  • Server (create-intent, create-cash): δεν εφαρμόζεται κουπόνι σε κράτηση εκεί — το υπόλοιπο του πελάτη μένει άθικτο.
//  • Εφαρμογή (χάρτης, σελίδα πλυντηρίου, checkout): οι τιμές φαίνονται ΧΩΡΙΣ −3€ και, αν ο πελάτης έχει κουπόνι,
//    βλέπει ειδοποίηση ότι το πλυντήριο δεν περιλαμβάνεται στην έκπτωση.
// Το Washio Club (5ο πλύσιμο στο ίδιο πλυντήριο) ΔΕΝ επηρεάζεται.
export const NO_COUPON_LOCATION_IDS = new Set<string>([
  '135fecab-7251-4e0e-b823-91740a833251', // Αύρα carwash (Νέα Φιλαδέλφεια)
  '6b38c318-0eee-494d-a5c3-03ed3d6eb240', // ΤΣΙΤΣΗΣ ΑΝΤΡΕΑΣ
  '24c5c7ea-0621-4cd6-8a65-b177d4d7f196', // Toxic car wash      ┐ ίδιος ιδιοκτήτης (ΑΦΜ 123702347)
  'c3ccf745-76e3-4614-9613-ad7f16c043ec', // Nitro wash          │ — χωρίς −3€ από 08/12/2026
  'a5526715-b8db-4034-97d5-524f073e3c0b', // Nikolaoy car wash   ┘
  '72623933-92c4-4351-b522-6d230c156464', // Auto moto (Λιοσίων 198) — χωρίς −3€ από 15/12/2026
  '8fde90b1-206c-4e6e-9dc7-364ea80ec01e', // Skyline Luxury Hand Wash (Πειραιάς) — χωρίς −3€ από 15/12/2026
  'b49fcbe5-d307-4f99-811a-6c07d60a677e', // Mr Car Wash Γαλάτσι (Πρωτοπαπαδάκη 81) — χωρίς −3€ από 21/12/2026
  'f951d046-f050-45c3-aa68-d9278e0b3070', // Singh car wash (Δεμερτζή 23, Κερατσίνι) — χωρίς −3€ από 22/12/2026
])

export function couponAllowedAt(locationId: string | null | undefined): boolean {
  return !locationId || !NO_COUPON_LOCATION_IDS.has(locationId)
}

export const NO_COUPON_NOTICE = {
  el: 'Το πλυντήριο δεν περιλαμβάνεται στην έκπτωση −3€ για την πρώτη σας κράτηση.',
  en: 'This car wash is not included in the −€3 first-booking discount.',
} as const
