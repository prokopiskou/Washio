// ============================================================
// Viva (Smart Checkout) — server-side μόνο. Τα κλειδιά ΜΟΝΟ από env (Vercel), ποτέ στον client.
//   VIVA_ENV=live|demo · VIVA_MERCHANT_ID · VIVA_API_KEY · VIVA_CLIENT_ID · VIVA_CLIENT_SECRET · VIVA_SOURCE_CODE
// Ροή: createOrder (server) → redirect στο Smart Checkout → Success URL /pay/viva/ok?s=&t=
//      → verifyTransaction (server, ΠΟΤΕ εμπιστοσύνη στο URL) → fulfill. Webhook /api/webhooks/viva = δίχτυ ασφαλείας.
// Στη βάση: bookings.stripe_payment_intent_id = 'viva_<orderCode>' (ίδια στήλη → όλη η λογική «πληρωμένη
// με κάρτα» δουλεύει όπως είναι). Η αντιστοίχιση order → transaction είναι στον πίνακα viva_orders.
// ============================================================

const LIVE = (process.env.VIVA_ENV || 'live') !== 'demo'
const ACCOUNTS = LIVE ? 'https://accounts.vivapayments.com' : 'https://demo-accounts.vivapayments.com'
const API = LIVE ? 'https://api.vivapayments.com' : 'https://demo-api.vivapayments.com'
const WWW = LIVE ? 'https://www.vivapayments.com' : 'https://demo.vivapayments.com'

// Τιμές env χωρίς κενά/εισαγωγικά (συχνό λάθος στο copy-paste στο Vercel).
const env = (k: string) => String(process.env[k] || '').trim().replace(/^["']|["']$/g, '')

export const VIVA_PREFIX = 'viva_'
export const isVivaRef = (id?: string | null) => !!id && id.startsWith(VIVA_PREFIX)
export const orderCodeOf = (id: string) => id.slice(VIVA_PREFIX.length)

export function vivaConfigured(): boolean {
  return !!(process.env.VIVA_CLIENT_ID && process.env.VIVA_CLIENT_SECRET && process.env.VIVA_SOURCE_CODE
    && process.env.VIVA_MERCHANT_ID && process.env.VIVA_API_KEY)
}

let cached: { token: string; exp: number } | null = null
async function bearer(): Promise<string> {
  if (cached && cached.exp > Date.now() + 60_000) return cached.token
  const basic = Buffer.from(`${env('VIVA_CLIENT_ID')}:${env('VIVA_CLIENT_SECRET')}`).toString('base64')
  const r = await fetch(`${ACCOUNTS}/connect/token`, {
    method: 'POST',
    headers: { Authorization: `Basic ${basic}`, 'Content-Type': 'application/x-www-form-urlencoded' },
    body: 'grant_type=client_credentials',
  })
  const j = await r.json().catch(() => ({})) as { access_token?: string; expires_in?: number }
  if (!r.ok || !j.access_token) throw new Error(`Viva token ${r.status}`)
  cached = { token: j.access_token, exp: Date.now() + (Number(j.expires_in) || 3600) * 1000 }
  return j.access_token
}
const basicMerchant = () => 'Basic ' + Buffer.from(`${env('VIVA_MERCHANT_ID')}:${env('VIVA_API_KEY')}`).toString('base64')

export type VivaOrderInput = {
  amountCents: number
  customerTrns: string       // τι βλέπει ο πελάτης στο Smart Checkout
  merchantTrns: string       // για εμάς (booking ref)
  email?: string | null
  fullName?: string | null
  phone?: string | null
  tags?: string[]
}

export async function createOrder(o: VivaOrderInput): Promise<string> {
  const r = await fetch(`${API}/checkout/v2/orders`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${await bearer()}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      amount: o.amountCents,
      customerTrns: o.customerTrns.slice(0, 255),
      merchantTrns: o.merchantTrns.slice(0, 255),
      customer: {
        email: o.email || undefined,
        fullName: o.fullName || undefined,
        phone: o.phone || undefined,
        countryCode: 'GR',
        requestLang: 'el-GR',
      },
      paymentTimeout: 1800,
      preauth: false,
      allowRecurring: false,
      sourceCode: env('VIVA_SOURCE_CODE'),
      tags: o.tags || [],
    }),
  })
  const j = await r.json().catch(() => ({})) as { orderCode?: number | string; message?: string }
  if (!r.ok || !j.orderCode) throw new Error(`Viva order ${r.status} ${j.message || ''}`.trim())
  return String(j.orderCode) // ΠΑΝΤΑ string (16 ψηφία > MAX_SAFE_INTEGER)
}

