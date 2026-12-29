// Apple Wallet (.pkpass) + Google Wallet («Save to Google Wallet» link) για μια κράτηση. Server-only.
//
// Apple env:  APPLE_PASS_TYPE_ID (π.χ. pass.gr.washio.booking), APPLE_TEAM_ID,
//             APPLE_PASS_P12_BASE64 (το .p12 σε base64), APPLE_PASS_P12_PASSWORD
// Google env: GOOGLE_WALLET_ISSUER_ID, GOOGLE_WALLET_SA_EMAIL, GOOGLE_WALLET_SA_KEY (private_key του service account, PEM)
// Αν λείπουν → το αντίστοιχο κουμπί απλώς δεν εμφανίζεται (walletConfig).
import { createHash, createSign } from 'crypto'
import forge from 'node-forge'
import { zipSync } from 'fflate'
import { CHECKIN_BASE, checkinUrl } from '@/lib/checkin'

export type WalletBooking = {
  ref: string
  date: string // YYYY-MM-DD
  time: string // HH:MM
  durMin: number
  service: string
  locName: string
  address: string
  lat?: number | null
  lng?: number | null
  car?: string | null
  status: string
}

export function walletConfig() {
  const e = process.env
  return {
    apple: !!(e.APPLE_PASS_TYPE_ID && e.APPLE_TEAM_ID && e.APPLE_PASS_P12_BASE64),
    google: !!(e.GOOGLE_WALLET_ISSUER_ID && e.GOOGLE_WALLET_SA_EMAIL && e.GOOGLE_WALLET_SA_KEY),
  }
}

/** Ώρα Ελλάδας → ISO με σωστό offset (+02:00 χειμώνα / +03:00 καλοκαίρι). */
function athensIso(date: string, time: string, addMin = 0): string {
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  const guess = new Date(Date.UTC(y, m - 1, d, hh, mm) + addMin * 60000)
  const tz = new Intl.DateTimeFormat('en-US', { timeZone: 'Europe/Athens', timeZoneName: 'longOffset' })
    .formatToParts(guess).find(p => p.type === 'timeZoneName')?.value || 'GMT+02:00'
  const off = tz.replace('GMT', '') || '+00:00'
  const local = new Date(Date.UTC(y, m - 1, d, hh, mm) + addMin * 60000)
  return local.toISOString().slice(0, 19) + off
}

const GR_DAYS = ['Κυρ', 'Δευ', 'Τρί', 'Τετ', 'Πέμ', 'Παρ', 'Σάβ']
function prettyDate(date: string): string {
  const [y, m, d] = date.split('-').map(Number)
  const dow = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return `${GR_DAYS[dow]} ${d}/${m}`
}

/* ───────────────────────── Apple ───────────────────────── */

let wwdrPem: string | null = null
async function wwdr(): Promise<string> {
  if (wwdrPem) return wwdrPem
  if (process.env.APPLE_WWDR_PEM) return (wwdrPem = process.env.APPLE_WWDR_PEM.replace(/\\n/g, '\n'))
  // Apple Worldwide Developer Relations G4 (δημόσιο ενδιάμεσο πιστοποιητικό της Apple).
  const r = await fetch('https://www.apple.com/certificateauthority/AppleWWDRCAG4.cer', { cache: 'force-cache' })
  if (!r.ok) throw new Error('wwdr fetch ' + r.status)
  const der = Buffer.from(await r.arrayBuffer()).toString('binary')
  const cert = forge.pki.certificateFromAsn1(forge.asn1.fromDer(der))
  wwdrPem = forge.pki.certificateToPem(cert)
  return wwdrPem
}

