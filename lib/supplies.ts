// Προμήθειες πλυντηρίων: ρυθμίσεις (app_settings 'supplies') + email παραγγελίας προς τον προμηθευτή.
// Φάση 1: email. Φάση 2 (OpenCart API του Μεϊντάνη): αλλάζει μόνο η αποστολή, όχι η καρτέλα.
import type { SupabaseClient } from '@supabase/supabase-js'
import { Resend } from 'resend'
import { escapeHtml } from '@/lib/escape-html'

const resend = new Resend(process.env.RESEND_API_KEY)

export const PAYMENT_METHODS = ['cod', 'bank', 'pickup', 'card_link'] as const
export type PaymentMethod = typeof PAYMENT_METHODS[number]
export const COD_FEE = 1.5              // αντικαταβολή (όροι Μεϊντάνη)
export const BANK_ONLY_ABOVE_EX = 500   // πάνω από 500€ χωρίς ΦΠΑ: μόνο κατάθεση (φορολογικός κανόνας)
export const SUPPLIER_PAYMENT_URL = 'https://www.meintanis.com.gr/τρόποι - πληρωμής.html'

export const PAYMENT_LABEL: Record<PaymentMethod, string> = {
  cod: 'Αντικαταβολή (+1,50€ · Αθήνα)',
  bank: 'Κατάθεση σε τραπεζικό λογαριασμό',
  pickup: 'Παραλαβή & πληρωμή στο κατάστημα (Αρίσταρχου 3, Ηλιούπολη)',
  card_link: 'Κάρτα — σύνδεσμος πληρωμής από τον προμηθευτή',
}

export type SuppliesConfig = { enabledLocations: string[]; live: boolean; orderTo: string; testTo: string; supplierName: string }

export async function getSuppliesConfig(db: SupabaseClient): Promise<SuppliesConfig> {
  const d: SuppliesConfig = { enabledLocations: [], live: false, orderTo: '', testTo: '', supplierName: 'Meintanis Car Care Chemicals' }
  try {
    const { data } = await db.from('app_settings').select('value').eq('key', 'supplies').maybeSingle()
    const v = (data?.value || {}) as { enabled_locations?: string[]; live?: boolean; order_to?: string; test_to?: string; supplier_name?: string }
    return {
      enabledLocations: Array.isArray(v.enabled_locations) ? v.enabled_locations.map(String) : [],
      live: v.live === true && !!v.order_to,
      orderTo: String(v.order_to || ''), testTo: String(v.test_to || ''),
      supplierName: String(v.supplier_name || d.supplierName),
    }
  } catch { return d }
}

type Item = { code: string | null; name: string; package: string; qty: number; unit_ex: number; vat_pct: number; line_ex: number; line_total: number }
type Billing = { businessName: string; afm: string; doy: string; address: string; phone: string; email: string }

const eur = (n: number) => n.toFixed(2).replace('.', ',') + '€'
const when = (iso: string) => new Intl.DateTimeFormat('el-GR', { timeZone: 'Europe/Athens', day: 'numeric', month: 'numeric', year: 'numeric', hour: '2-digit', minute: '2-digit' }).format(new Date(iso))