export function checkoutUrl(orderCode: string): string {
  // color = χρώμα Washio στο κουμπί πληρωμής του Smart Checkout.
  return `${WWW}/web/checkout?ref=${encodeURIComponent(orderCode)}&color=10182A`
}

export type VivaTx = { ok: boolean; statusId?: string; amountCents?: number; orderCode?: string; cardFp?: string | null; email?: string | null }

// Επαλήθευση από τον server: statusId 'F' = ολοκληρωμένη. Ποσό σε λεπτά.
export async function getTransaction(transactionId: string): Promise<VivaTx> {
  if (!/^[0-9a-f-]{36}$/i.test(transactionId)) return { ok: false }
  const r = await fetch(`${API}/checkout/v2/transactions/${transactionId}`, {
    headers: { Authorization: `Bearer ${await bearer()}` },
  })
  if (!r.ok) return { ok: false }
  const j = await r.json().catch(() => ({})) as { statusId?: string; amount?: number; orderCode?: number | string; cardNumber?: string; email?: string }
  return {
    ok: true,
    statusId: j.statusId,
    amountCents: Math.round(Number(j.amount || 0) * 100),
    orderCode: j.orderCode != null ? String(j.orderCode) : undefined,
    // Η Viva δεν δίνει fingerprint· «BIN****last4» αρκεί για τον έλεγχο «ένα −3€ ανά άνθρωπο».
    cardFp: j.cardNumber ? 'viva:' + j.cardNumber : null,
    email: j.email || null,
  }
}

// Επιστροφή χρημάτων (ολική ή μερική). Θέλει «Allow refunds» ON στο API Access.
export async function refund(transactionId: string, amountCents: number): Promise<void> {
  const q = new URLSearchParams({ amount: String(amountCents), sourceCode: env('VIVA_SOURCE_CODE') })
  const r = await fetch(`${WWW}/api/transactions/${transactionId}?${q}`, {
    method: 'DELETE',
    headers: { Authorization: basicMerchant() },
  })
  const j = await r.json().catch(() => ({})) as { Success?: boolean; ErrorText?: string; ErrorCode?: number }
  if (!r.ok || j.Success === false) throw new Error(`Viva refund ${r.status} ${j.ErrorText || j.ErrorCode || ''}`.trim())
}

// Κλειδί επαλήθευσης webhook (Viva κάνει GET στο URL και περιμένει { Key }).
export async function webhookKey(): Promise<string | null> {
  return (await webhookKeyDiag()).key
}

// Διάγνωση (χωρίς να δείχνει κλειδιά): ποια env υπάρχουν + τι απάντησε η Viva.
export async function webhookKeyDiag(): Promise<{ key: string | null; env: string; has: Record<string, boolean>; vivaStatus: number | null; oauthStatus?: number | null; via?: string | null }> {
  const has = {
    VIVA_MERCHANT_ID: !!process.env.VIVA_MERCHANT_ID, VIVA_API_KEY: !!process.env.VIVA_API_KEY,
    VIVA_CLIENT_ID: !!process.env.VIVA_CLIENT_ID, VIVA_CLIENT_SECRET: !!process.env.VIVA_CLIENT_SECRET,
    VIVA_SOURCE_CODE: !!process.env.VIVA_SOURCE_CODE,
  }
  const env = LIVE ? 'live' : 'demo'
  if (!has.VIVA_MERCHANT_ID || !has.VIVA_API_KEY) return { key: null, env, has, vivaStatus: null }
  // 1) Merchant ID + API Key (Basic) · 2) εναλλακτικά με τα Smart Checkout κλειδιά (OAuth).
  let vivaStatus: number | null = null
  let oauthStatus: number | null = null
  try {
    const r = await fetch(`${WWW}/api/messages/config/token`, { headers: { Authorization: basicMerchant() }, cache: 'no-store' })
    vivaStatus = r.status
    const j = await r.json().catch(() => ({})) as { Key?: string }
    if (r.ok && j.Key) return { key: j.Key, env, has, vivaStatus, oauthStatus, via: 'basic' }
  } catch { vivaStatus = 0 }
  try {
    const r = await fetch(`${API}/acquiring/v1/webhooks/token`, { headers: { Authorization: `Bearer ${await bearer()}` }, cache: 'no-store' })
    oauthStatus = r.status
    const j = await r.json().catch(() => ({})) as { Key?: string; key?: string }
    const k = j.Key || j.key
    if (r.ok && k) return { key: k, env, has, vivaStatus, oauthStatus, via: 'oauth' }
  } catch (e) { oauthStatus = e instanceof Error && e.message.startsWith('Viva token') ? Number(e.message.split(' ')[2]) || -1 : -1 }
  return { key: null, env, has, vivaStatus, oauthStatus, via: null }
}
