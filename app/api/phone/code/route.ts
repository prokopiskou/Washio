import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { sendPhoneCode } from '@/lib/phone-verify'
import { ipFrom } from '@/lib/throttle'

// POST → στέλνει κωδικό SMS στο κινητό του προφίλ (lib/phone-verify).
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function POST(req: NextRequest) {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ error: 'Απαιτείται σύνδεση' }, { status: 401 })
  const r = await sendPhoneCode(admin, user, ipFrom(req) || '')
  return r.ok ? NextResponse.json({ ok: true, masked: r.masked }) : NextResponse.json({ error: r.error }, { status: 400 })
}
