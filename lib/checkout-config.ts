// Ρύθμιση checkout από το admin (πίνακας app_settings, key 'checkout'):
//   default_pay: 'card' | 'venue'  → τι είναι προεπιλεγμένο στο checkout
//   card_fee:    boolean           → τέλος υπηρεσίας (SERVICE_FEE_EUR) στις πληρωμές με κάρτα
//   since:       ISO               → πότε άλλαξε τελευταία (για σύγκριση πριν/μετά)
//   provider:    'stripe' | 'viva_test' | 'viva' → ποιος πάροχος κάρτας (viva_test = μόνο admin)
// Αν λείπει ο πίνακας/γραμμή → κάρτα προεπιλογή, χωρίς τέλος (η τρέχουσα δοκιμή).
import type { SupabaseClient } from '@supabase/supabase-js'
import { SERVICE_FEE_EUR } from '@/lib/pricing'

export type PayProvider = 'stripe' | 'viva_test' | 'viva'
export type CheckoutConfig = { defaultPay: 'card' | 'venue'; cardFee: boolean; fee: number; since: string | null; provider: PayProvider }

export const DEFAULT_CHECKOUT: CheckoutConfig = { defaultPay: 'card', cardFee: false, fee: 0, since: null, provider: 'stripe' }

export async function getCheckoutConfig(db: SupabaseClient): Promise<CheckoutConfig> {
  try {
    const { data, error } = await db.from('app_settings').select('value').eq('key', 'checkout').maybeSingle()
    if (error || !data?.value) return DEFAULT_CHECKOUT
    const v = data.value as { default_pay?: string; card_fee?: boolean; since?: string; provider?: string }
    const cardFee = v.card_fee === true
    return { defaultPay: v.default_pay === 'venue' ? 'venue' : 'card', cardFee, fee: cardFee ? SERVICE_FEE_EUR : 0, since: v.since || null,
      provider: v.provider === 'viva' ? 'viva' : v.provider === 'viva_test' ? 'viva_test' : 'stripe' }
  } catch { return DEFAULT_CHECKOUT }
}
