import { NextResponse } from 'next/server'
import { createClient } from '@supabase/supabase-js'
import { createClient as createServerClient } from '@/lib/supabase/server'
import { hadNoShow } from '@/lib/no-show-guard'

// Checkout: επιτρέπεται «Στο πλυντήριο»; → { cardOnly } (όποιος δεν ήρθε σε προηγούμενο ραντεβού: μόνο κάρτα).
const admin = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, process.env.SUPABASE_SERVICE_ROLE_KEY!, { auth: { persistSession: false } })

export async function GET() {
  const sb = await createServerClient()
  const { data: { user } } = await sb.auth.getUser()
  if (!user) return NextResponse.json({ cardOnly: false }, { headers: { 'Cache-Control': 'no-store' } })
  return NextResponse.json({ cardOnly: await hadNoShow(admin, user) }, { headers: { 'Cache-Control': 'no-store' } })
}
