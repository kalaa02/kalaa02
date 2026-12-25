import { useState } from 'react'
import { ArrowRight, Lock, Mail, ShieldCheck, WifiOff, Zap } from 'lucide-react'
import { Button, Field, Input } from '../components/ui'
import { getState, login, setPassword, startRealData, toast, useStore } from '../data/store'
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
  const local = users.find((x) => normalize(x.email) === normalize(email))
  const [manualCreate, setManualCreate] = useState(false)
  // téléphone vierge, sans pharmacie en ligne : création d'une nouvelle pharmacie
  const [newPharmacy, setNewPharmacy] = useState(false)
  const [pharmacyName, setPharmacyName] = useState('')
  const [managerName, setManagerName] = useState('')
  const firstTime = newPharmacy || manualCreate || (!!local && !local.passwordHash)
  const [pwd2, setPwd2] = useState('')
  const [progress, setProgress] = useState('')

  const cloudMessage = (code: string) => ({
    'not-invited': "Cet e-mail n'a pas été invité par le Responsable de la pharmacie.",
    'wrong-password': 'E-mail ou mot de passe incorrect. Première connexion sur ce téléphone ? Utilisez le lien ci-dessous.',
    'no-account': 'Aucun compte pour cet e-mail. Première connexion ? Utilisez le lien ci-dessous.',
    'popup-blocked': 'La fenêtre Google a été bloquée par le navigateur. Autorisez les fenêtres pour ce site, puis réessayez.',
    'weak-password': `Mot de passe trop faible (au moins ${MIN_PASSWORD} caractères).`,
    offline: 'Pas de connexion Internet : elle est nécessaire pour la première connexion sur ce téléphone.',
  } as Record<string, string>)[code] ?? `Connexion impossible (${code}). Réessayez.`

  const notOnlineYet = () => !cloudOn && getState().users.some((x) => !isDemoUser(x.email))
  const NOT_ONLINE = "Ce téléphone contient des données qui ne sont pas encore en ligne. Le Responsable doit d'abord les mettre en ligne : Administration → En ligne."

  /** Connexion avec Google : le compte Google doit avoir la même adresse que celle invitée par le Responsable. */
  const google = async () => {
    setErr('')
    if (!navigator.onLine) return setErr(cloudMessage('offline'))
    if (notOnlineYet()) return setErr(NOT_ONLINE)
    setLoading(true); setProgress('Connexion avec Google…')
    try {
      const cloud = await import('../data/cloud')
      let mail: string
      try { mail = await cloud.cloudSignInGoogle() } catch (x) {
        setLoading(false); setProgress('')
        if (x instanceof cloud.CloudFailure) {
          if (x.code === 'cancelled') return
          if (x.code === 'not-invited') return setErr("Ce compte Google n'a pas été invité par le Responsable. Utilisez le compte Google de l'adresse invitée, ou demandez une invitation.")
          if (/28444|developer console|DEVELOPER_ERROR|\b10\b/i.test(x.message)) return setErr("Google n'autorise pas encore l'application Android : le Responsable doit l'enregistrer dans Firebase (empreinte SHA-1). En attendant, connectez-vous avec e-mail et mot de passe.")
          return setErr(cloudMessage(x.code))
        }
        throw x
      }
      let user = getState().users.find((x) => normalize(x.email) === mail)
      if (!cloudOn) {
        setProgress('Téléchargement des données de la pharmacie…')
        user = await cloud.downloadAll(mail, (n) => setProgress(`Téléchargement des données de la pharmacie… ${n}`))
      }
      setLoading(false); setProgress('')
      if (!user || !user.active) return setErr(cloudMessage('not-invited'))
      login(user.id)
    } catch (x) {
      console.error(x)
      setLoading(false); setProgress('')
      setErr('Connexion Google impossible. Vérifiez Internet et réessayez.')
    }
  }

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    setErr('')
    setLoading(true)
    const fail = (m = 'Identifiants incorrects. Vérifiez votre e-mail et votre mot de passe.') => { setLoading(false); setProgress(''); setErr(m) }
    const mail = email.trim().toLowerCase()
    try {
      const u = local
      if (newPharmacy) {
        if (!pharmacyName.trim() || !managerName.trim()) return fail('Indiquez le nom de la pharmacie et votre nom.')
        if (pwd.length < MIN_PASSWORD) return fail(`Choisissez un mot de passe d'au moins ${MIN_PASSWORD} caractères.`)
        if (pwd !== pwd2) return fail('Les deux mots de passe ne sont pas identiques.')
        startRealData({ pharmacyName: pharmacyName.trim(), managerName: managerName.trim(), email: mail, password: await hashPassword(pwd) })
        toast('Pharmacie créée. Pour travailler à plusieurs : Administration → En ligne.', 'success')
        setLoading(false); return
      }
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
      // 2. Téléphone non synchronisé, compte local sans mot de passe : première connexion locale
      if (u && !cloudOn && !manualCreate) {
        setPassword(u.id, await hashPassword(pwd))
        toast('Mot de passe enregistré. Retenez-le bien.', 'success')
        setLoading(false); login(u.id); return
      }
      // 3. Connexion en ligne (nouveau téléphone, ou première connexion d'un collègue)
      if (!navigator.onLine) return fail(cloudMessage('offline'))
      if (notOnlineYet()) return fail(NOT_ONLINE)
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
    <div className="min-h-full grid lg:grid-cols-[1.1fr_1fr] pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]">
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
            {newPharmacy && <>
              <p className="text-sm text-primary bg-primary-50 rounded-xl px-3 py-2">Nouvelle pharmacie sur ce téléphone : vous en serez le Responsable. Si votre pharmacie est déjà en ligne, connectez-vous plutôt avec votre compte.</p>
              <Field label="Nom de la pharmacie"><Input required value={pharmacyName} onChange={(e) => setPharmacyName(e.target.value)} className="h-11" /></Field>
              <Field label="Votre nom"><Input required value={managerName} onChange={(e) => setManagerName(e.target.value)} className="h-11" autoComplete="name" /></Field>
            </>}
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
              {!newPharmacy && <p className="text-sm text-primary bg-primary-50 rounded-xl px-3 py-2">Première connexion : choisissez votre mot de passe (au moins {MIN_PASSWORD} caractères). Votre e-mail doit avoir été invité par le Responsable.</p>}
              <Field label="Confirmez le mot de passe">
                <div className="relative">
                  <Lock className="absolute left-3 top-1/2 -translate-y-1/2 size-4 text-slate-400" />
                  <Input type="password" required value={pwd2} onChange={(e) => setPwd2(e.target.value)} placeholder="••••••••" className="pl-9 h-11" autoComplete="new-password" />
                </div>
              </Field>
            </>}
            {progress && <p className="text-sm text-slate-600 bg-slate-50 rounded-xl px-3 py-2 animate-pulse">{progress}</p>}
            {err && <p className="text-sm text-danger bg-red-50 rounded-xl px-3 py-2 ring-1 ring-red-100">{err}</p>}
            <Button size="lg" className="w-full" disabled={loading}>{loading ? 'Connexion…' : <>{newPharmacy ? 'Créer la pharmacie' : 'Se connecter'} <ArrowRight className="size-4" /></>}</Button>
            {!newPharmacy && <button type="button" onClick={() => { setManualCreate(!manualCreate); setErr('') }} className="w-full text-center text-sm font-medium text-primary">
              {manualCreate ? 'J’ai déjà un mot de passe' : 'Première connexion sur ce téléphone ? Créer mon mot de passe'}
            </button>}
            {!newPharmacy && <>
              <div className="flex items-center gap-3 text-xs text-slate-400"><span className="h-px flex-1 bg-slate-200" /> ou <span className="h-px flex-1 bg-slate-200" /></div>
              <Button type="button" size="lg" variant="secondary" className="w-full" disabled={loading} onClick={google}>
                <svg viewBox="0 0 24 24" className="size-5"><path fill="#4285F4" d="M22.5 12.2c0-.8-.1-1.4-.2-2H12v3.9h5.9c-.2 1.3-1 3.1-2.9 4.3l4.4 3.4c2.6-2.4 3.1-5.9 3.1-9.6z" /><path fill="#34A853" d="M12 23c3 0 5.4-1 7.3-2.7l-4.4-3.4c-1 .7-2.4 1.2-3.9 1.2-3 0-5.5-2-6.4-4.7l-4.5 3.5C2.1 20.5 6.7 23 12 23z" /><path fill="#FBBC05" d="M5.6 13.4c-.2-.7-.4-1.4-.4-2.2s.1-1.5.4-2.2L1.1 5.6C.4 7.3 0 9.1 0 11.2s.4 3.9 1.1 5.6z" /><path fill="#EA4335" d="M12 4.6c1.7 0 3.2.6 4.4 1.7L20.2 2.6C18 .9 15.2 0 12 0 6.7 0 2.1 2.5 1.1 5.6l4.5 3.4C6.5 6.6 9 4.6 12 4.6z" /></svg>
                Continuer avec Google
              </Button>
            </>}
            {users.length === 0 && !cloudOn && <button type="button" onClick={() => { setNewPharmacy(!newPharmacy); setManualCreate(false); setErr('') }} className="w-full text-center text-xs text-slate-500 underline-offset-2 hover:underline">
              {newPharmacy ? 'Retour à la connexion' : 'Pas encore de pharmacie en ligne ? Créer une nouvelle pharmacie sur ce téléphone'}
            </button>}
          </form>

        </div>
      </div>
    </div>
  )
}
