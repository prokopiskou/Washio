// Επιβεβαίωση κινητού με κωδικό SMS — ΜΟΝΟ στην πρώτη κράτηση με πληρωμή στο κατάστημα
// (λογαριασμός χωρίς κανένα πλύσιμο που έγινε). 12/12/2026: ψεύτικες κρατήσεις με VPN + ψεύτικο κινητό.
// Ψεύτικο κινητό → δεν φτάνει ο κωδικός → δεν γίνεται κράτηση → το πλυντήριο δεν ειδοποιείται ποτέ.
// Πίνακες: supabase/phone_verify.sql (phone_codes + profiles.phone_verified).
import { createHash, randomInt } from 'crypto'
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { isInternalEmail } from '@/lib/internal'
import { greekMobile } from '@/lib/phone'
import { sendSms, smsConfigured } from '@/lib/sms'
import { isThrottled } from '@/lib/throttle'

const CODE_TTL_MS = 10 * 60_000
const MAX_ATTEMPTS = 5

const hash = (userId: string, code: string) => createHash('sha256').update(`${userId}:${code}`).digest('hex')
export const maskPhone = (m: string) => `${m.slice(0, 3)}••••${m.slice(-3)}`

async function profilePhone(admin: SupabaseClient, userId: string) {
  const { data } = await admin.from('profiles').select('phone, phone_verified').eq('id', userId).maybeSingle()
  const p = data as { phone?: string | null; phone_verified?: string | null } | null
  return { raw: p?.phone || null, mobile: greekMobile(p?.phone || null), verified: p?.phone_verified || null }
}

/** Χρειάζεται κωδικό; null = όχι. Αλλιώς ο λόγος (για το μήνυμα στον πελάτη). */
export async function phoneCodeRequirement(admin: SupabaseClient, user: User): Promise<null | { reason: 'verify'; masked: string } | { reason: 'foreign' }> {
  if (isInternalEmail(user.email)) return null
  if (!smsConfigured()) return null // χωρίς πάροχο SMS δεν κλειδώνουμε το checkout
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())
  const { data: past } = await admin.from('bookings').select('id').eq('user_id', user.id)
    .not('status', 'in', '(cancelled,no_show)').lt('slot_date', today).limit(1)
  if (past && past.length) return null // έχει ήδη κάνει πλύσιμο → έμπιστος
  const ph = await profilePhone(admin, user.id)
  if (!ph.mobile) return { reason: 'foreign' } // ξένο κινητό: δεν στέλνουμε SMS → μόνο κάρτα στην πρώτη
  if (ph.verified === ph.mobile) return null
  return { reason: 'verify', masked: maskPhone(ph.mobile) }
}

export async function sendPhoneCode(admin: SupabaseClient, user: User, ip: string): Promise<{ ok: boolean; error?: string; masked?: string }> {
  const ph = await profilePhone(admin, user.id)
  if (!ph.mobile) return { ok: false, error: 'Γράψε ελληνικό κινητό (69…) για να σου στείλουμε κωδικό.' }
  if (await isThrottled('otp:u:' + user.id, 5, 3600_000) || await isThrottled('otp:p:' + ph.mobile, 5, 3600_000) || await isThrottled('otp:ip:' + ip, 15, 3600_000)) {
    return { ok: false, error: 'Πολλές αποστολές κωδικού. Δοκίμασε σε λίγο.' }
  }
  const code = String(randomInt(100000, 1000000))
  await admin.from('phone_codes').delete().eq('user_id', user.id)
  const { error } = await admin.from('phone_codes').insert({
    user_id: user.id, phone: ph.mobile, code_hash: hash(user.id, code), expires_at: new Date(Date.now() + CODE_TTL_MS).toISOString(),
  })
  if (error) return { ok: false, error: 'Σφάλμα. Δοκίμασε ξανά.' }
  const r = await sendSms(ph.mobile, `Washio: ο κωδικός σου είναι ${code}. Ισχύει 10 λεπτά.`)
  if (!r.ok) return { ok: false, error: 'Δεν στάλθηκε το SMS. Έλεγξε το κινητό σου και δοκίμασε ξανά.' }
  return { ok: true, masked: maskPhone(ph.mobile) }
}

export async function verifyPhoneCode(admin: SupabaseClient, user: User, rawCode: string): Promise<{ ok: boolean; error?: string }> {
  const code = String(rawCode || '').replace(/\D/g, '')
  if (code.length !== 6) return { ok: false, error: 'Ο κωδικός έχει 6 ψηφία.' }
  const { data } = await admin.from('phone_codes').select('id, phone, code_hash, expires_at, attempts')
    .eq('user_id', user.id).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const row = data as { id: string; phone: string; code_hash: string; expires_at: string; attempts: number } | null
  if (!row || new Date(row.expires_at).getTime() < Date.now()) return { ok: false, error: 'Ο κωδικός έληξε. Πάτα «Ξαναστείλε».' }
  if (row.attempts >= MAX_ATTEMPTS) return { ok: false, error: 'Πολλές λάθος προσπάθειες. Πάτα «Ξαναστείλε».' }
  if (row.code_hash !== hash(user.id, code)) {
    await admin.from('phone_codes').update({ attempts: row.attempts + 1 }).eq('id', row.id)
    return { ok: false, error: 'Λάθος κωδικός.' }
  }
  // Το κινητό του προφίλ πρέπει να είναι ακόμα αυτό που επιβεβαιώθηκε.
  const ph = await profilePhone(admin, user.id)
  if (ph.mobile !== row.phone) return { ok: false, error: 'Το κινητό άλλαξε. Πάτα «Ξαναστείλε».' }
  await admin.from('profiles').update({ phone_verified: row.phone, phone_verified_at: new Date().toISOString() }).eq('id', user.id)
  await admin.from('phone_codes').delete().eq('user_id', user.id)
  return { ok: true }
}