function loadP12() {
  const b64 = process.env.APPLE_PASS_P12_BASE64 || ''
  const pass = process.env.APPLE_PASS_P12_PASSWORD || ''
  const p12 = forge.pkcs12.pkcs12FromAsn1(forge.asn1.fromDer(Buffer.from(b64, 'base64').toString('binary')), pass)
  const certBag = p12.getBags({ bagType: forge.pki.oids.certBag })[forge.pki.oids.certBag]?.[0]
  const keyBag = p12.getBags({ bagType: forge.pki.oids.pkcs8ShroudedKeyBag })[forge.pki.oids.pkcs8ShroudedKeyBag]?.[0]
    || p12.getBags({ bagType: forge.pki.oids.keyBag })[forge.pki.oids.keyBag]?.[0]
  if (!certBag?.cert || !keyBag?.key) throw new Error('p12: λείπει cert ή key')
  return { cert: certBag.cert, key: keyBag.key }
}

async function img(origin: string, path: string): Promise<Uint8Array> {
  const r = await fetch(`${origin}${path}`, { cache: 'force-cache' })
  if (!r.ok) throw new Error('img ' + path)
  return new Uint8Array(await r.arrayBuffer())
}

export async function buildPkpass(b: WalletBooking, origin = CHECKIN_BASE): Promise<Uint8Array> {
  const qr = checkinUrl(b.ref)
  const start = athensIso(b.date, b.time)
  const pass = {
    formatVersion: 1,
    passTypeIdentifier: process.env.APPLE_PASS_TYPE_ID,
    teamIdentifier: process.env.APPLE_TEAM_ID,
    serialNumber: b.ref,
    organizationName: 'Washio',
    description: `Κράτηση ${b.locName}`,
    logoText: 'Washio',
    backgroundColor: 'rgb(16,24,42)',
    foregroundColor: 'rgb(255,255,255)',
    labelColor: 'rgb(102,214,238)',
    relevantDate: start,
    expirationDate: athensIso(b.date, b.time, Math.max(60, b.durMin) + 12 * 60),
    voided: b.status === 'cancelled',
    ...(b.lat && b.lng ? { locations: [{ latitude: Number(b.lat), longitude: Number(b.lng), relevantText: `Έφτασες στο ${b.locName} — δείξε το QR` }] } : {}),
    barcodes: qr ? [{ format: 'PKBarcodeFormatQR', message: qr, messageEncoding: 'iso-8859-1', altText: b.ref }] : [],
    eventTicket: {
      headerFields: [{ key: 'time', label: prettyDate(b.date), value: b.time }],
      primaryFields: [{ key: 'loc', label: 'ΠΛΥΝΤΗΡΙΟ', value: b.locName }],
      secondaryFields: [
        { key: 'svc', label: 'ΥΠΗΡΕΣΙΑ', value: b.service },
        ...(b.car ? [{ key: 'car', label: 'ΟΧΗΜΑ', value: b.car }] : []),
      ],
      auxiliaryFields: [{ key: 'ref', label: 'ΚΡΑΤΗΣΗ', value: b.ref }],
      backFields: [
        { key: 'addr', label: 'Διεύθυνση', value: b.address || b.locName },
        { key: 'manage', label: 'Αλλαγή ώρας/μέρας ή ακύρωση', value: `${CHECKIN_BASE}/profile/bookings` },
        { key: 'help', label: 'Βοήθεια', value: 'washio.gr' },
      ],
    },
  }

  const icon = await img(origin, '/icon-192.png')
  const logo = await img(origin, '/logo.png')
  const files: Record<string, Uint8Array> = {
    'pass.json': new TextEncoder().encode(JSON.stringify(pass)),
    'icon.png': icon, 'icon@2x.png': icon, 'icon@3x.png': icon,
    'logo.png': logo, 'logo@2x.png': logo,
  }
  const manifest: Record<string, string> = {}
  for (const [n, data] of Object.entries(files)) manifest[n] = createHash('sha1').update(data).digest('hex')
  const manifestBytes = new TextEncoder().encode(JSON.stringify(manifest))

  // Υπογραφή: PKCS#7 detached (DER) του manifest.json με το πιστοποιητικό Pass Type ID + WWDR.
  const { cert, key } = loadP12()
  const p7 = forge.pkcs7.createSignedData()
  p7.content = forge.util.createBuffer(Buffer.from(manifestBytes).toString('binary'))
  p7.addCertificate(cert)
  p7.addCertificate(forge.pki.certificateFromPem(await wwdr()))
  p7.addSigner({
    key: key as forge.pki.rsa.PrivateKey, certificate: cert, digestAlgorithm: forge.pki.oids.sha256,
    authenticatedAttributes: [
      { type: forge.pki.oids.contentType, value: forge.pki.oids.data },
      { type: forge.pki.oids.messageDigest },
      { type: forge.pki.oids.signingTime, value: new Date() as unknown as string },
    ],
  })
  p7.sign({ detached: true })
  const sig = Buffer.from(forge.asn1.toDer(p7.toAsn1()).getBytes(), 'binary')

  return zipSync({ ...files, 'manifest.json': manifestBytes, signature: new Uint8Array(sig) }, { level: 6 })
}

