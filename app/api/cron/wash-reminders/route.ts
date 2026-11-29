import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { sendPush } from '@/lib/push'

// Reminder «ώρα για φρεσκάρισμα» — push σε πελάτες που έχουν κάνει opt-in, ~3 βδομάδες
// μετά το τελευταίο τους πλύσιμο, εφόσον δεν έχουν επόμενη κράτηση. Τρέχει από cron.
const supabase = createClient(
  process.env.NEXT_PUBLIC_SUPABASE_URL!,
  process.env.SUPABASE_SERVICE_ROLE_KEY!
)

// (29/11) Δύο υπενθυμίσεις ανά πλύσιμο: η 1η τη 12η μέρα (εκεί γυρίζουν όσοι γυρίζουν — audit: διάμεσος 13 μέρες),
// η 2η την 26η μέρα. Μετά σιωπή μέχρι το επόμενο πλύσιμο.
const FIRST_AFTER_DAYS = 12
const SECOND_AFTER_DAYS = 26

const dt = (d: string, t?: string | null) =>
  new Date(`${d}T${(t || '00:00').slice(0, 5)}:00`)
const daysSince = (d: Date) => (Date.now() - d.getTime()) / 86400000

export async function GET(req: Request) {
  const authHeader = req.headers.get('authorization')
  if (authHeader !== `Bearer ${process.env.CRON_SECRET}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }

  try {
    // Χρήστες με push (WEB subscription Ή native token — και τους δύο).
    const [{ data: subs }, { data: native }] = await Promise.all([
      supabase.from('push_subscriptions').select('user_id'),
      supabase.from('native_push_tokens').select('user_id'),
    ])
    const userIds = [...new Set([
      ...(subs || []).map(s => s.user_id),
      ...(native || []).map(n => n.user_id),
    ].filter(Boolean))]
    if (userIds.length === 0) return NextResponse.json({ ok: true, sent: 0 })

    const { data: bookings } = await supabase
      .from('bookings')
      .select('user_id, slot_date, slot_start_time, status')
      .in('user_id', userIds)
      .not('status', 'in', '(cancelled,no_show)')

    const { data: profiles } = await supabase
      .from('profiles')
      .select('id, last_wash_reminder_at')
      .in('id', userIds)

    const lastReminded = new Map<string, string | null>(
      (profiles || []).map(p => [p.id, p.last_wash_reminder_at])
    )

    const now = Date.now()
    let sent = 0

    for (const uid of userIds) {
      const mine = (bookings || []).filter(b => b.user_id === uid)
      if (mine.length === 0) continue

      let lastCompleted: Date | null = null
      let hasUpcoming = false
      for (const b of mine) {
        const when = dt(b.slot_date, b.slot_start_time)
        if (isNaN(when.getTime())) continue
        if (when.getTime() < now) { if (!lastCompleted || when > lastCompleted) lastCompleted = when }
        else hasUpcoming = true
      }

      if (!lastCompleted || hasUpcoming) continue
      const sinceWash = daysSince(lastCompleted)
      if (sinceWash < FIRST_AFTER_DAYS) continue

      // Πόσες υπενθυμίσεις έχουν φύγει για ΑΥΤΟ το πλύσιμο: last_wash_reminder_at μετά το πλύσιμο →
      // 1η αν στάλθηκε πριν την 20ή μέρα, αλλιώς ήταν η 2η (→ τέλος).
      const lrRaw = lastReminded.get(uid)
      const lr = lrRaw ? new Date(lrRaw) : null
      const sentForThisWash = lr && lr > lastCompleted
        ? ((lr.getTime() - lastCompleted.getTime()) / 86400000 < 20 ? 1 : 2)
        : 0
      if (sentForThisWash >= 2) continue
      if (sentForThisWash === 1 && sinceWash < SECOND_AFTER_DAYS) continue
      // Πολύ παλιό πλύσιμο χωρίς καμία υπενθύμιση (π.χ. πριν την αλλαγή): μόνο μία, όχι δύο στη σειρά.
      if (sentForThisWash === 0 && sinceWash >= SECOND_AFTER_DAYS && lr && daysSince(lr) < 14) continue

      await sendPush(uid, {
        title: 'Ώρα για φρεσκάρισμα;',
        body: 'Πέρασε καιρός από το τελευταίο πλύσιμο. Διάλεξε μέρα και ώρα στο πλυντήριό σου.',
        url: '/rebook', // → σελίδα του τελευταίου πλυντηρίου, υπηρεσία επιλεγμένη (lib/rebook-suggest.ts)
      })
      await supabase.from('profiles').update({ last_wash_reminder_at: new Date().toISOString() }).eq('id', uid)
      sent++
    }

    return NextResponse.json({ ok: true, sent })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Σφάλμα'
    return NextResponse.json({ error: message }, { status: 500 })
  }
}
