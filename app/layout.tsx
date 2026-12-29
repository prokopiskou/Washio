import MapsPreloader from '@/components/MapsPreloader'
import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "./globals.css";
import { CapacitorInit } from "@/components/CapacitorInit";
import { LastLoginTracker } from "@/components/LastLoginTracker";
import { RegistrationTracker } from "@/components/RegistrationTracker";
import { AppOpenTracker } from "@/components/AppOpenTracker";
import { GuestPushPrompt } from "@/components/GuestPushPrompt";
import { Analytics } from "@vercel/analytics/next";
import { AnalyticsScripts } from "@/components/AnalyticsScripts";
import { CookieBanner } from "@/components/CookieBanner";
import { PostHogInit } from "@/components/PostHogInit";
import { LanguageProvider } from "@/lib/i18n";
import { GetAppButton } from "@/components/GetAppButton";
import { NativePushOnboard } from "@/components/NativePushOnboard";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  metadataBase: new URL("https://www.washio.gr"),
  title: "Washio | Κράτηση πλυσίματος αυτοκινήτου κοντά σου",
  description: "Βρες πλυντήριο αυτοκινήτων κοντά σου, δες τιμές, αξιολογήσεις και ελεύθερες ώρες και κλείσε εύκολα και γρήγορα.",
  // iOS Safari Smart App Banner (μπάρα «Άνοιγμα / Λήψη» πάνω από τη σελίδα)
  itunes: { appId: "6785925766" },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html
      lang="el"
      className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`}
    >
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover" />
        <meta name="theme-color" content="#10182A" />
        <meta name="apple-mobile-web-app-capable" content="yes" />
        <meta name="mobile-web-app-capable" content="yes" />
        <meta name="apple-mobile-web-app-status-bar-style" content="black-translucent" />
        <meta name="apple-mobile-web-app-title" content="Washio" />
        <link rel="apple-touch-icon" href="/washio-logo.png" />
        {/* Γρηγορότερος χάρτης: έτοιμες συνδέσεις σε Google Maps & Supabase πριν χρειαστούν */}
        <link rel="preconnect" href="https://maps.googleapis.com" />
        <link rel="preconnect" href="https://maps.gstatic.com" crossOrigin="" />
        <link rel="preconnect" href={process.env.NEXT_PUBLIC_SUPABASE_URL} crossOrigin="" />
      </head>
      <body className="min-h-full flex flex-col">
        <LanguageProvider>
          <CapacitorInit />
          <LastLoginTracker />
          <RegistrationTracker />
          <AppOpenTracker />
          <GuestPushPrompt />
          {children}
          <GetAppButton />
          <NativePushOnboard />
          <MapsPreloader />
          <Analytics />
          <AnalyticsScripts />
          <CookieBanner />
          <PostHogInit />
        </LanguageProvider>
      </body>
    </html>
  );
}
