import type { Metadata } from 'next'
import { SITE } from '@/lib/seo-text'

export const metadata: Metadata = {
  title: 'Χάρτης πλυντηρίων αυτοκινήτων | Washio',
  description: 'Βρες πλυντήριο αυτοκινήτων κοντά σου στον χάρτη, δες τιμές, αξιολογήσεις και ελεύθερες ώρες και κλείσε εύκολα και γρήγορα.',
  alternates: { canonical: `${SITE}/map` },
}

export default function MapLayout({ children }: { children: React.ReactNode }) {
  return <>{children}</>
}
