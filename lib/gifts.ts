// Δώρο πλυσίματος — server-side μόνο (service role). Βλ. supabase/gifts.sql για τη ροή.
import type Stripe from 'stripe'
import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { escapeHtml } from '@/lib/escape-html'
import { sendSms, smsText } from '@/lib/sms'
import { firstNameVocative } from '@/lib/greek-name'

export const GIFT_VALID_DAYS = 61 // 2 μήνες
export const GIFT_MSG_MAX = 300
// «Ανοιχτό» δώρο: Μέσα & Έξω σε όποιο πλυντήριο θέλει ο παραλήπτης (supabase/gift_open.sql).
export const OPEN_GIFT_PRICE = 15
export const OPEN_GIFT_NAME = 'Πλύσιμο Μέσα & Έξω'
export const OPEN_SVC_RE = /(μ[εέ]σα.*[εέ]ξω|[εέ]ξω.*μ[εέ]σα|εσωτ.*εξωτ|εξωτ.*εσωτ)/i
const SITE = 'https://www.washio.gr'

export type GiftRow = {
  id: string; code: string; sender_user_id: string; sender_name: string
  recipient_name: string; recipient_phone: string | null; recipient_email: string | null; message: string | null
  location_id: string | null; service_id: string | null; kind?: string | null; service_name: string; vehicle_class: string; price: number
  payment_intent_id: string | null; purchase_id: string | null; status: string; expires_at: string | null
  notified_sms_at: string | null; notified_email_at: string | null; sender_notified_at?: string | null; claimed_by: string | null; claimed_at: string | null; created_at: string
}

/** Κωδικός δώρου: 10 χαρακτήρες χωρίς μπερδέματα (0/O, 1/I/L). */
export function newGiftCode(): string {
  const abc = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'
  const b = new Uint8Array(10); crypto.getRandomValues(b)
  return Array.from(b, x => abc[x % abc.length]).join('')
}

/** Τιμή δώρου = τιμή καταλόγου της υπηρεσίας για ΙΧ/SUV (χωρίς προωθήσεις/κουπόνια). Υπηρεσίες εύρους: όχι. */
export function giftPriceOf(svc: { price: number | null; price_suv: number | null; is_range: boolean | null }, vclass: 'car' | 'suv'): number | null {
  if (svc.is_range) return null
  const p = vclass === 'suv' && Number(svc.price_suv) > 0 ? Number(svc.price_suv) : Number(svc.price)
  return p > 0 ? Math.round(p * 100) / 100 : null
}

