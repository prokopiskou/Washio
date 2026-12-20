'use client'

import { Suspense, useState, useEffect, useRef } from 'react'
import { readAcq, withAcq } from '@/lib/acq'
import { useRouter, useSearchParams } from 'next/navigation'
import { ChevronLeft } from 'lucide-react'
import { createClient } from '@/lib/supabase/client'
import { signInWithProvider, isNativeApp } from '@/lib/native-auth'
import { GoogleWebButton } from '@/components/GoogleWebButton'
import { readLastLogin, type LoginMethod } from '@/lib/last-login'
import { WashioLoader } from '@/components/WashioLoader'
import { useT } from '@/lib/i18n'

const T = {
  el: {
    checkEmail: 'Έλεγξε το email σου',
    welcomeTitle: 'Πάρε το κουπόνι σου −3€',
    welcomeSub: 'για το πρώτο σου πλύσιμο',
    loginRegister: 'Είσοδος / Εγγραφή',
    sentCode: (email: string) => `Στείλαμε κωδικό στο ${email}`,
    noPassword: 'Χωρίς κωδικό — μόνο το email σου',
    emailPlaceholder: 'Email',
    sending: 'Αποστολή...',
    sendCode: 'Αποστολή κωδικού',
    continueGuest: 'Δες πρώτα τα πλυντήρια →',
    or: 'ή',
    lastUsed: 'Τελευταία φορά',
    continueApple: 'Συνέχεια με Apple',
    continueGoogle: 'Συνέχεια με Google',
    continueFacebook: 'Συνέχεια με Facebook',
    otpPlaceholder: 'Κωδικός 8 ψηφίων',
    verifying: 'Επαλήθευση...',
    login: 'Είσοδος',
    changeEmail: 'Αλλαγή email',
    codeOnWay: 'Ο κωδικός έρχεται στο email σου — βάλ\' τον εδώ μόλις φτάσει.',
    resendCode: 'Αποστολή νέου κωδικού',
    resendIn: (s: string) => `Νέος κωδικός σε ${s}`,
    checkSpam: 'Ο κωδικός μπορεί να αργήσει έως 1 λεπτό. Δες και στα «Ανεπιθύμητα» / «Προωθήσεις».',
    wrongCode: 'Λάθος κωδικός. Δοκίμασε ξανά.',
    somethingWrong: 'Κάτι πήγε στραβά. Δοκίμασε ξανά.',
    networkSlow: 'Η σύνδεση αργεί. Έλεγξε το ίντερνετ και δοκίμασε ξανά.',
    loading: 'Φόρτωση...',
  },
  en: {
    checkEmail: 'Check your email',
    welcomeTitle: 'Get your €3 coupon',
    welcomeSub: 'for your first wash',
    loginRegister: 'Sign in / Sign up',
    sentCode: (email: string) => `We sent a code to ${email}`,
    noPassword: 'No password — just your email',
    emailPlaceholder: 'Email',
    sending: 'Sending...',
    sendCode: 'Send code',
    continueGuest: 'See car washes first →',
    or: 'or',
    lastUsed: 'Last used',
    continueApple: 'Continue with Apple',
    continueGoogle: 'Continue with Google',
    continueFacebook: 'Continue with Facebook',
    otpPlaceholder: '8-digit code',
    verifying: 'Verifying...',
    login: 'Sign in',
    changeEmail: 'Change email',
    codeOnWay: 'Your code is on its way — enter it here as soon as it arrives.',
    resendCode: 'Send new code',
    resendIn: (s: string) => `New code in ${s}`,
    checkSpam: 'The code can take up to 1 minute. Check Spam / Promotions too.',
    wrongCode: 'Wrong code. Please try again.',
    somethingWrong: 'Something went wrong. Please try again.',
    networkSlow: 'Connection is slow. Check your internet and try again.',
    loading: 'Loading...',
  },
}

function safeRedirect(raw: string | null): string {
  if (!raw) return '/'
  let path = raw
  if (/^https?:\/\//i.test(path)) {
    try { const u = new URL(path); path = u.pathname + u.search } catch { return '/' }
  }
  if (!path.startsWith('/') || path.startsWith('//') || path.startsWith('/\\')) return '/'
  return path
}

