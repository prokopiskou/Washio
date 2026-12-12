// Φρένο σε ψεύτικες κρατήσεις (12/12/2026: λογαριασμός «support@washio.gr» έκλεισε 2 ραντεβού
// σε 2 πλυντήρια με Ferrari, μέσα σε 2'). Server-only. Τρεις έλεγχοι:
//  1. Λίστα αποκλεισμού (blocked_identities: user / email / phone / device / ip) → καμία κράτηση.
//  2. Email @washio.gr που δεν είναι δικό μας, ή email μιας χρήσης → καμία κράτηση.
//  3. Πληρωμή στο κατάστημα από λογαριασμό χωρίς κανένα πλύσιμο που έγινε: έως 1 ανοιχτό ραντεβού.
// + Telegram alert όταν νέος λογαριασμός (< 2 ώρες) κλείνει ακριβό ραντεβού με μετρητά.
import type { SupabaseClient, User } from '@supabase/supabase-js'
import { isInternalEmail } from '@/lib/internal'
import { phoneKey } from '@/lib/referral'
import { alertCritical } from '@/lib/alert'

const DISPOSABLE = new Set([
  'mailinator.com', 'guerrillamail.com', 'guerrillamail.net', 'sharklasers.com', '10minutemail.com', '10minutemail.net',
  'tempmail.com', 'temp-mail.org', 'temp-mail.io', 'tempmail.net', 'tempmailo.com', 'throwawaymail.com', 'yopmail.com',
  'yopmail.fr', 'getnada.com', 'nada.email', 'trashmail.com', 'trashmail.de', 'dispostable.com', 'maildrop.cc',
  'mintemail.com', 'mohmal.com', 'emailondeck.com', 'fakeinbox.com', 'mailnesia.com', 'mytemp.email', 'tempr.email',
  'discard.email', 'spamgourmet.com', 'burnermail.io', 'inboxkitten.com', 'mail.tm', 'mail.gw', 'tmpmail.org',
  'tmpmail.net', 'linshiyouxiang.net', 'emltmp.com', 'moakt.com', 'byom.de', 'mailpoof.com', 'fexpost.com',
])

const BLOCKED_MSG = 'Ο λογαριασμός δεν μπορεί να κάνει κρατήσεις. Επικοινώνησε μαζί μας στο support@washio.gr.'
const NEW_ACCOUNT_ALERT_EUR = 80

export type GuardResult = { ok: true } | { ok: false; error: string; status: number }

function emailProblem(email: string | null | undefined): string | null {
  const e = String(email || '').trim().toLowerCase()
  const domain = e.split('@')[1] || ''
  if (!domain) return null // Apple «Hide my email» κλπ. έχουν πάντα domain· χωρίς email = σύνδεση με κινητό
  if ((domain === 'washio.gr' || domain.endsWith('.washio.gr')) && !isInternalEmail(e)) return 'washio_domain'
  if (DISPOSABLE.has(domain)) return 'disposable'
  return null
}

/** Έλεγχοι 1–2: για ΚΑΘΕ κράτηση (κάρτα, μετρητά, πακέτο, δώρο). */
export async function guardIdentity(admin: SupabaseClient, user: User, ctx: { deviceId?: string | null; ip?: string | null }): Promise<GuardResult> {
  if (isInternalEmail(user.email)) return { ok: true }
  const ep = emailProblem(user.email)
  if (ep) {
    void alertCritical('Κράτηση από ύποπτο email', `${user.email} (${ep}) · user ${user.id} · ip ${ctx.ip || '—'}`)
    return { ok: false, error: ep === 'disposable' ? 'Χρησιμοποίησε το κανονικό σου email για να κλείσεις ραντεβού.' : BLOCKED_MSG, status: 403 }
  }
  try {
    const { data: prof } = await admin.from('profiles').select('phone').eq('id', user.id).maybeSingle()
    const phone = phoneKey((prof as { phone?: string } | null)?.phone || user.phone || null)
    const checks: { kind: string; value: string }[] = [{ kind: 'user', value: user.id }]
    if (user.email) checks.push({ kind: 'email', value: user.email.toLowerCase() })
    if (phone) checks.push({ kind: 'phone', value: phone })
    if (ctx.deviceId) checks.push({ kind: 'device', value: ctx.deviceId })
    if (ctx.ip) checks.push({ kind: 'ip', value: ctx.ip })
    const { data: hits } = await admin.from('blocked_identities').select('kind, value')
      .in('value', checks.map(c => c.value))
    const hit = (hits || []).find(h => checks.some(c => c.kind === h.kind && c.value === h.value))
    if (hit) {
      void alertCritical('Μπλοκαρισμένος προσπάθησε να κλείσει', `${hit.kind}: ${hit.value} · ${user.email || user.id}`)
      return { ok: false, error: BLOCKED_MSG, status: 403 }
    }
  } catch { /* χωρίς πίνακα → συνεχίζει */ }
  return { ok: true }
}

/** Έλεγχος 3 + alert: ΜΟΝΟ για πληρωμή στο κατάστημα (εκεί δεν έχουμε κανένα χρήμα ως εγγύηση). */
export async function guardCashBooking(admin: SupabaseClient, user: User, ctx: { amount: number; locationName?: string; slot?: string }): Promise<GuardResult> {
  if (isInternalEmail(user.email)) return { ok: true }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Athens' }).format(new Date())
  const { data: rows } = await admin.from('bookings').select('slot_date, status, stripe_payment_status')
    .eq('user_id', user.id).neq('status', 'cancelled').limit(50)
  const list = (rows || []) as { slot_date: string; status: string; stripe_payment_status: string | null }[]
  const done = list.some(b => b.status !== 'no_show' && b.slot_date < today)
  if (!done) {
    const openCash = list.filter(b => b.slot_date >= today && b.status !== 'no_show' && b.stripe_payment_status === 'pay_at_venue').length
    if (openCash >= 1) {
      return { ok: false, status: 409, error: 'Έχεις ήδη ένα ανοιχτό ραντεβού με πληρωμή στο κατάστημα. Για δεύτερο, πλήρωσε με κάρτα — ή περίμενε το πρώτο σου πλύσιμο.' }
    }
  }
  const ageMs = Date.now() - new Date(user.created_at).getTime()
  if (!done && ageMs < 2 * 3600_000 && ctx.amount >= NEW_ACCOUNT_ALERT_EUR) {
    void alertCritical('Νέος λογαριασμός · ακριβό ραντεβού με μετρητά',
      `${user.email || user.id} · €${ctx.amount.toFixed(0)} · ${ctx.locationName || ''} ${ctx.slot || ''} · λογαριασμός ${Math.round(ageMs / 60000)}'`)
  }
  return { ok: true }
}
