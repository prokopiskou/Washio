import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { getCheckoutConfig } from '@/lib/checkout-config'
import { isAdminEmail } from '@/lib/admins'
import { vivaConfigured } from '@/lib/viva'

// Δημόσιο: προεπιλογή πληρωμής + τέλος κάρτας + πάροχος κάρτας (stripe | viva) για το checkout.
// provider 'viva_test' → Viva ΜΟΝΟ για admin (δοκιμή), όλοι οι άλλοι Stripe.
const db = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET() {
  const c = await getCheckoutConfig(db)
  let provider: 'stripe' | 'viva' = 'stripe'
  if (vivaConfigured()) {
    if (c.provider === 'viva') provider = 'viva'
    else if (c.provider === 'viva_test') {
      try {
        const sb = await createServerClient()
        const { data: { user } } = await sb.auth.getUser()
        if (isAdminEmail(user?.email)) provider = 'viva'
      } catch { /* stripe */ }
    }
  }
  // Με δοκιμή ανά χρήστη η απάντηση διαφέρει ανά session → όχι κοινή cache.
  const cache = c.provider === 'viva_test' ? 'private, no-store' : 'public, s-maxage=30, stale-while-revalidate=60'
  return NextResponse.json({ defaultPay: c.defaultPay, cardFee: c.cardFee, fee: c.fee, provider }, { headers: { 'Cache-Control': cache } })
}
