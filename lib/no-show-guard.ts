import type { SupabaseClient, User } from '@supabase/supabase-js'
import { phoneKey } from '@/lib/referral'

// Όποιος ΔΕΝ ήρθε σε προηγούμενο ραντεβού (status 'no_show') → στο εξής ΜΟΝΟ με κάρτα.
// Ελέγχει τον λογαριασμό ΚΑΙ το κινητό (νέος λογαριασμός με το ίδιο κινητό δεν το παρακάμπτει).
// Μετράνε μόνο no-show από κρατήσεις της πλατφόρμας. Αν ο πλυντής το διορθώσει σε «ήρθε», ο κανόνας φεύγει.
export const NO_SHOW_CARD_MSG = 'Σε προηγούμενο ραντεβού δεν ήρθες, οπότε η κράτηση γίνεται μόνο με κάρτα.'
export const NO_SHOW_CARD_MSG_EN = 'You missed a previous appointment, so this booking needs card payment.'

export async function hadNoShow(admin: SupabaseClient, user: Pick<User, 'id' | 'phone'>, extraPhone?: string | null): Promise<boolean> {
  try {
    const { data: byUser } = await admin.from('bookings').select('id').eq('user_id', user.id).eq('status', 'no_show').eq('source', 'platform').limit(1)
    if (byUser && byUser.length) return true
    const { data: prof } = await admin.from('profiles').select('phone').eq('id', user.id).maybeSingle()
    const phones = [...new Set([(prof as { phone?: string } | null)?.phone, user.phone, extraPhone].map(p => phoneKey(p)).filter((p): p is string => !!p))]
    for (const p of phones) {
      const { data } = await admin.from('bookings').select('id').like('customer_phone', `%${p}`).eq('status', 'no_show').eq('source', 'platform').limit(1)
      if (data && data.length) return true
    }
    return false
  } catch { return false } // σε σφάλμα δεν μπλοκάρουμε κρατήσεις
}
