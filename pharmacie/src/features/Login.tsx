import { useState } from 'react'
import { ArrowRight, Lock, Mail, ShieldCheck, WifiOff, Zap } from 'lucide-react'
import { Avatar, Button, Field, Input } from '../components/ui'
import { getState, login, setPassword, toast, useStore } from '../data/store'
import { MIN_PASSWORD, hashPassword, isDemoUser, verifyPassword } from '../utils/password'
import { normalize } from '../domain/rules'

export function Login() {
  const users = useStore((s) => s.users.filter((u) => u.active))
  const name = useStore((s) => s.settings.pharmacyName)
  const [email, setEmail] = useState('')
  const [pwd, setPwd] = useState('')
  const [err, setErr] = useState('')
  const [loading, setLoading] = useState(false)

  const cloudOn = useStore((s) => !!s.cloud?.connected)
  const demoUsers = users.filter((u) => isDemoUser(u.email))
  const local = users.find((x) => normalize(x.email) === normalize(email))
  const [manualCreate, setManualCreate] = useState(false)
  const firstTime = manualCreate || (!!local && !local.passwordHash && !isDemoUser(local.email))
  const [pwd2, setPwd2] = useState('')
  const [progress, setProgress] = useState('')

  const cloudMessage = (code: string) => ({
    'not-invited': "Cet e-mail n'a pas été invité par le Responsable de la pharmacie.",
    'wrong-password': 'E-mail ou mot de passe incorrect. Première connexion sur ce téléphone ? Utilisez le lien ci-dessous.',
    'no-account': 'Aucun compte pour cet e-mail. Première connexion ? Utilisez le lien ci-dessous.',
    'weak-password': `Mot de passe trop faible (au moins ${MIN_PASSWORD} caractères).`,
    offline: 'Pas de connexion Internet : elle est nécessaire pour la première connexion sur ce téléphone.',
  } as Record<string, string>)[code] ?? `Connexion impossible (${code}). Réessayez.`

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    setLoading(true)
    const fail = (m = 'Identifiants incorrects. Vérifiez votre e-mail et votre mot de passe.') => { setLoading(false); setProgress(''); setErr(m) }
    const mail = email.trim().toLowerCase()
    try {
      const u = local
      if (firstTime) {
        if (pwd.length < MIN_PASSWORD) return fail(`Choisissez un mot de passe d'au moins ${MIN_PASSWORD} caractères.`)
        if (pwd !== pwd2) return fail('Les deux mots de passe ne sont pas identiques.')
      }
      // 1. Mot de passe déjà connu de ce téléphone (fonctionne hors ligne)
      if (u?.passwordHash && u.passwordSalt && !manualCreate) {
        if (!(await verifyPassword(pwd, u.passwordHash, u.passwordSalt))) return fail()
        if (cloudOn && navigator.onLine) import('../data/cloud').then((c) => c.cloudSignIn(mail, pwd, false)).catch(() => {})
        setLoading(false); login(u.id); return
      }
      if (u && isDemoUser(u.email)) {
        if (pwd.length < 4) return fail()
        setLoading(false); login(u.id); return
      }
      // 2. Téléphone non synchronisé, compte local sans mot de passe : première connexion locale
      if (u && !cloudOn && !manualCreate) {
        setPassword(u.id, await hashPassword(pwd))
        toast('Mot de passe enregistré. Retenez-le bien.', 'success')
        setLoading(false); login(u.id); return
      }
      // 3. Connexion en ligne (nouveau téléphone, ou première connexion d'un collègue)
      if (!navigator.onLine) return fail(cloudMessage('offline'))
      if (!cloudOn && getState().users.some((x) => !isDemoUser(x.email)))
        return fail("Ce téléphone contient des données qui ne sont pas encore en ligne. Le Responsable doit d'abord les mettre en ligne : Administration → En ligne.")
      const cloud = await import('../data/cloud')
      setProgress('Connexion…')
      try { await cloud.cloudSignIn(mail, pwd, firstTime) } catch (x) {
        if (x instanceof cloud.CloudFailure) return fail(cloudMessage(x.code))
        throw x
      }
      let user = getState().users.find((x) => normalize(x.email) === mail)
      if (!cloudOn) {
        setProgress('Téléchargement des données de la pharmacie…')
        user = await cloud.downloadAll(mail, (n) => setProgress(`Téléchargement des données de la pharmacie… ${n}`))
      }
      if (!user) return fail(cloudMessage('not-invited'))
      setPassword(user.id, await hashPassword(pwd))
      if (firstTime) toast('Mot de passe enregistré. Retenez-le bien.', 'success')
      setLoading(false); setProgress(''); login(user.id)
    } catch (x) {
      console.error(x)
      fail('Connexion impossible. Vérifiez Internet et réessayez.')
    }
  }

  return (
    <div className="min-h-full grid lg:grid-cols-[1.1fr_1fr]">
      <div className="relative hidden lg:flex flex-col justify-between bg-hero text-white p-12 overflow-hidden">
        <div className="absolute -right-24 -top-24 size-96 rounded-full bg-white/5 blur-2xl" />
        <div className="absolute right-20 bottom-24 size-64 rounded-full bg-emerald-300/10 blur-3xl" />
        <div className="flex items-center gap-3 relative">
          <span className="grid size-11 place-items-center rounded-2xl bg-white/15 ring-1 ring-white/25">
            <svg viewBox="0 0 24 24" className="size-6" fill="white"><path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" /></svg>
          </span>
          <span className="text-xl font-bold tracking-tight">PharmaFlow</span>
        </div>
        <div className="relative max-w-lg">
          <h1 className="text-4xl xl:text-5xl font-bold leading-[1.1] tracking-tight">Votre officine, <span className="text-emerald-300">sous contrôle</span>, même sans connexion.</h1>
          <p className="mt-5 text-white/70 text-lg">Ventes FEFO, lots et péremptions, achats, caisse et inventaires — tout retrouvé instantanément.</p>
          <div className="mt-10 grid grid-cols-3 gap-4">
            {[[Zap, 'Vente en 3 secondes'], [WifiOff, 'Offline-first'], [ShieldCheck, 'Traçabilité totale']].map(([I, t]) => {
              const Icon = I as typeof Zap
              return (
                <div key={t as string} className="rounded-2xl bg-white/10 ring-1 ring-white/15 p-4 backdrop-blur">
                  <Icon className="size-5 text-emerald-300" />
                  <p className="mt-2 text-sm font-medium">{t as string}</p>
                </div>
              )
            })}
          </div>
        </div>
        <p className="relative text-xs text-white/50">{name} · Lubumbashi, RDC</p>
      </div>

      <div className="flex items-center justify-center p-6 sm:p-12">
        <div className="w-full max-w-md anim-fade-up">
          <div className="lg:hidden flex items-center gap-3 mb-8">
            <span className="grid size-11 place-items-center rounded-2xl bg-gradient-to-br from-primary to-navy">
              <svg viewBox="0 0 24 24" className="size-6" fill="white"><path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" /></svg>
            </span>
            <span className="text-xl font-bold tracking-tight text-navy">PharmaFlow</span>
          </div>
          <h2 className="text-2xl font-bold text-navy tracking-tight">Connexion</h2>
          <p className="text-slate-500 mt-1">Accédez à l'espace de travail de la pharmacie.</p>

          <form onSubmit={submit} className="mt-8 space-y-4">
            <Field label="Adresse e-mail">
              <div className="relative">
                <Mail className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                <Input type="email" required value={email} onChange={(e) => setEmail(e.target.value)} placeholder="nom@pharmacie.cd" className="pl-9 h-11" autoComplete="username" />
              </div>
            </Field>
            <Field label="Mot de passe">
              <div className="relative">
                <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                <Input type="password" required value={pwd} onChange={(e) => setPwd(e.target.value)} placeholder="••••••••" className="pl-9 h-11" autoComplete="current-password" />
              </div>
            </Field>
            {firstTime && <>
              <p className="text-sm text-primary bg-primary-50 rounded-xl px-3 py-2">Première connexion : choisissez votre mot de passe (au moins {MIN_PASSWORD} caractères). Votre e-mail doit avoir été invité par le Responsable.</p>
              <Field label="Confirmez le mot de passe">
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                  <Input type="password" required value={pwd2} onChange={(e) => setPwd2(e.target.value)} placeholder="••••••••" className="pl-9 h-11" autoComplete="new-password" />
                </div>
              </Field>
            </>}
            {progress && <p className="text-sm text-slate-600 bg-slate-50 rounded-xl px-3 py-2 animate-pulse">{progress}</p>}
            {err && <p className="text-sm text-danger bg-red-50 rounded-xl px-3 py-2 ring-1 ring-red-100">{err}</p>}
            <Button size="lg" className="w-full" disabled={loading}>{loading ? 'Connexion…' : <>Se connecter <ArrowRight className="size-4" /></>}</Button>
            <button type="button" onClick={() => { setManualCreate(!manualCreate); setErr('') }} className="w-full text-center text-sm font-medium text-primary">
              {manualCreate ? 'J’ai déjà un mot de passe' : 'Première connexion sur ce téléphone ? Créer mon mot de passe'}
            </button>
            {demoUsers.some((u) => u.authProvider === 'google') && <Button type="button" size="lg" variant="secondary" className="w-full" onClick={() => { const g = demoUsers.find((u) => u.authProvider === 'google'); if (g) login(g.id) }}>
              <svg viewBox="0 0 24 24" className="size-5"><path fill="#4285F4" d="M22.5 12.2c0-.8-.1-1.4-.2-2H12v3.9h5.9c-.2 1.3-1 3.1-2.9 4.3l4.4 3.4c2.6-2.4 3.1-5.9 3.1-9.6z" /><path fill="#34A853" d="M12 23c3 0 5.4-1 7.3-2.7l-4.4-3.4c-1 .7-2.4 1.2-3.9 1.2-3 0-5.5-2-6.4-4.7l-4.5 3.5C2.1 20.5 6.7 23 12 23z" /><path fill="#FBBC05" d="M5.6 13.4c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2L1.1 5.6C.4 7.3 0 9.1 0 11.2s.4 3.9 1.1 5.6z" /><path fill="#EA4335" d="M12 4.6c1.7 0 3.2.6 4.4 1.7L20.2 2.6C18 .9 15.2 0 12 0 6.7 0 2.1 2.5 1.1 5.6l4.5 3.4C6.5 6.6 9 4.6 12 4.6z" /></svg>
              Continuer avec Google
            </Button>}
          </form>

          {demoUsers.length > 0 && <div className="mt-10">
            <div className="flex items-center gap-3 text-xs text-slate-400 uppercase tracking-wider font-medium">
              <span className="h-px flex-1 bg-slate-200" /> Comptes de démonstration (fictifs) <span className="h-px flex-1 bg-slate-200" />
            </div>
            <div className="mt-4 grid gap-2">
              {demoUsers.map((u) => (
                <button key={u.id} onClick={() => login(u.id)}
                  className="group flex items-center gap-3 rounded-2xl bg-white px-4 py-3 text-left ring-1 ring-slate-200 hover:ring-primary hover:shadow-lift transition">
                  <Avatar name={u.displayName} className="size-10" />
                  <div className="flex-1 min-w-0">
                    <p className="text-sm font-semibold text-navy">{u.displayName}</p>
                    <p className="text-xs text-slate-500">{u.email}</p>
                  </div>
                  <span className={u.role === 'manager' ? 'text-xs font-medium text-primary' : 'text-xs font-medium text-slate-500'}>{u.role === 'manager' ? 'Responsable' : 'Opérateur'}</span>
                  <ArrowRight className="size-4 text-slate-300 group-hover:text-primary group-hover:translate-x-0.5 transition" />
                </button>
              ))}
            </div>
          </div>}
        </div>
      </div>
    </div>
  )
}
