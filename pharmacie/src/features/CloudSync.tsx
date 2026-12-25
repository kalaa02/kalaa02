import { useEffect, useState, useSyncExternalStore } from 'react'
import { CheckCircle2, Cloud, CloudOff, Copy, ExternalLink, Share2, ShieldCheck, TriangleAlert, Users } from 'lucide-react'
import { Button, Card, Field, Input, Modal, cx } from '../components/ui'
import { getState, toast, useOnline, useStore } from '../data/store'
import { dateTimeFr } from '../domain/format'
import { isDemoUser, verifyPassword } from '../utils/password'
import rules from '../../firestore.rules?raw'

type CloudModule = typeof import('../data/cloud')
const APP_URL = 'https://kalaa02.github.io/kalaa02/'
const CONSOLE_RULES = 'https://console.firebase.google.com/project/pharmaflow-pharmacie-b29fb/firestore/rules'

const noop = () => () => {}
const IDLE = { pending: 0, listening: false } as const

/** Administration → En ligne : mise en ligne des données du téléphone de la pharmacie et état de la synchronisation. */
export function CloudSync() {
  const s = useStore((x) => x)
  const online = useOnline()
  const me = s.users.find((u) => u.id === s.currentUserId)
  const [mod, setMod] = useState<CloudModule | null>(null)
  useEffect(() => { import('../data/cloud').then(setMod) }, [])
  const status = useSyncExternalStore(mod?.subscribeSyncStatus ?? noop, mod?.getSyncStatus ?? (() => IDLE))
  const [rulesDone, setRulesDone] = useState(false)
  const [open, setOpen] = useState(false)
  const demo = s.users.some((u) => isDemoUser(u.email))
  const copy = (text: string, msg: string) => navigator.clipboard?.writeText(text).then(() => toast(msg, 'success'), () => toast('Copie impossible : sélectionnez le texte à la main.', 'danger'))

  if (s.cloud?.connected) return (
    <div className="grid lg:grid-cols-2 gap-6">
      <Card className="p-6">
        <div className="flex items-center gap-3">
          <span className={cx('grid size-12 place-items-center rounded-2xl', online ? 'bg-emerald-50 text-success' : 'bg-amber-50 text-warning')}>{online ? <Cloud className="size-6" /> : <CloudOff className="size-6" />}</span>
          <div>
            <h3 className="font-semibold text-navy">Synchronisation active</h3>
            <p className="text-sm text-slate-500">Compte de ce téléphone : {s.cloud.email}</p>
          </div>
        </div>
        <dl className="mt-5 grid grid-cols-2 gap-3 text-sm">
          <div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-500">Réseau</dt><dd className="font-medium text-navy">{online ? 'En ligne' : 'Hors ligne : envoi au retour du réseau'}</dd></div>
          <div className="rounded-xl bg-slate-50 p-3"><dt className="text-slate-500">Envois en cours</dt><dd className="font-medium text-navy">{status.pending ? `${status.pending} en attente` : 'Aucun'}</dd></div>
          <div className="rounded-xl bg-slate-50 p-3 col-span-2"><dt className="text-slate-500">Dernière réception d'un autre téléphone</dt><dd className="font-medium text-navy">{s.cloud.lastRemoteAt ? dateTimeFr(s.cloud.lastRemoteAt) : '—'}</dd></div>
        </dl>
        {status.lastError && <p className="mt-3 flex gap-2 rounded-xl bg-red-50 ring-1 ring-red-100 p-3 text-sm text-danger"><TriangleAlert className="size-4 shrink-0 mt-0.5" /> Dernière erreur : {status.lastError}{status.lastError === 'permission-denied' && ' — vérifiez les règles de sécurité et que ce compte est bien invité.'}</p>}
        <p className="mt-4 text-xs text-slate-500">Chaque vente, entrée de stock ou dépense est envoyée automatiquement et apparaît sur les autres téléphones en quelques secondes. Sans Internet, tout continue de fonctionner et part dès le retour du réseau.</p>
      </Card>
      <Card className="p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary-50 text-primary"><Users className="size-6" /></span>
          <div><h3 className="font-semibold text-navy">Ajouter un collègue</h3><p className="text-sm text-slate-500">Sur son propre téléphone</p></div>
        </div>
        <ol className="mt-4 space-y-2 text-sm text-slate-600 list-decimal ml-5">
          <li>Onglet <b>Utilisateurs</b> → <b>Inviter</b> : son nom, son e-mail, le rôle.</li>
          <li>Envoyez-lui le lien de l'application.</li>
          <li>Il l'ouvre dans Chrome, l'installe (menu ⋮ → Installer l'application), puis appuie sur <b>« Première connexion sur ce téléphone »</b> et choisit son mot de passe, ou sur <b>« Continuer avec Google »</b> si son adresse invitée est un compte Google.</li>
        </ol>
        <div className="mt-4 flex items-center gap-2 rounded-xl bg-slate-50 ring-1 ring-slate-200 px-3 py-2 font-mono text-sm text-navy">{APP_URL}</div>
        <div className="mt-3 flex flex-wrap gap-2">
          <Button size="sm" variant="secondary" icon={Copy} onClick={() => copy(APP_URL, 'Lien copié.')}>Copier le lien</Button>
          <Button size="sm" variant="secondary" icon={Share2} onClick={() => window.open(`https://wa.me/?text=${encodeURIComponent(`Bonjour, voici l'application de la pharmacie : ${APP_URL}\n1. Ouvre le lien dans Chrome.\n2. Menu ⋮ → « Installer l'application ».\n3. Appuie sur « Première connexion sur ce téléphone », mets ton e-mail et choisis ton mot de passe.`)}`, '_blank')}>Envoyer par WhatsApp</Button>
        </div>
      </Card>
    </div>
  )

  return (
    <div className="space-y-6">
      <Card className="p-6">
        <div className="flex items-center gap-3">
          <span className="grid size-12 place-items-center rounded-2xl bg-primary-50 text-primary"><Cloud className="size-6" /></span>
          <div>
            <h3 className="font-semibold text-navy">Mettre la pharmacie en ligne</h3>
            <p className="text-sm text-slate-500">Pour travailler à plusieurs, chacun sur son téléphone, avec les mêmes données.</p>
          </div>
        </div>
        {demo ? (
          <p className="mt-4 rounded-xl bg-amber-50 ring-1 ring-amber-200 p-3 text-sm text-amber-900">Ce téléphone est encore en mode démonstration. Quittez d'abord la démo : onglet <b>Sauvegarde</b> → <b>Démarrer avec les vraies données</b>.</p>
        ) : (
          <ol className="mt-5 space-y-5">
            <li>
              <p className="font-medium text-navy">1. Publier les règles de sécurité dans Firebase</p>
              <p className="text-sm text-slate-500 mt-1">Elles garantissent que seuls les comptes que vous invitez peuvent voir et modifier les données. Ouvrez Firebase → <b>Firestore Database</b> → onglet <b>Règles</b>, remplacez tout le texte par celui-ci, puis appuyez sur <b>Publier</b>.</p>
              <div className="mt-2 flex flex-wrap gap-2">
                <Button size="sm" icon={Copy} onClick={() => copy(rules, 'Règles copiées : collez-les dans Firebase.')}>Copier les règles</Button>
                <Button size="sm" variant="secondary" icon={ExternalLink} onClick={() => window.open(CONSOLE_RULES, '_blank')}>Ouvrir Firebase</Button>
              </div>
              <details className="mt-2"><summary className="text-xs text-slate-500 cursor-pointer">Voir les règles</summary><pre className="mt-2 max-h-60 overflow-auto rounded-xl bg-slate-900 text-slate-100 p-3 text-[11px] leading-snug">{rules}</pre></details>
              <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={rulesDone} onChange={(e) => setRulesDone(e.target.checked)} className="accent-primary" /> J'ai publié les règles</label>
            </li>
            <li>
              <p className="font-medium text-navy">2. Envoyer les données de ce téléphone</p>
              <p className="text-sm text-slate-500 mt-1">Produits, stock, ventes, factures, dépenses et comptes ({s.products.length} produits, {s.sales.length} ventes). Votre e-mail <b>{me?.email}</b> devient le compte propriétaire. Faites d'abord une sauvegarde (onglet Sauvegarde).</p>
              <Button className="mt-3" icon={ShieldCheck} disabled={!rulesDone || !online || me?.role !== 'manager'} onClick={() => setOpen(true)}>Mettre en ligne</Button>
              {!online && <p className="mt-2 text-xs text-warning">Connexion Internet nécessaire.</p>}
            </li>
          </ol>
        )}
      </Card>
      {open && mod && me && <MigrateModal mod={mod} email={me.email} onClose={() => setOpen(false)} />}
    </div>
  )
}

function MigrateModal({ mod, email, onClose }: { mod: CloudModule; email: string; onClose: () => void }) {
  const [pwd, setPwd] = useState('')
  const [busy, setBusy] = useState('')
  const [err, setErr] = useState('')
  const [existing, setExisting] = useState(false)

  const run = async () => {
    setErr('')
    const me = getState().users.find((u) => u.email === email)!
    if (me.passwordHash && me.passwordSalt && !(await verifyPassword(pwd, me.passwordHash, me.passwordSalt))) { setErr('Mot de passe incorrect.'); return }
    setBusy('Connexion à Firebase…')
    try {
      const n = await mod.migrateUp(email, pwd, (d, t) => setBusy(`Envoi des données… ${d} / ${t}`))
      toast(`Pharmacie en ligne : ${n} élément(s) envoyé(s).`, 'success')
      onClose()
    } catch (e) {
      setBusy('')
      const code = e instanceof mod.CloudFailure ? e.code : (e as { code?: string }).code
      if (code === 'exists-online') setExisting(true)
      else setErr({
        'wrong-password': "Ce mot de passe ne correspond pas au compte en ligne de cet e-mail (déjà créé auparavant). Utilisez le mot de passe de ce compte en ligne.",
        'other-pharmacy': 'Une pharmacie a déjà été mise en ligne avec un autre compte propriétaire.',
        offline: 'Pas de connexion Internet.',
        'weak-password': 'Mot de passe trop faible pour Firebase (6 caractères minimum).',
        'permission-denied': "Firebase refuse l'accès : vérifiez que les règles de sécurité ont bien été publiées, puis réessayez.",
      }[code as string] ?? `Échec de la mise en ligne (${code ?? e}).`)
    }
  }

  const download = async () => {
    setBusy('Téléchargement des données en ligne…')
    try { await mod.downloadAll(email, (n) => setBusy(`Téléchargement… ${n}`)); toast('Données en ligne chargées sur ce téléphone.', 'success'); onClose() }
    catch (e) { setBusy(''); setErr(`Téléchargement impossible (${(e as { code?: string }).code ?? e}).`) }
  }

  return (
    <Modal open onClose={busy ? () => {} : onClose} title="Mettre la pharmacie en ligne" subtitle={email}
      footer={existing ? <>
        <Button variant="secondary" onClick={onClose} disabled={!!busy}>Annuler</Button>
        <Button variant="danger" onClick={download} disabled={!!busy}>Remplacer par les données en ligne</Button>
      </> : <>
        <Button variant="secondary" onClick={onClose} disabled={!!busy}>Annuler</Button>
        <Button onClick={run} disabled={!!busy || pwd.length < 6}>Mettre en ligne</Button>
      </>}>
      {existing ? (
        <p className="text-sm text-slate-600">Les données de la pharmacie sont <b>déjà en ligne</b> pour ce compte. Vous pouvez remplacer les données de ce téléphone par celles en ligne : ce téléphone sera alors synchronisé.</p>
      ) : (
        <div className="space-y-3">
          <Field label="Votre mot de passe" hint="Le même que pour vous connecter à l'application. Il devient aussi votre mot de passe en ligne.">
            <Input type="password" value={pwd} onChange={(e) => setPwd(e.target.value)} autoComplete="current-password" />
          </Field>
        </div>
      )}
      {busy && <p className="mt-3 flex items-center gap-2 text-sm text-slate-600 animate-pulse"><Cloud className="size-4" /> {busy}</p>}
      {err && <p className="mt-3 text-sm text-danger">{err}</p>}
      {!busy && !err && !existing && <p className="mt-3 flex items-center gap-2 text-xs text-slate-500"><CheckCircle2 className="size-4 text-success" /> Les données restent aussi sur ce téléphone et l'application continue de marcher sans Internet.</p>}
    </Modal>
  )
}