export const cleanText = (s: unknown, max: number) => String(s ?? '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, max)
export const cleanMsg = (s: unknown) => String(s ?? '').replace(/[<>]/g, '').replace(/\r/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, GIFT_MSG_MAX)
export const giftUrl = (code: string) => `${SITE}/gift/${code}`

/** Πληρωμή δώρου πέτυχε → πακέτο 1 πλυσίματος (status 'gift') + ειδοποιήσεις. Idempotent. */
export async function fulfillGiftIntent(admin: SupabaseClient, pi: Stripe.PaymentIntent): Promise<{ ok: boolean; error?: string; giftId?: string }> {
  const giftId = String(pi.metadata?.giftId || '')
  if (!giftId) return { ok: false, error: 'no giftId' }
  const { data: g } = await admin.from('gifts').select('*').eq('id', giftId).maybeSingle()
  const gift = g as GiftRow | null
  if (!gift) return { ok: false, error: 'gift missing' }
  if (gift.payment_intent_id && gift.payment_intent_id !== pi.id) return { ok: false, error: 'intent mismatch' }
  if (pi.status !== 'succeeded') return { ok: false, error: 'not paid' }

  let purchaseId = gift.purchase_id
  if (!purchaseId) {
    const { data: ex } = await admin.from('pack_purchases').select('id').eq('payment_intent_id', pi.id).maybeSingle()
    purchaseId = (ex?.id as string) || null
  }
  const expires = gift.expires_at || new Date(Date.now() + GIFT_VALID_DAYS * 864e5).toISOString()
  if (!purchaseId && gift.kind !== 'open' && gift.location_id && gift.service_id) {
    const { data: loc } = await admin.from('locations').select('commission_rate').eq('id', gift.location_id).maybeSingle()
    const rate = Number(loc?.commission_rate ?? 10)
    const price = (Number(pi.amount_received || pi.amount) || 0) / 100 || Number(gift.price)
    const { data: ins, error } = await admin.from('pack_purchases').insert({
      user_id: gift.sender_user_id, pack_id: null, location_id: gift.location_id, service_id: gift.service_id,
      name: `🎁 Δώρο · ${gift.service_name}`, washes_total: 1, washes_left: 1, price,
      platform_fee: +(price * rate / 100).toFixed(2), expires_at: expires,
      payment_intent_id: pi.id, status: 'gift', vehicle_class: gift.vehicle_class === 'suv' ? 'suv' : 'car', allowed_dows: null,
    }).select('id').single()
    if (error) {
      if ((error as { code?: string }).code !== '23505') return { ok: false, error: error.message }
      const { data: again } = await admin.from('pack_purchases').select('id').eq('payment_intent_id', pi.id).maybeSingle()
      purchaseId = (again?.id as string) || null
    } else purchaseId = ins.id as string
  }
  if (gift.status === 'pending') {
    await admin.from('gifts').update({ status: 'paid', purchase_id: purchaseId, payment_intent_id: pi.id, expires_at: expires }).eq('id', gift.id).eq('status', 'pending')
  } else if (!gift.purchase_id && purchaseId) {
    await admin.from('gifts').update({ purchase_id: purchaseId }).eq('id', gift.id)
  }
  try { await notifyGift(admin, { ...gift, purchase_id: purchaseId, expires_at: expires }) } catch (e) { console.error('gift notify', e) }
  return { ok: true, giftId: gift.id }
}

async function locInfo(admin: SupabaseClient, id: string | null) {
  if (!id) return { name: '', address: '', slug: '' }
  const { data } = await admin.from('locations').select('name, address, slug').eq('id', id).maybeSingle()
  return { name: String(data?.name || '').trim(), address: String(data?.address || '').trim(), slug: String(data?.slug || '') }
}

const greekDate = (iso: string) => new Intl.DateTimeFormat('el-GR', { timeZone: 'Europe/Athens', day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(iso))

/** SMS + email στον φίλο, email επιβεβαίωσης στον αποστολέα. Κάθε κανάλι μία φορά (σήμανση στη βάση). */
export async function notifyGift(admin: SupabaseClient, gift: GiftRow) {
  const loc = await locInfo(admin, gift.location_id)
  const url = giftUrl(gift.code)
  const first = gift.sender_name.split(' ')[0] || gift.sender_name

  if (gift.recipient_phone && !gift.notified_sms_at) {
    const r = await sendSms(gift.recipient_phone, smsText(`${first} σου έκανε δώρο ένα πλύσιμο αυτοκινήτου${loc.name ? ` στο ${loc.name}` : ', σε όποιο πλυντήριο θέλεις'}! Δες το δώρο σου: ${url}`))
    if (r.ok) await admin.from('gifts').update({ notified_sms_at: new Date().toISOString() }).eq('id', gift.id).is('notified_sms_at', null)
    else console.warn('gift sms', r)
  }

  if (!process.env.RESEND_API_KEY) return
  const resend = new Resend(process.env.RESEND_API_KEY)
  if (gift.recipient_email && !gift.notified_email_at) {
    const { error } = await resend.emails.send({
      from: 'Washio <noreply@washio.gr>', to: [gift.recipient_email], replyTo: 'support@washio.gr',
      subject: `🎁 ${first} σου έκανε δώρο ένα πλύσιμο`,
      html: giftEmailHtml(gift, loc, url),
    })
    if (!error) await admin.from('gifts').update({ notified_email_at: new Date().toISOString() }).eq('id', gift.id).is('notified_email_at', null)
    else console.warn('gift email', error)
  }

  // Επιβεβαίωση στον αποστολέα — μία φορά (κλείδωμα με sender_notified_at).
  const { data: lock } = await admin.from('gifts').update({ sender_notified_at: new Date().toISOString() })
    .eq('id', gift.id).is('sender_notified_at', null).select('id')
  if (lock && lock.length) {
    const { data: u } = await admin.auth.admin.getUserById(gift.sender_user_id)
    const to = u?.user?.email
    if (to) {
      await resend.emails.send({
        from: 'Washio <noreply@washio.gr>', to: [to], replyTo: 'support@washio.gr',
        subject: `Το δώρο σου στάλθηκε 🎁 (για: ${gift.recipient_name})`,
        html: shell(`<h2 style="margin:0 0 10px;font-size:22px;color:#10182A;">Το δώρο σου στάλθηκε 🎄</h2>
          <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#334155;">Για: <b>${escapeHtml(gift.recipient_name)}</b>. Στείλαμε ${gift.recipient_phone ? 'SMS' : ''}${gift.recipient_phone && gift.recipient_email ? ' και ' : ''}${gift.recipient_email ? 'email' : ''} με το δώρο σου:</p>
          ${summaryTable(gift, loc)}
          <p style="margin:14px 0 0;font-size:13px;color:#64748B;">Αν δεν το βρει, στείλ' του εσύ αυτό το link: <a href="${url}" style="color:#078EAD;">${url}</a></p>`),
      }).catch(() => {})
    }
  }
}

function summaryTable(gift: GiftRow, loc: { name: string; address: string }) {
  const row = (k: string, v: string) => `<tr><td style="padding:7px 0;color:#64748B;font-size:14px;">${k}</td><td style="padding:7px 0;text-align:right;font-size:14px;font-weight:600;color:#10182A;">${v}</td></tr>`
  return `<table role="presentation" style="width:100%;border-collapse:collapse;">
    ${row('Πλύσιμο', escapeHtml(gift.service_name) + (gift.vehicle_class === 'suv' ? ' · SUV' : ''))}
    ${row('Πλυντήριο', loc.name ? escapeHtml(loc.name) : 'Όποιο θέλεις (το διαλέγεις εσύ)')}
    ${loc.address ? row('Διεύθυνση', escapeHtml(loc.address)) : ''}
    ${gift.expires_at ? row('Ισχύει έως', greekDate(gift.expires_at)) : ''}
  </table>`
}

function shell(inner: string) {
  return `<div style="background:#F1F5F9;padding:24px 12px;font-family:-apple-system,Segoe UI,Arial,sans-serif;">
    <div style="max-width:520px;margin:0 auto;background:#FFFFFF;border-radius:20px;padding:26px 22px;">${inner}
    <p style="margin:22px 0 0;font-size:12px;color:#94A3B8;">Washio · washio.gr · support@washio.gr</p></div></div>`
}

export function giftEmailHtml(gift: GiftRow, loc: { name: string; address: string }, url: string) {
  const msg = gift.message ? `<div style="margin:18px 0 0;padding:16px 18px;background:#FFF7E6;border-radius:14px;border:1px solid #F3D38B;">
      <p style="margin:0 0 6px;font-size:12px;font-weight:700;letter-spacing:1px;color:#B7791F;">Η ΕΥΧΗ ΤΟΥ/ΤΗΣ ${escapeHtml(gift.sender_name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toUpperCase())}</p>
      <p style="margin:0;font-size:15px;line-height:1.55;color:#10182A;white-space:pre-line;">${escapeHtml(gift.message)}</p></div>` : ''
  return `<div style="background:#0B1324;padding:26px 12px;font-family:-apple-system,Segoe UI,Arial,sans-serif;">
  <div style="max-width:520px;margin:0 auto;">
    <div style="background:linear-gradient(160deg,#B91C1C 0%,#7F1D1D 100%);border-radius:22px 22px 0 0;padding:30px 22px 26px;text-align:center;position:relative;">
      <div style="font-size:13px;letter-spacing:3px;color:#FDE68A;font-weight:700;">❄ ΚΑΛΑ ΧΡΙΣΤΟΥΓΕΝΝΑ ❄</div>
      <div style="font-size:58px;line-height:1;margin:14px 0 8px;">🎁</div>
      <div style="font-size:24px;font-weight:800;color:#FFFFFF;line-height:1.25;">${escapeHtml(gift.sender_name)}<br/>σου έκανε δώρο ένα πλύσιμο</div>
    </div>
    <div style="height:14px;background:#D4AF37;"></div>
    <div style="background:#FFFFFF;border-radius:0 0 22px 22px;padding:24px 22px;">
      <p style="margin:0 0 14px;font-size:15px;line-height:1.55;color:#334155;">Γεια σου ${escapeHtml(firstNameVocative(gift.recipient_name) || gift.recipient_name)}! Το πλύσιμο είναι ήδη πληρωμένο. Πάτα το κουμπί, κλείσε ώρα όποια μέρα θες και στο πλυντήριο δεν πληρώνεις τίποτα.</p>
      ${summaryTable(gift, loc)}
      ${msg}
      <a href="${url}" style="display:block;margin:22px 0 0;padding:16px;border-radius:14px;background:#B91C1C;color:#FFFFFF;text-align:center;font-size:16px;font-weight:700;text-decoration:none;">Άνοιξε το δώρο σου →</a>
      <p style="margin:16px 0 0;font-size:12px;color:#94A3B8;text-align:center;">Washio · Online κράτηση σε πλυντήρια · washio.gr</p>
    </div>
  </div></div>`
}

/** Δημόσια στοιχεία δώρου για τη σελίδα /gift/<code> (χωρίς τηλέφωνα/email). */
export async function giftPublic(admin: SupabaseClient, code: string) {
  const { data } = await admin.from('gifts').select('*').eq('code', code.toUpperCase()).maybeSingle()
  const g = data as GiftRow | null
  if (!g || g.status === 'pending' || g.status === 'refunded') return null
  const loc = await locInfo(admin, g.location_id)
  return {
    code: g.code, senderName: g.sender_name, recipientName: g.recipient_name, recipientVocative: firstNameVocative(g.recipient_name) || g.recipient_name, message: g.message || '',
    serviceName: g.service_name, vehicleClass: g.vehicle_class, location: loc.name, address: loc.address, slug: loc.slug,
    open: !g.location_id, locationId: g.location_id, expiresAt: g.expires_at, claimed: g.status === 'claimed', claimedBy: g.claimed_by, senderId: g.sender_user_id,
  }
}

/** Παραλαβή: το πακέτο 1 πλυσίματος περνά στον λογαριασμό του φίλου. */
export async function claimGift(admin: SupabaseClient, code: string, userId: string, pickLocationId?: string | null): Promise<{ ok: boolean; error?: string; locationId?: string | null; already?: boolean; needLocation?: boolean }> {
  const { data } = await admin.from('gifts').select('*').eq('code', code.toUpperCase()).maybeSingle()
  const g = data as GiftRow | null
  if (!g || g.status === 'pending' || g.status === 'refunded') return { ok: false, error: 'Το δώρο δεν βρέθηκε' }
  if (g.status === 'claimed') return g.claimed_by === userId ? { ok: true, already: true, locationId: g.location_id } : { ok: false, error: 'Το δώρο έχει ήδη παραληφθεί' }
  if (g.sender_user_id === userId) return { ok: false, error: 'Αυτό είναι το δώρο που έστειλες. Το παραλαμβάνει ο/η ' + g.recipient_name + ' από το link που του στείλαμε.' }
  if (!g.location_id) return claimOpenGift(admin, g, userId, pickLocationId)
  if (!g.purchase_id) return { ok: false, error: 'Το δώρο ετοιμάζεται — δοκίμασε σε λίγο' }
  const { data: upd } = await admin.from('gifts').update({ status: 'claimed', claimed_by: userId, claimed_at: new Date().toISOString() })
    .eq('id', g.id).eq('status', 'paid').select('id')
  if (!upd || !upd.length) return { ok: false, error: 'Το δώρο έχει ήδη παραληφθεί' }
  await admin.from('pack_purchases').update({ user_id: userId, status: 'active' }).eq('id', g.purchase_id).eq('status', 'gift')
  return { ok: true, locationId: g.location_id }
}

/** Πλυντήρια όπου εξαργυρώνεται το ανοιχτό δώρο: ενεργή υπηρεσία «Μέσα & Έξω» σταθερής τιμής.
 *  Το δώρο καλύπτει έως €15· αν κοστίζει παραπάνω (ακριβότερο πλυντήριο ή SUV), τη διαφορά την πληρώνει ο φίλος στο κατάστημα. */
export async function openGiftPlaces(admin: SupabaseClient) {
  const { data } = await admin.from('services')
    .select('id, name, price, is_range, is_active, location_id, locations!inner(id, name, address, slug, is_active, lat, lng, commission_rate)')
    .eq('is_active', true).gt('price', 0)
  type L = { id: string; name: string; address: string | null; slug: string; is_active: boolean; lat: number | null; lng: number | null; commission_rate: number | null }
  const best = new Map<string, { locationId: string; serviceId: string; serviceName: string; listPrice: number; name: string; address: string; slug: string; lat: number | null; lng: number | null; rate: number }>()
  for (const r of (data || []) as unknown as { id: string; name: string; price: number; is_range: boolean | null; locations: L }[]) {
    const l = r.locations
    if (!l?.is_active || r.is_range || !OPEN_SVC_RE.test(String(r.name))) continue
    const cur = best.get(l.id)
    if (cur && cur.listPrice <= Number(r.price)) continue // η φθηνότερη «Μέσα & Έξω» του πλυντηρίου
    best.set(l.id, { locationId: l.id, serviceId: r.id, serviceName: String(r.name), listPrice: Number(r.price), name: String(l.name).trim(), address: String(l.address || '').trim(), slug: l.slug, lat: l.lat, lng: l.lng, rate: Number(l.commission_rate ?? 10) })
  }
  return [...best.values()].sort((a, b) => a.name.localeCompare(b.name, 'el'))
}

/** Παραλαβή ανοιχτού δώρου: ο φίλος διαλέγει πλυντήριο → πακέτο 1 πλυσίματος εκεί. */
async function claimOpenGift(admin: SupabaseClient, g: GiftRow, userId: string, pickLocationId?: string | null) {
  if (!pickLocationId) return { ok: false, needLocation: true, error: 'Διάλεξε πλυντήριο' }
  const place = (await openGiftPlaces(admin)).find(p => p.locationId === pickLocationId)
  if (!place) return { ok: false, error: 'Αυτό το πλυντήριο δεν είναι διαθέσιμο για το δώρο — διάλεξε άλλο' }
  // Κλείδωμα πρώτα (μόνο ένας κερδίζει), μετά το πακέτο.
  const { data: upd } = await admin.from('gifts').update({
    status: 'claimed', claimed_by: userId, claimed_at: new Date().toISOString(),
    location_id: place.locationId, service_id: place.serviceId, service_name: place.serviceName,
  }).eq('id', g.id).eq('status', 'paid').is('location_id', null).select('id')
  if (!upd || !upd.length) return { ok: false, error: 'Το δώρο έχει ήδη παραληφθεί' }
  // Τιμή πακέτου = ό,τι καλύπτει το δώρο (ως €15)· οριστικοποιείται στην κράτηση ανάλογα ΙΧ/SUV (lib/pack-book).
  // Φθηνότερο πλυντήριο → το πλυντήριο παίρνει την τιμή του, η διαφορά ως τα €15 μένει στο Washio.
  const value = Number(g.price) || OPEN_GIFT_PRICE
  const price = Math.min(place.listPrice, value)
  const { data: ins, error } = await admin.from('pack_purchases').insert({
    user_id: userId, pack_id: null, location_id: place.locationId, service_id: place.serviceId,
    name: `🎁 Δώρο · ${place.serviceName}`, washes_total: 1, washes_left: 1, price,
    platform_fee: +(price * place.rate / 100).toFixed(2), expires_at: g.expires_at,
    payment_intent_id: g.payment_intent_id, status: 'active', vehicle_class: 'any', allowed_dows: null, gift_value: value,
  }).select('id').single()
  if (error || !ins) {
    console.error('open gift pack', error)
    await admin.from('gifts').update({ status: 'paid', claimed_by: null, claimed_at: null, location_id: null, service_id: null, service_name: g.service_name }).eq('id', g.id)
    return { ok: false, error: 'Σφάλμα. Δοκίμασε ξανά.' }
  }
  await admin.from('gifts').update({ purchase_id: ins.id }).eq('id', g.id)
  return { ok: true, locationId: place.locationId }
}