/* ───────────────────────── Google ───────────────────────── */

const b64u = (s: string | Buffer) => Buffer.from(s).toString('base64url')

export function googleSaveUrl(b: WalletBooking, origin = CHECKIN_BASE): string {
  const issuer = process.env.GOOGLE_WALLET_ISSUER_ID!
  const email = process.env.GOOGLE_WALLET_SA_EMAIL!
  const key = (process.env.GOOGLE_WALLET_SA_KEY || '').replace(/\\n/g, '\n')
  const classId = `${issuer}.washio_booking`
  const objId = `${issuer}.${b.ref.replace(/[^A-Za-z0-9_.-]/g, '_')}`
  const qr = checkinUrl(b.ref)
  const obj = {
    id: objId,
    classId,
    state: b.status === 'cancelled' ? 'INACTIVE' : 'ACTIVE',
    hexBackgroundColor: '#10182A',
    logo: { sourceUri: { uri: `${origin}/icon-512.png` }, contentDescription: { defaultValue: { language: 'el', value: 'Washio' } } },
    cardTitle: { defaultValue: { language: 'el', value: 'Washio' } },
    subheader: { defaultValue: { language: 'el', value: `${prettyDate(b.date)} · ${b.time}` } },
    header: { defaultValue: { language: 'el', value: b.locName } },
    textModulesData: [
      { id: 'svc', header: 'Υπηρεσία', body: b.service },
      ...(b.car ? [{ id: 'car', header: 'Όχημα', body: b.car }] : []),
      { id: 'addr', header: 'Διεύθυνση', body: b.address || b.locName },
      { id: 'ref', header: 'Κράτηση', body: b.ref },
    ],
    ...(qr ? { barcode: { type: 'QR_CODE', value: qr, alternateText: b.ref } } : {}),
    validTimeInterval: {
      start: { date: athensIso(b.date, b.time, -24 * 60) },
      end: { date: athensIso(b.date, b.time, Math.max(60, b.durMin) + 12 * 60) },
    },
    linksModuleData: { uris: [{ uri: `${CHECKIN_BASE}/profile/bookings`, description: 'Αλλαγή ώρας/μέρας ή ακύρωση', id: 'manage' }] },
  }
  const claims = {
    iss: email, aud: 'google', typ: 'savetowallet', iat: Math.floor(Date.now() / 1000),
    origins: [CHECKIN_BASE, 'https://washio.gr'],
    payload: { genericClasses: [{ id: classId }], genericObjects: [obj] },
  }
  const unsigned = `${b64u(JSON.stringify({ alg: 'RS256', typ: 'JWT' }))}.${b64u(JSON.stringify(claims))}`
  const sig = createSign('RSA-SHA256').update(unsigned).sign(key)
  return `https://pay.google.com/gp/v/save/${unsigned}.${b64u(sig)}`
}