function LoginPageContent() {
  const router = useRouter()
  const t = useT(T)
  const params = useSearchParams()
  // Μόνο μονοπάτια του ίδιου site: όχι //evil.com, όχι σχήματα, όχι κακά URLs
  // (πριν: new URL(...) σε κακό param = λευκή οθόνη· '//x' = open redirect).
  const redirectUrl = safeRedirect(params.get('redirect'))
  const isWelcome = params.get('welcome') === '1'
  // Νέα εγγραφή από κινητό browser (welcome) → πρώτα «Κατέβασε την εφαρμογή, κράτα το −3€ σου»
  // (/app-coupon, με διακριτικό «Συνέχεια στο web»). Το −3€ ισχύει και στο web.
  // Όχι αν πάει σε συγκεκριμένη σελίδα (κράτηση/πλυντήριο) ή αν είναι ήδη στην εφαρμογή.
  const afterLogin = (): string => {
    try {
      if (isWelcome && (redirectUrl === '/' || redirectUrl.startsWith('/map')) && !isNativeApp()
        && /iphone|ipad|ipod|android/i.test(navigator.userAgent || '')) return '/app-coupon'
    } catch { /* ignore */ }
    return redirectUrl
  }

  const [email, setEmail] = useState('')
  // «Τελευταία φορά»: με ποιον τρόπο συνδέθηκε στην προηγούμενη σύνδεση (localStorage).
  const [lastMethod, setLastMethod] = useState<LoginMethod | null>(null)
  useEffect(() => {
    const l = readLastLogin()
    if (!l) return
    setLastMethod(l.m)
    if (l.m === 'email' && l.e) setEmail(prev => prev || l.e)
  }, [])
  // Paste/autofill στο iOS WebView δεν πυροδοτεί πάντα onChange → διαβάζουμε και
  // απευθείας από το input. Καθαρίζουμε κενά/αόρατους χαρακτήρες από το copy-paste.
  const emailRef = useRef<HTMLInputElement>(null)
  const cleanEmail = (v: string) => v.replace(/[\s\u200B-\u200D\uFEFF\u00A0]/g, '')
  const syncEmail = () => { const v = emailRef.current?.value; if (v != null) setEmail(cleanEmail(v)) }
  const [otp, setOtp] = useState('')
  const [loading, setLoading] = useState(false)
  const [sent, setSent] = useState(false)
  const [error, setError] = useState('')
  const [info, setInfo] = useState('')
  // Περιθώριο πριν από νέο κωδικό: κάθε νέα αποστολή ακυρώνει την προηγούμενη και το
  // Supabase επιτρέπει 1 email/λεπτό → όποιος πατούσε συνέχεια «νέο κωδικό» έπαιρνε 429 ή
  // έβαζε τον παλιό κωδικό που πλέον δεν ισχύει. 60″ αντίστροφη μέτρηση.
  const RESEND_SECONDS = 60
  const [cooldown, setCooldown] = useState(0)
  const lastSentTo = useRef('')
  useEffect(() => {
    if (cooldown <= 0) return
    const tm = setTimeout(() => setCooldown(c => c - 1), 1000)
    return () => clearTimeout(tm)
  }, [cooldown])
  const startCooldown = () => setCooldown(RESEND_SECONDS)
  // Google web sign-in (GIS + signInWithIdToken) → όχι supabase στην οθόνη Google.
  // Μόνο σε browser (όχι native) και μόνο αν έχει οριστεί το client id (feature-flag).
  const [showGoogleWeb, setShowGoogleWeb] = useState(false)
  // Android app: η επιστροφή από Google/Apple/Facebook (gr.washio.app://auth-callback) ΔΕΝ πιάνεται —
  // το AndroidManifest δεν έχει δηλώσει το scheme → ο χρήστης κολλούσε σε λευκή σελίδα supabase.co.
  // Μέχρι τη νέα έκδοση Android: μόνο email (κωδικός). iOS / web: όπως πριν.
  const [hideSocial, setHideSocial] = useState(false)
  useEffect(() => {
    setShowGoogleWeb(!isNativeApp() && !!process.env.NEXT_PUBLIC_GOOGLE_CLIENT_ID)
    try {
      const cap = (window as unknown as { Capacitor?: { getPlatform?: () => string } }).Capacitor
      if (isNativeApp() && cap?.getPlatform?.() === 'android') {
        // Από την έκδοση 1.0.5 (versionCode 6) το scheme είναι δηλωμένο → τα κουμπιά επιστρέφουν αυτόματα.
        setHideSocial(true)
        import('@capacitor/app').then(({ App }) => App.getInfo())
          .then(info => { if ((Number(info.build) || 0) >= 6) setHideSocial(false) })
          .catch(() => {})
      }
    } catch { /* ignore */ }
  }, [])

  // Demo λογαριασμός για το App Review (bypass OTP με σταθερό κωδικό).
  const DEMO_EMAIL = 'appreview@washio.gr'
  const isDemo = email.trim().toLowerCase() === DEMO_EMAIL

  useEffect(() => {
    const checkSession = async () => {
      const supabase = createClient()
      const { data } = await supabase.auth.getSession()
      if (data.session) router.replace(redirectUrl)
    }
    checkSession()
  }, [])

  // Ασφάλεια: κανένα auth request δεν κολλάει το loading για πάντα. Αν αργήσει
  // πάνω από 20s (π.χ. στιγμιαίο πρόβλημα δικτύου/WebView), κόβεται με σφάλμα
  // αντί για ατέρμονο spinner.
  const withTimeout = <T,>(p: Promise<T>, ms = 20000): Promise<T> =>
    Promise.race([
      p,
      new Promise<T>((_, reject) => setTimeout(() => reject(new Error('timeout')), ms)),
    ])

  const handleSendOtp = async () => {
    // Πάντα η ΤΡΕΧΟΥΣΑ τιμή του πεδίου (όχι μόνο το state που μπορεί να «έχασε» το paste).
    const current = cleanEmail(emailRef.current?.value ?? email)
    if (current !== email) setEmail(current)
    if (!current) return
    const email_ = current
    setError('')
    // Μέσα στο περιθώριο για ΙΔΙΟ email → καμία νέα αποστολή, απλώς στο πεδίο κωδικού.
    if (cooldown > 0 && lastSentTo.current === email_.toLowerCase()) { setSent(true); return }
    if (loading) return
    // Demo: δεν στέλνουμε πραγματικό email — προχωράμε κατευθείαν στην οθόνη κωδικού.
    if (email_.toLowerCase() === DEMO_EMAIL) {
      setSent(true)
      return
    }
    setLoading(true)
    lastSentTo.current = email_.toLowerCase()
    startCooldown()
    // Ο server στέλνει το email ΠΡΙΝ απαντήσει — αν η απάντηση αργεί (SMTP/δίκτυο),
    // ο κωδικός έχει ήδη φύγει. Άρα: αν σε ~3.5s δεν έχουμε απάντηση, πάμε ΑΜΕΣΩΣ
    // στο πεδίο κωδικού (πριν: ο χρήστης έπαιρνε τον κωδικό αλλά έμενε στο spinner).
    let settled = false
    const supabase = createClient()
    const req = supabase.auth.signInWithOtp({
      email: email_.toLowerCase(),
      // data → user_metadata ΚΑΤΑ τη δημιουργία του λογαριασμού: η παραλλαγή A/B
      // καταγράφεται εδώ, στον browser που ήρθε από τη διαφήμιση, ακόμα κι αν ο
      // κωδικός επαληθευτεί αλλού.
      options: { shouldCreateUser: true, emailRedirectTo: undefined, ...(readAcq() ? { data: readAcq()! } : {}) },
    })
    const early = setTimeout(() => {
      if (settled) return
      setSent(true); setLoading(false); setInfo(t.codeOnWay)
    }, 3500)
    try {
      const { error } = await withTimeout(req, 30000)
      settled = true
      if (error) {
        // Όριο αποστολών (μόλις στάλθηκε κωδικός) → μείνε στο πεδίο κωδικού.
        const rate = (error as { status?: number }).status === 429 || /security purposes|rate limit/i.test(error.message)
        if (rate) { setSent(true); setInfo(t.codeOnWay); return }
        // Πραγματικό σφάλμα (π.χ. λάθος email) → γύρνα πίσω με μήνυμα (και επιτρέπεται άμεσα νέα προσπάθεια).
        setCooldown(0); lastSentTo.current = ''
        setSent(false); setInfo(''); setError(error.message); return
      }
      setSent(true); setError('')
    } catch {
      settled = true
      // Timeout: μείνε στο πεδίο κωδικού — το email πιθανότατα έχει ήδη φτάσει.
      setSent(true); setInfo(t.codeOnWay)
    } finally {
      clearTimeout(early)
      setLoading(false)
    }
  }

  const handleVerifyOtp = async () => {
    if (!otp || otp.length < 8) return
    setLoading(true)
    setError('')
    try {
      const supabase = createClient()

      // Demo bypass: ανταλλαγή σταθερού κωδικού με έγκυρο session token.
      if (isDemo) {
        const res = await withTimeout(fetch('/api/auth/demo', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ code: otp }),
        }))
        const data = await res.json()
        if (!res.ok || !data.tokenHash) { setError(t.wrongCode); return }
        const { error } = await withTimeout(supabase.auth.verifyOtp({ token_hash: data.tokenHash, type: 'email' }))
        if (error) { setError(t.wrongCode); return }
        router.push(afterLogin())
        return
      }

      const { error } = await withTimeout(supabase.auth.verifyOtp({
        email: email.trim().toLowerCase(),
        token: otp,
        type: 'email',
      }))
      if (error) { setError(t.wrongCode); return }
      router.push(afterLogin())
    } catch {
      setError(t.networkSlow)
    } finally {
      setLoading(false)
    }
  }

  const getOauthRedirect = () => {
    const base = 'https://washio.gr'
    const target = afterLogin()
    const path = target.startsWith('/') ? target : '/' + target
    // Η παραλλαγή A/B ταξιδεύει στο URL επιστροφής (Google/Apple μπορεί να
    // επιστρέψουν σε άλλο browser χωρίς τα cookies μας).
    return `${base}${withAcq(path)}`
  }

  const LastBadge = ({ m, dark }: { m: LoginMethod; dark?: boolean }) => lastMethod === m ? (
    <span className={`pointer-events-none absolute -top-2 right-3 text-[10px] font-semibold px-2 py-0.5 rounded-full shadow-sm ${dark ? 'bg-white text-gray-900' : 'bg-[#19A8C7] text-white'}`}>
      {t.lastUsed}
    </span>
  ) : null

  const handleGoogleLogin = () => signInWithProvider(createClient(), 'google', getOauthRedirect())
  const handleFacebookLogin = () => signInWithProvider(createClient(), 'facebook', getOauthRedirect())
  const handleAppleLogin = () => signInWithProvider(createClient(), 'apple', getOauthRedirect())

  return (
    <main className="min-h-screen bg-white flex flex-col items-center justify-start">
      <div className="w-full max-w-md px-5">

        {/* Back — σελίδα χωρίς bottom nav */}
        <div className="pt-[calc(var(--safe-top)+12px)] -mb-8">
          <button
            onClick={() => (window.history.length > 1 ? router.back() : router.push('/'))}
            aria-label="Back"
            className="w-10 h-10 -ml-1 rounded-full bg-white border border-gray-100 flex items-center justify-center text-gray-900"
          >
            <ChevronLeft size={18} />
          </button>
        </div>

        <div className="pt-[calc(var(--safe-top)+16px)] pb-8 flex flex-col items-center">
          <img src="/washio_logo.png" alt="Washio" className="h-16 w-auto mb-5" />
          <h1 className="text-lg font-semibold text-gray-900">
            {sent ? t.checkEmail : t.loginRegister}
          </h1>
          <p className="text-xs text-gray-400 mt-1">
            {sent ? t.sentCode(email) : t.noPassword}
          </p>
        </div>

        {isWelcome && !sent && (
          <div className="bg-gray-900 rounded-2xl px-5 py-4 mb-5 flex items-center gap-3">
            <span className="text-2xl">🎁</span>
            <div>
              <p className="text-[15px] font-bold text-white leading-tight">{t.welcomeTitle}</p>
              <p className="text-[12px] text-white/60 mt-0.5">{t.welcomeSub}</p>
            </div>
          </div>
        )}

        {!sent ? (
          <div className="flex flex-col gap-2.5">
            <input
              ref={emailRef}
              type="email"
              inputMode="email"
              autoComplete="email"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={email}
              onChange={e => setEmail(cleanEmail(e.target.value))}
              onInput={syncEmail}
              onPaste={() => setTimeout(syncEmail, 0)}
              onBlur={syncEmail}
              placeholder={t.emailPlaceholder}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-900 placeholder-gray-300 focus:outline-none focus:border-gray-400"
              onKeyDown={e => e.key === 'Enter' && handleSendOtp()}
              autoFocus
            />

            {error && <p className="text-xs text-red-500 text-center">{error}</p>}

            <div className="relative">
              <button
                onClick={handleSendOtp}
                disabled={loading}
                className="w-full bg-gray-900 text-white text-sm font-medium py-3 rounded-xl disabled:opacity-40"
              >
                {loading ? t.sending : t.sendCode}
              </button>
              <LastBadge m="email" />
            </div>

            {/* Από checkout (redirect → /booking) ΔΕΝ δίνουμε «συνέχεια ως επισκέπτης»: η κράτηση
                θέλει λογαριασμό, και το κουμπί τον έβγαζε από τη ροή χάνοντας την ώρα που διάλεξε. */}
            {!/\/(booking|gift)/.test(String(params.get('redirect') || '')) && (
              <button
                onClick={() => { let native = false; try { native = !!(window as { Capacitor?: { isNativePlatform?: () => boolean } }).Capacitor?.isNativePlatform?.() } catch { /* web */ } router.push(native ? '/map' : redirectUrl.startsWith('/map') ? redirectUrl : '/') }}
                className="w-full text-xs text-gray-400 text-center py-2"
              >
                {t.continueGuest}
              </button>
            )}

            {!hideSocial && (<>
            <div className="flex items-center gap-3 my-1">
              <div className="flex-1 h-px bg-gray-100" />
              <span className="text-xs text-gray-300">{t.or}</span>
              <div className="flex-1 h-px bg-gray-100" />
            </div>

            <div className="relative">
            <button
              onClick={handleAppleLogin}
              className={`w-full bg-black text-white text-sm py-3 rounded-xl flex items-center justify-center gap-2 ${lastMethod === 'apple' ? 'ring-2 ring-[#19A8C7] ring-offset-2' : ''}`}
            >
              <svg width="15" height="15" viewBox="0 0 24 24" fill="white">
                <path d="M17.05 12.04c-.03-2.6 2.12-3.85 2.22-3.91-1.21-1.77-3.1-2.02-3.77-2.04-1.6-.16-3.13.94-3.94.94-.81 0-2.07-.92-3.41-.89-1.75.03-3.37 1.02-4.27 2.59-1.82 3.16-.47 7.84 1.31 10.41.87 1.26 1.9 2.67 3.25 2.62 1.3-.05 1.8-.84 3.37-.84 1.57 0 2.02.84 3.4.81 1.4-.02 2.29-1.28 3.15-2.55 1-1.46 1.41-2.88 1.43-2.95-.03-.01-2.74-1.05-2.77-4.17zM14.6 4.42c.72-.87 1.2-2.08 1.07-3.29-1.03.04-2.28.69-3.02 1.56-.66.77-1.24 2-1.08 3.18 1.15.09 2.32-.58 3.03-1.45z"/>
              </svg>
              {t.continueApple}
            </button>
            <LastBadge m="apple" />
            </div>

            <div className={`relative ${lastMethod === 'google' ? 'rounded-xl ring-2 ring-[#19A8C7] ring-offset-2' : ''}`}>
            {showGoogleWeb ? (
              <GoogleWebButton redirectUrl={afterLogin()}label={t.continueGoogle} />
            ) : (
              <button
                onClick={handleGoogleLogin}
                className="w-full border border-gray-200 text-gray-700 text-sm py-3 rounded-xl flex items-center justify-center gap-2"
              >
                <svg width="14" height="14" viewBox="0 0 24 24">
                  <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92c-.26 1.37-1.04 2.53-2.21 3.31v2.77h3.57c2.08-1.92 3.28-4.74 3.28-8.09z"/>
                  <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z"/>
                  <path fill="#FBBC05" d="M5.84 14.09c-.22-.66-.35-1.36-.35-2.09s.13-1.43.35-2.09V7.07H2.18C1.43 8.55 1 10.22 1 12s.43 3.45 1.18 4.93l2.85-2.22.81-.62z"/>
                  <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z"/>
                </svg>
                {t.continueGoogle}
              </button>
            )}
            <LastBadge m="google" />
            </div>

            <div className="relative">
            <button
              onClick={handleFacebookLogin}
              className={`w-full border border-gray-200 text-gray-700 text-sm py-3 rounded-xl flex items-center justify-center gap-2 ${lastMethod === 'facebook' ? 'ring-2 ring-[#19A8C7] ring-offset-2' : ''}`}
            >
              <svg width="14" height="14" viewBox="0 0 24 24" fill="#1877F2">
                <path d="M24 12.073c0-6.627-5.373-12-12-12s-12 5.373-12 12c0 5.99 4.388 10.954 10.125 11.854v-8.385H7.078v-3.47h3.047V9.43c0-3.007 1.792-4.669 4.533-4.669 1.312 0 2.686.235 2.686.235v2.953H15.83c-1.491 0-1.956.925-1.956 1.874v2.25h3.328l-.532 3.47h-2.796v8.385C19.612 23.027 24 18.062 24 12.073z"/>
              </svg>
              {t.continueFacebook}
            </button>
            <LastBadge m="facebook" />
            </div>
            </>)}
          </div>
        ) : (
          <div className="flex flex-col gap-2.5">
            <input
              type="text"
              inputMode="numeric"
              value={otp}
              onChange={e => setOtp(e.target.value.replace(/\D/g, '').slice(0, 8))}
              placeholder={t.otpPlaceholder}
              className="w-full border border-gray-200 rounded-xl px-4 py-3 text-sm text-gray-900 placeholder-gray-300 focus:outline-none focus:border-gray-400 text-center tracking-widest text-lg font-medium"
              onKeyDown={e => e.key === 'Enter' && handleVerifyOtp()}
              autoFocus
            />

            {info && !error && <p className="text-xs text-gray-500 text-center leading-snug">{info}</p>}
            {error && <p className="text-xs text-red-500 text-center">{error}</p>}

            <button
              onClick={handleVerifyOtp}
              disabled={loading || otp.length < 8}
              className="w-full bg-gray-900 text-white text-sm font-medium py-3 rounded-xl disabled:opacity-40"
            >
              {loading ? t.verifying : t.login}
            </button>

            <button
              onClick={() => { setSent(false); setOtp(''); setError(''); setInfo('') }}
              className="text-xs text-gray-400 text-center mt-2"
            >
              {t.changeEmail}
            </button>

            {cooldown > 0 && !error && <p className="text-[11px] text-gray-400 text-center leading-snug">{t.checkSpam}</p>}
            <button
              onClick={handleSendOtp}
              disabled={cooldown > 0 || loading}
              className="text-xs text-blue-500 text-center disabled:text-gray-300"
            >
              {cooldown > 0 ? t.resendIn(`${Math.floor(cooldown / 60)}:${String(cooldown % 60).padStart(2, '0')}`) : t.resendCode}
            </button>
          </div>
        )}

      </div>
    </main>
  )
}

function LoginFallback() {
  const t = useT(T)
  return <div className="min-h-screen flex items-center justify-center"><WashioLoader /></div>
}

export default function LoginPage() {
  return (
    <Suspense fallback={<LoginFallback />}>
      <LoginPageContent />
    </Suspense>
  )
}