function orderHtml(o: { title: string; intro: string; ref: string; createdAt: string; billing: Billing; items: Item[]; subtotalEx: number; vatTotal: number; codFee: number; total: number; payment: PaymentMethod; notes: string; footer: string }) {
  const td = 'padding:8px 6px;border-bottom:1px solid #eee;font-size:13px;vertical-align:top'
  const rows = o.items.map(i => `<tr>
    <td style="${td};color:#666">${escapeHtml(i.code || '')}</td>
    <td style="${td}"><b>${escapeHtml(i.name)}</b><br><span style="color:#666">${escapeHtml(i.package)}</span></td>
    <td style="${td};text-align:center">${i.qty}</td>
    <td style="${td};text-align:right">${eur(i.unit_ex)}</td>
    <td style="${td};text-align:right">${eur(i.line_ex)}</td></tr>`).join('')
  const b = o.billing
  return `<!doctype html><html><body style="margin:0;background:#f5f7fa;font-family:Arial,Helvetica,sans-serif;color:#10182A">
<div style="max-width:640px;margin:0 auto;padding:24px 16px">
 <div style="background:#10182A;color:#fff;border-radius:14px 14px 0 0;padding:18px 20px">
  <div style="font-size:12px;letter-spacing:2px;color:#7dd3e8">WASHIO · ΠΑΡΑΓΓΕΛΙΑ ΠΡΟΜΗΘΕΙΩΝ</div>
  <div style="font-size:20px;font-weight:bold;margin-top:6px">${escapeHtml(o.title)}</div>
  <div style="font-size:13px;color:#cbd5e1;margin-top:4px">${escapeHtml(o.ref)} · ${escapeHtml(when(o.createdAt))}</div>
 </div>
 <div style="background:#fff;border-radius:0 0 14px 14px;padding:20px">
  <p style="font-size:14px;margin:0 0 16px">${o.intro}</p>
  <table style="width:100%;border-collapse:collapse">
   <tr><th style="text-align:left;font-size:11px;color:#888;padding:6px">Κωδ.</th><th style="text-align:left;font-size:11px;color:#888;padding:6px">Προϊόν</th><th style="font-size:11px;color:#888;padding:6px">Ποσ.</th><th style="text-align:right;font-size:11px;color:#888;padding:6px">Τιμή</th><th style="text-align:right;font-size:11px;color:#888;padding:6px">Σύνολο</th></tr>
   ${rows}
  </table>
  <table style="width:100%;margin-top:12px;font-size:13px">
   <tr><td>Καθαρή αξία</td><td style="text-align:right">${eur(o.subtotalEx)}</td></tr>
   <tr><td>ΦΠΑ</td><td style="text-align:right">${eur(o.vatTotal)}</td></tr>
   ${o.codFee ? `<tr><td>Αντικαταβολή</td><td style="text-align:right">${eur(o.codFee)}</td></tr>` : ''}
   <tr><td style="font-weight:bold;font-size:15px;padding-top:6px">Σύνολο</td><td style="text-align:right;font-weight:bold;font-size:15px;padding-top:6px">${eur(o.total)}</td></tr>
  </table>
  <div style="margin-top:18px;padding:14px;background:#f5f7fa;border-radius:10px;font-size:13px;line-height:1.6">
   <b>Πληρωμή:</b> ${escapeHtml(PAYMENT_LABEL[o.payment])}<br>
   <b>Τιμολόγιο:</b> ${escapeHtml(b.businessName)} · ΑΦΜ ${escapeHtml(b.afm)} · ΔΟΥ ${escapeHtml(b.doy)}<br>
   <b>Διεύθυνση:</b> ${escapeHtml(b.address)}<br>
   <b>Τηλέφωνο:</b> ${escapeHtml(b.phone)} · <b>Email:</b> ${escapeHtml(b.email)}
   ${o.notes ? `<br><b>Σημειώσεις:</b> ${escapeHtml(o.notes)}` : ''}
  </div>
  <p style="font-size:12px;color:#888;margin:16px 0 0">${o.footer}</p>
 </div>
</div></body></html>`
}

export async function sendSupplyOrderEmails(o: {
  ref: string; live: boolean; supplierTo: string; testTo: string; supplierName: string; locationName: string
  billing: Billing; items: Item[]; subtotalEx: number; vatTotal: number; codFee: number; total: number; payment: PaymentMethod; notes: string; createdAt: string
}): Promise<{ ok: boolean; id?: string }> {
  const to = o.live ? o.supplierTo : o.testTo
  if (!to) return { ok: false }
  const tag = o.live ? '' : '[ΔΟΚΙΜΗ] '
  const common = { ref: o.ref, createdAt: o.createdAt, billing: o.billing, items: o.items, subtotalEx: o.subtotalEx, vatTotal: o.vatTotal, codFee: o.codFee, total: o.total, payment: o.payment, notes: o.notes }
  try {
    // 1) Προς τον προμηθευτή (σε δοκιμή: προς εμάς). Απάντηση → στο πλυντήριο.
    const r = await resend.emails.send({
      from: 'Washio <noreply@washio.gr>', to: [to], replyTo: o.billing.email,
      subject: `${tag}WASHIO · Νέα παραγγελία ${o.ref} · ${o.billing.businessName}`,
      html: orderHtml({ ...common, title: `Νέα παραγγελία από ${o.billing.businessName}`,
        intro: `Παραγγελία μέσω <b>Washio</b> από το πλυντήριο <b>${escapeHtml(o.locationName)}</b>. Για ερωτήσεις απαντήστε σε αυτό το email (πηγαίνει στο πλυντήριο).`,
        footer: 'Οι τιμές είναι οι τιμές χονδρικής του καταλόγου σας. Μεταφορικά και τελική τιμολόγηση: όπως ισχύουν στους όρους σας.' }),
    })
    if (r.error) return { ok: false }
    // 2) Αντίγραφο στο πλυντήριο (σε δοκιμή: κι αυτό σε εμάς).
    const copyTo = o.live ? o.billing.email : o.testTo
    const payNote = o.payment === 'bank' ? ` Οι λογαριασμοί για την κατάθεση: <a href="${encodeURI(SUPPLIER_PAYMENT_URL)}">εδώ</a>.` : o.payment === 'card_link' ? ' Θα λάβεις σύνδεσμο πληρωμής με κάρτα από τον προμηθευτή.' : ''
    await resend.emails.send({
      from: 'Washio <noreply@washio.gr>', to: [copyTo],
      subject: `${tag}Η παραγγελία σου ${o.ref} στάλθηκε στον ${o.supplierName}`,
      html: orderHtml({ ...common, title: 'Η παραγγελία σου στάλθηκε',
        intro: `Η παραγγελία στάλθηκε στον <b>${escapeHtml(o.supplierName)}</b>. Θα επικοινωνήσει μαζί σου για την παράδοση.${payNote}`,
        footer: 'Washio · Προμήθειες. Για αλλαγές ή ακύρωση, επικοινώνησε απευθείας με τον προμηθευτή.' }),
    }).catch(() => null)
    return { ok: true, id: r.data?.id }
  } catch { return { ok: false } }
}
