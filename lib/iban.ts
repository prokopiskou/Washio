// IBAN: καθαρισμός + έλεγχος (mod-97, ISO 13616). Ελληνικό IBAN = GR + 25 ψηφία (27 χαρακτήρες).
export function cleanIban(raw: unknown): string {
  return String(raw ?? '').toUpperCase().replace(/[^A-Z0-9]/g, '')
}
export function ibanValid(raw: unknown): boolean {
  const s = cleanIban(raw)
  if (!/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(s)) return false
  if (s.startsWith('GR') && s.length !== 27) return false
  const re = s.slice(4) + s.slice(0, 4)
  let rem = 0
  for (const ch of re) {
    const v = /[A-Z]/.test(ch) ? String(ch.charCodeAt(0) - 55) : ch
    for (const d of v) rem = (rem * 10 + Number(d)) % 97
  }
  return rem === 1
}
export const maskIban = (s: string) => s ? `${s.slice(0, 4)} •••• •••• ${s.slice(-4)}` : ''
