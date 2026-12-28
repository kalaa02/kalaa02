import { productFormStyle } from './productDraft'
import { useEffect, useState } from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import { TextSizeControl } from '../app/textSize'
import { Database, Download, KeyRound, RefreshCw, FileSpreadsheet, Pencil, Plus, Power, Rocket, Settings, ShieldCheck, Upload, Users } from 'lucide-react'
import { Avatar, Badge, Button, Card, CardHeader, Confirm, Field, Input, Modal, PageHeader, Select, Table, Tabs, cx } from '../components/ui'
import { act, getState, replaceState, setPassword, startRealData, toast, useStore } from '../data/store'
import { MIN_PASSWORD, hashPassword, isDemoUser } from '../utils/password'
import { GRANTABLE, activeGrants, applyAutoThresholds, dailyConsumption, marginFor, priceProductsWithoutPrice, saveUser, setUserGrants, toggleUser, updateSettings } from '../data/services'
import { DEFAULT_FORMS, normalize } from '../domain/rules'
import { priceWithMargin } from '../domain/productMatch'
import { productLabel } from '../data/selectors'
import { dateTimeFr } from '../domain/format'
import type { Role, User } from '../domain/types'
import { downloadBlob, toCsv } from '../utils/export'
import { useAuditList } from './Misc'
import { CloudSync } from './CloudSync'

export function Admin() {
  type T = 'users' | 'team' | 'cloud' | 'settings' | 'audit' | 'backup'
  const [params, setParams] = useSearchParams()
  const tab = (params.get('onglet') as T | null) ?? 'users'
  const setTab = (v: T) => setParams(v === 'users' ? {} : { onglet: v }, { replace: true })
  return (
    <div>
      <PageHeader title="Administration" subtitle="Utilisateurs, paramètres, audit et sauvegarde" icon={Settings} />
      <div className="mb-6"><Tabs value={tab} onChange={setTab} items={[{ value: 'users', label: 'Utilisateurs' }, { value: 'team', label: 'Équipe & réglages' }, { value: 'cloud', label: 'En ligne' }, { value: 'settings', label: 'Paramètres' }, { value: 'audit', label: "Journal d'audit" }, { value: 'backup', label: 'Sauvegarde' }]} /></div>
      {tab === 'users' && <UsersTab />}
      {tab === 'team' && <TeamTab />}
      {tab === 'cloud' && <CloudSync />}
      {tab === 'settings' && <SettingsTab />}
      {tab === 'audit' && <AuditTab />}
      {tab === 'backup' && <BackupTab />}
    </div>
  )
}

function UsersTab() {
  const s = useStore((x) => x)
  const [edit, setEdit] = useState<User | 'new' | null>(null)
  return (
    <div>
    <Card>
      <CardHeader title="Comptes" subtitle={`${s.users.filter((u) => u.active).length} actifs`} icon={Users} action={<Button size="sm" icon={Plus} onClick={() => setEdit('new')}>Inviter</Button>} />
      <Table head={['Utilisateur', 'Rôle', 'Connexion', 'Statut', '']}>
        {s.users.map((u) => (
          <tr key={u.id} className={cx(!u.active && 'opacity-50')}>
            <td className="px-4 py-3"><div className="flex items-center gap-3"><Avatar name={u.displayName} /><div><p className="font-medium text-navy">{u.displayName}</p><p className="text-xs text-slate-500">{u.email}</p></div></div></td>
            <td className="px-4 py-3"><Badge tone={u.role === 'manager' ? 'primary' : 'neutral'}>{u.role === 'manager' ? 'Responsable' : 'Opérateur'}</Badge><span className="mt-0.5 block text-[11px] text-slate-400">Fiche produit : {productFormStyle(u) === 'classic' ? 'ancienne' : 'nouvelle'}</span></td>
            <td className="px-4 py-3 text-slate-500">{u.authProvider === 'google' ? 'Google' : 'E-mail'}</td>
            <td className="px-4 py-3"><Badge tone={u.active ? 'success' : 'neutral'} dot>{u.active ? 'Actif' : 'Désactivé'}</Badge></td>
            <td className="px-4 py-3 text-right whitespace-nowrap">
              <Button size="sm" variant="ghost" onClick={() => setEdit(u)} title="Modifier"><Pencil className="size-4" /></Button>
              {u.id !== s.currentUserId && <Button size="sm" variant="ghost" title={u.active ? 'Désactiver' : 'Activer'} onClick={() => act((d, c) => toggleUser(d, c, u.id), { success: 'Compte mis à jour.' })}><Power className="size-4" /></Button>}
            </td>
          </tr>
        ))}
      </Table>
      {edit && <UserModal user={edit === 'new' ? undefined : edit} onClose={() => setEdit(null)} />}
    </Card>
    <GrantsCard />
    </div>
  )
}

const DURATIONS: { value: string; label: string; until: () => string | undefined }[] = [
  { value: 'none', label: 'Jusqu’à ce que je les retire', until: () => undefined },
  { value: '1h', label: 'Pendant 1 heure', until: () => new Date(Date.now() + 3600e3).toISOString() },
  { value: '4h', label: 'Pendant 4 heures', until: () => new Date(Date.now() + 4 * 3600e3).toISOString() },
  { value: 'day', label: 'Jusqu’à ce soir minuit', until: () => { const d = new Date(); d.setHours(23, 59, 59, 0); return d.toISOString() } },
]

/** Équipe & réglages : fiche d'ajout de produit de chaque membre, présence, affichage et mise à jour, au même endroit. */
function TeamTab() {
  const users = useStore((x) => x.users)
  const setForm = (u: User, v: string) => act((d, c) => saveUser(d, c, { displayName: u.displayName, email: u.email, role: u.role, productForm: (v || undefined) as User['productForm'] }, u.id), { success: 'Fiche d’ajout mise à jour.' })
  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      <Card className="min-w-0 lg:col-span-2">
        <CardHeader title="Fiche d'ajout de produit" subtitle="Choisissez pour chaque membre la fiche qu'il voit quand il ajoute ou modifie un produit." icon={Users} />
        <div className="divide-y divide-slate-100 px-5 pb-4">
          {users.filter((u) => u.active).map((u) => (
            <div key={u.id} className="flex flex-wrap items-center gap-3 py-3">
              <Avatar name={u.displayName} />
              <div className="min-w-40 flex-1">
                <p className="font-medium text-navy">{u.displayName}</p>
                <p className="text-xs text-slate-500">{u.role === 'manager' ? 'Responsable' : 'Opérateur'} · actuellement : {productFormStyle(u) === 'classic' ? 'ancienne fiche' : 'nouvelle fiche'}</p>
              </div>
              <Select value={u.productForm ?? ''} onChange={(e) => setForm(u, e.target.value)} className="!w-full sm:!w-72 text-sm" aria-label={`Fiche d'ajout de ${u.displayName}`}>
                <option value="">Selon le rôle ({u.role === 'manager' ? 'ancienne' : 'nouvelle'})</option>
                <option value="classic">Ancienne fiche (en blocs)</option>
                <option value="steps">Nouvelle fiche (champs numérotés)</option>
              </Select>
            </div>
          ))}
          <p className="pt-3 text-xs text-slate-400">Par défaut : le Responsable a l'ancienne fiche, l'Opérateur la nouvelle. Les deux enregistrent les mêmes informations.</p>
        </div>
      </Card>
      <div className="min-w-0 space-y-6">
        <Card className="p-6">
          <h3 className="font-semibold text-navy">Taille du texte</h3>
          <p className="mt-1 text-sm text-slate-500">Réglée sur cet appareil seulement.</p>
          <TextSizeControl className="mt-3" />
        </Card>
        <Card className="p-6">
          <h3 className="flex items-center gap-2 font-semibold text-navy"><RefreshCw className="size-4" /> Mise à jour</h3>
          <VersionInfo />
          <Button className="mt-4 w-full" variant="secondary" icon={RefreshCw} onClick={checkUpdate}>Rechercher une mise à jour</Button>
        </Card>
        <Card className="p-6">
          <h3 className="font-semibold text-navy">Présence</h3>
          <p className="mt-1 text-sm text-slate-500">Arrivées et départs de l'équipe.</p>
          <Link to="/presence" className="mt-3 inline-block text-sm font-medium text-primary underline">Ouvrir la présence</Link>
        </Card>
      </div>
    </div>
  )
}

/** Version de cet appareil et dernière version publiée : pour voir d'un coup d'œil si un téléphone est en retard. */
function VersionInfo() {
  const [latest, setLatest] = useState<{ version: string; date?: string } | null | 'off'>(null)
  useEffect(() => {
    fetch(`https://kalaa02.github.io/kalaa02/updates/latest.json?t=${Date.now()}`, { cache: 'no-store' }).then((r) => r.json()).then(setLatest).catch(() => setLatest('off'))
  }, [])
  const mine = __BUILD_ID__.slice(0, 7)
  const late = latest && latest !== 'off' && latest.version !== __BUILD_ID__
  return (
    <div className="mt-2 space-y-1 text-sm text-slate-500">
      <p>Cet appareil : <b>{__APP_VERSION__}</b> <span className="font-mono text-xs">({mine})</span></p>
      {latest === 'off' ? <p className="text-xs">Dernière version publiée : hors connexion.</p>
        : latest && <p>Dernière publiée : {latest.date ? dateTimeFr(latest.date) : ''} <span className="font-mono text-xs">({latest.version.slice(0, 7)})</span></p>}
      {latest && latest !== 'off' && <p className={late ? 'font-medium text-amber-700' : 'font-medium text-success'}>{late ? 'Cet appareil n’est pas à jour.' : 'Cet appareil est à jour.'}</p>}
      <p className="text-xs">Vos données ne sont pas touchées par une mise à jour.</p>
    </div>
  )
}

/** Droits temporaires : le Responsable active ou retire des droits pour un opérateur. */
function GrantsCard() {
  const s = useStore((x) => x)
  const ops = s.users.filter((u) => u.role === 'operator' && u.active)
  const [dur, setDur] = useState<Record<string, string>>({})
  if (!ops.length) return null
  const apply = (u: User, grants: string[]) => {
    const d = DURATIONS.find((x) => x.value === (dur[u.id] ?? 'none'))!
    const keepUntil = u.grantsUntil && u.grantsUntil > new Date().toISOString() && activeGrants(u).length ? u.grantsUntil : undefined
    act((dd, c) => setUserGrants(dd, c, u.id, grants, dur[u.id] ? d.until() : keepUntil), { success: grants.length ? 'Droits mis à jour.' : 'Droits retirés.' })
  }
  return (
    <Card className="mt-6">
      <CardHeader title="Droits temporaires" subtitle="Donnez momentanément à un opérateur certains droits du Responsable, puis retirez-les." icon={KeyRound} />
      <div className="px-5 pb-5 space-y-5">
        {ops.map((u) => {
          const on = activeGrants(u)
          const expired = !!u.grants?.length && !on.length
          return (
            <div key={u.id} className="rounded-2xl ring-1 ring-slate-200 p-4">
              <div className="flex flex-wrap items-center gap-3">
                <Avatar name={u.displayName} />
                <div className="flex-1 min-w-40">
                  <p className="font-medium text-navy">{u.displayName}</p>
                  <p className="text-xs text-slate-500">
                    {on.length ? `${on.length} droit(s) actif(s)${u.grantsUntil ? ` jusqu'au ${dateTimeFr(u.grantsUntil)}` : ' jusqu’à retrait'}` : expired ? 'Droits expirés' : 'Droits normaux d’opérateur'}
                  </p>
                </div>
                <Select value={dur[u.id] ?? 'none'} onChange={(e) => setDur({ ...dur, [u.id]: e.target.value })} className="!w-auto text-sm" aria-label={`Durée pour ${u.displayName}`}>
                  {DURATIONS.map((d) => <option key={d.value} value={d.value}>{d.label}</option>)}
                </Select>
                {(on.length > 0 || expired) && <Button size="sm" variant="danger" onClick={() => apply(u, [])}>Tout retirer</Button>}
              </div>
              <div className="mt-3 grid sm:grid-cols-2 gap-2">
                {GRANTABLE.map((g) => {
                  const active = on.includes(g.cap)
                  return (
                    <label key={g.cap} className={cx('flex items-start gap-3 rounded-xl p-3 ring-1 cursor-pointer', active ? 'bg-primary-50/60 ring-primary/40' : 'ring-slate-200')}>
                      <input type="checkbox" className="mt-0.5 size-4 accent-primary" checked={active}
                        onChange={(e) => apply(u, e.target.checked ? [...on, g.cap] : on.filter((x) => x !== g.cap))} />
                      <span><span className="block text-sm font-medium text-navy">{g.label}</span><span className="block text-xs text-slate-500">{g.text}</span></span>
                    </label>
                  )
                })}
              </div>
            </div>
          )
        })}
        <p className="text-xs text-slate-400">Chaque activation et retrait est inscrit dans le journal d'audit. Les droits de gestion des comptes, des paramètres et des sauvegardes restent réservés au Responsable.</p>
      </div>
    </Card>
  )
}

function UserModal({ user, onClose }: { user?: User; onClose: () => void }) {
  const me = useStore((x) => x.currentUserId)
  const [f, setF] = useState({ displayName: user?.displayName ?? '', email: user?.email ?? '', role: (user?.role ?? 'operator') as Role, productForm: user?.productForm })
  return (
    <Modal open onClose={onClose} title={user ? 'Modifier le compte' : 'Nouveau compte'} footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button onClick={() => { if (act((d, c) => saveUser(d, c, f, user?.id), { success: 'Compte enregistré.' }) !== undefined) onClose() }}>Enregistrer</Button></>}>
      <div className="space-y-4">
        <Field label="Nom affiché"><Input value={f.displayName} onChange={(e) => setF({ ...f, displayName: e.target.value })} /></Field>
        <Field label="E-mail"><Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} /></Field>
        <Field label="Rôle"><Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}><option value="operator">Opérateur</option><option value="manager">Responsable</option></Select></Field>
        <Field label="Fiche d'ajout de produit" hint={`Actuellement : ${productFormStyle(f) === 'classic' ? 'ancienne fiche, en blocs' : 'nouvelle fiche, champs numérotés'}.`}>
          <Select value={f.productForm ?? ''} onChange={(e) => setF({ ...f, productForm: (e.target.value || undefined) as User['productForm'] })}>
            <option value="">Selon le rôle (Responsable : ancienne · Opérateur : nouvelle)</option>
            <option value="classic">Ancienne fiche (en blocs, cartes de conditionnement)</option>
            <option value="steps">Nouvelle fiche (champs numérotés 1 à 14)</option>
          </Select>
        </Field>
        {!user && <p className="text-xs text-slate-500">À sa première connexion sur cet appareil, la personne tape son e-mail et choisit elle-même son mot de passe.</p>}
        {user && user.id !== me && (
          <div className="rounded-xl ring-1 ring-slate-200 p-3 text-sm flex items-center justify-between gap-3">
            <span className="text-slate-600">{user.passwordHash ? 'Mot de passe oublié ? Il pourra en choisir un nouveau à sa prochaine connexion.' : 'Mot de passe pas encore choisi (première connexion).'}</span>
            {user.passwordHash && <Button size="sm" variant="secondary" onClick={() => { setPassword(user.id, null); toast('Mot de passe réinitialisé.', 'success'); onClose() }}>Réinitialiser</Button>}
          </div>
        )}
      </div>
    </Modal>
  )
}

async function checkUpdate() {
  // application Android : nouvelle version téléchargée depuis le site, sans réinstaller l'APK
  const lu = await import('../app/liveUpdate')
  if (await lu.isNativeApp()) { await lu.checkLiveUpdate(true); return }
  if (!navigator.onLine) return toast('Pas de connexion Internet.', 'danger')
  try {
    const html = await (await fetch('./index.html', { cache: 'no-store' })).text()
    const current = [...document.scripts].map((x) => x.getAttribute('src')).find((x) => x?.includes('assets/index-'))
    if (current && html.includes(current.replace(/^\.\//, ''))) return toast('Vous avez déjà la dernière version.', 'success')
    const reg = await navigator.serviceWorker?.getRegistration()
    await reg?.update()
    toast('Nouvelle version trouvée : rechargement…', 'info')
    setTimeout(() => location.reload(), 800)
  } catch { toast('Vérification impossible. Réessayez plus tard.', 'danger') }
}

function SettingsTab() {
  const st = useStore((x) => x.settings)
  const locations = useStore((x) => x.locations)
  const [f, setF] = useState(st)
  const toggle = (k: 'blindCount' | 'operatorCanValidateInvoice' | 'operatorCanSeeReports', label: string, hint: string) => (
    <label className="flex items-start justify-between gap-4 rounded-xl ring-1 ring-slate-200 p-4 cursor-pointer">
      <span><span className="block text-sm font-medium text-navy">{label}</span><span className="text-xs text-slate-500">{hint}</span></span>
      <input type="checkbox" checked={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.checked })} className="mt-1 size-5 accent-primary" />
    </label>
  )
  return (
    <div className="grid lg:grid-cols-2 gap-6">
      <Card className="p-5 space-y-4">
        <h3 className="font-semibold text-navy">Pharmacie</h3>
        <Field label="Nom"><Input value={f.pharmacyName} onChange={(e) => setF({ ...f, pharmacyName: e.target.value })} /></Field>
        <Field label="Adresse"><Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} /></Field>
        <Field label="Téléphone"><Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} /></Field>
        <Field label="Emplacement de vente par défaut"><Select value={f.defaultSaleLocationId} onChange={(e) => setF({ ...f, defaultSaleLocationId: e.target.value })}>{locations.map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}</Select></Field>
      </Card>
      <Card className="p-5 space-y-4">
        <h3 className="font-semibold text-navy">Règles</h3>
        <div className="grid grid-cols-2 gap-4">
          <Field label="Alerte péremption (jours)"><Input type="number" min={1} value={f.expiryAlertDays} onChange={(e) => setF({ ...f, expiryAlertDays: Number(e.target.value) })} /></Field>
          <Field label="Historique de prévision (jours)"><Input type="number" min={7} value={f.forecastDays} onChange={(e) => setF({ ...f, forecastDays: Number(e.target.value) })} /></Field>
          <Field label="Alerte de réquisition (chaque jour à)" hint="Vide = pas d'alerte. Une notification liste les produits à commander."><Input type="time" value={f.requisitionTime ?? '17:00'} onChange={(e) => setF({ ...f, requisitionTime: e.target.value })} /></Field>
        </div>
        {toggle("blindCount", "Comptage aveugle par défaut", "Masque les quantités théoriques pendant l'inventaire")}
        {toggle("operatorCanValidateInvoice", "Les opérateurs peuvent valider les factures", "Sinon, validation responsable uniquement")}
        {toggle("operatorCanSeeReports", "Les opérateurs voient le chiffre d’affaires", "Chiffre d’affaires, marges et bénéfices dans les rapports et le tableau de bord. Les rapports du travail journalier restent ouverts à tous.")}
      </Card>
      <div className="lg:col-span-2 flex justify-end"><Button onClick={() => {
        // seuls les champs de cette page : marges et seuils ont leur propre bouton
        const { defaultMargin: _a, marginByForm: _b, marginByCategory: _c, thresholdDays: _d, ...rest } = f
        act((d, c) => updateSettings(d, c, rest), { success: 'Paramètres enregistrés.' })
      }}>Enregistrer les paramètres</Button></div>
      <PricingCard />
    </div>
  )
}

function AuditTab() {
  const users = useStore((x) => x.users)
  const [filter, setFilter] = useState('')
  const [ctrl, setCtrl] = useState(false)
  const list = useAuditList(filter, ctrl)
  return (
    <Card>
      <div className="flex flex-wrap items-center gap-3 p-4 border-b border-slate-100">
        <Select value={filter} onChange={(e) => setFilter(e.target.value)} className="!w-auto">
          <option value="">Toutes les actions</option>
          {['sale', 'invoice', 'stock', 'inventory', 'cash', 'expense', 'product', 'user', 'settings', 'auth', 'controlled', 'backup'].map((x) => <option key={x} value={x}>{x}</option>)}
        </Select>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={ctrl} onChange={(e) => setCtrl(e.target.checked)} className="accent-violet-600" /> Produits contrôlés uniquement</label>
        <p className="ml-auto text-xs text-slate-500 flex items-center gap-1"><ShieldCheck className="size-3.5" /> Journal en ajout seul — aucune modification ni suppression</p>
      </div>
      <Table head={['Date', 'Utilisateur', 'Action', 'Entité', 'Détails']}>
        {list.map((l) => (
          <tr key={l.id}>
            <td className="px-4 py-2.5 whitespace-nowrap text-slate-500">{dateTimeFr(l.createdAt)}</td>
            <td className="px-4 py-2.5 whitespace-nowrap">{users.find((u) => u.id === l.actorId)?.displayName}</td>
            <td className="px-4 py-2.5"><code className={cx('text-xs rounded px-1.5 py-0.5', l.controlled ? 'bg-violet-50 text-violet-700' : 'bg-slate-100 text-slate-700')}>{l.action}</code></td>
            <td className="px-4 py-2.5 text-xs text-slate-500">{l.entityType}</td>
            <td className="px-4 py-2.5 text-xs text-slate-500 max-w-md truncate font-mono">{Object.keys(l.metadata).length ? JSON.stringify(l.metadata) : ''}</td>
          </tr>
        ))}
      </Table>
    </Card>
  )
}

function BackupTab() {
  const [real, setReal] = useState(false)
  const me = useStore((s) => s.users.find((u) => u.id === s.currentUserId))
  const cloudOn = useStore((s) => !!s.cloud?.connected)
  const hasDemo = useStore((s) => s.users.some((u) => isDemoUser(u.email)))
  const [form, setForm] = useState({ pharmacyName: '', managerName: '', email: '', confirm: '', pwd: '', pwd2: '' })
  const [restore, setRestore] = useState<File | null>(null)
  const exportJson = () => {
    act((d, c) => { d.auditLogs.unshift({ id: 'aud_' + Date.now(), actorId: c.actor.id, action: 'backup.export', entityType: 'backup', entityId: '*', metadata: {}, createdAt: c.now }) })
    downloadBlob(`sauvegarde_pharmacie_${new Date().toISOString().slice(0, 10)}.json`, JSON.stringify(getState(), null, 1), 'application/json')
  }
  const exportExcel = () => {
    const s = getState()
    const name = (id: string) => s.users.find((u) => u.id === id)?.displayName ?? ''
    const sections: [string, string[], (string | number)[][]][] = [
      ['PRODUITS', ['Produit', 'Forme', 'Prix/u.', 'Seuil', 'Contrôlé'], s.products.filter((p) => !p.deletedAt).map((p) => [productLabel(p), p.form, p.salePriceBase, p.threshold, p.controlled ? 'oui' : 'non'])],
      ['LOTS', ['Produit', 'Lot', 'Péremption', 'Coût/u.', 'Statut'], s.lots.map((l) => [productLabel(s.products.find((p) => p.id === l.productId)!), l.batchNumber ?? '', l.expiryDate, l.purchasePriceBase, l.status])],
      ['VENTES', ['N°', 'Date', 'Total', 'Vendeur'], s.sales.map((x) => [x.number, x.createdAt, x.total, name(x.createdBy)])],
      ['DÉPENSES', ['Date', 'Catégorie', 'Motif', 'Montant', 'Statut'], s.expenses.map((e) => [e.date, e.category, e.note, e.amount, e.status])],
    ]
    const csv = sections.map(([t, h, r]) => `${t}\r\n${toCsv(h, r)}`).join('\r\n\r\n')
    downloadBlob(`export_pharmacie_${new Date().toISOString().slice(0, 10)}.csv`, '﻿' + csv, 'text/csv;charset=utf-8')
  }
  return (
    <div className="grid md:grid-cols-3 gap-6">
      {!cloudOn && hasDemo && <Card className="p-6 md:col-span-3 bg-hero text-white ring-0">
        <div className="flex flex-wrap items-center gap-4">
          <span className="grid size-12 place-items-center rounded-2xl bg-white/15"><Rocket className="size-6" /></span>
          <div className="flex-1 min-w-60">
            <h3 className="font-semibold">Démarrer avec les vraies données</h3>
            <p className="text-sm text-white/70 mt-0.5">Efface toutes les données de démonstration de cet appareil et repart d'une pharmacie vide : vous serez le seul Responsable, puis vous ajouterez vos collègues.</p>
          </div>
          <Button variant="secondary" onClick={() => { setForm({ pharmacyName: '', managerName: me?.displayName.includes('Démo') ? '' : me?.displayName ?? '', email: me?.email.endsWith('.local') ? '' : me?.email ?? '', confirm: '', pwd: '', pwd2: '' }); setReal(true) }}>Démarrer</Button>
        </div>
      </Card>}
      <Card className="p-6">
        <span className="grid size-12 place-items-center rounded-2xl bg-sky-50 text-sky-600"><RefreshCw className="size-6" /></span>
        <h3 className="mt-4 font-semibold text-navy">Mise à jour</h3>
        <p className="text-sm text-slate-500 mt-1">Version installée : <b>{__APP_VERSION__}</b>. Vos données ne sont pas touchées.</p>
        <Button className="mt-5 w-full" variant="secondary" icon={RefreshCw} onClick={checkUpdate}>Rechercher une mise à jour</Button>
      </Card>
      <Card className="p-6">
        <span className="grid size-12 place-items-center rounded-2xl bg-primary-50 text-primary"><Database className="size-6" /></span>
        <h3 className="mt-4 font-semibold text-navy">Sauvegarde complète</h3>
        <p className="text-sm text-slate-500 mt-1">Toutes les données (JSON), restaurables à l'identique.</p>
        <Button className="mt-5 w-full" icon={Download} onClick={exportJson}>Télécharger</Button>
      </Card>
      <Card className="p-6">
        <span className="grid size-12 place-items-center rounded-2xl bg-emerald-50 text-success"><FileSpreadsheet className="size-6" /></span>
        <h3 className="mt-4 font-semibold text-navy">Export Excel</h3>
        <p className="text-sm text-slate-500 mt-1">Produits, lots, ventes et dépenses dans un fichier lisible par Excel.</p>
        <Button className="mt-5 w-full" variant="secondary" icon={Download} onClick={exportExcel}>Exporter</Button>
      </Card>
      <Card className="p-6">
        <span className="grid size-12 place-items-center rounded-2xl bg-amber-50 text-warning"><Upload className="size-6" /></span>
        <h3 className="mt-4 font-semibold text-navy">Restauration</h3>
        <p className="text-sm text-slate-500 mt-1">{cloudOn ? 'Remplace les données par une sauvegarde, sur tous les téléphones synchronisés.' : 'Remplace toutes les données locales par une sauvegarde.'}</p>
        <label className="mt-5 flex h-10 items-center justify-center gap-2 rounded-xl ring-1 ring-slate-200 text-sm font-medium cursor-pointer hover:bg-slate-50">
          <Upload className="size-4" /> Choisir un fichier
          <input type="file" accept="application/json" className="hidden" onChange={(e) => setRestore(e.target.files?.[0] ?? null)} />
        </label>
      </Card>
      <Confirm open={!!restore} onClose={() => setRestore(null)} danger title="Restaurer cette sauvegarde ?" confirmLabel="Restaurer"
        text={`Toutes les données actuelles seront remplacées par « ${restore?.name} ». Exportez d'abord une sauvegarde si nécessaire.`}
        onConfirm={async () => {
          try { replaceState(JSON.parse(await restore!.text())); toast('Sauvegarde restaurée.', 'success') } catch (e) { toast(`Restauration impossible : ${(e as Error).message}`, 'danger') }
          setRestore(null)
        }} />
      <Modal open={real} onClose={() => setReal(false)} title="Démarrer avec les vraies données" subtitle="Les données de démonstration de cet appareil seront définitivement effacées."
        footer={<><Button variant="secondary" onClick={() => setReal(false)}>Annuler</Button><Button variant="danger" disabled={!form.pharmacyName.trim() || !form.managerName.trim() || !/^\S+@\S+\.\S+$/.test(form.email) || form.confirm.trim().toUpperCase() !== 'DÉMARRER' || form.pwd.length < MIN_PASSWORD || form.pwd !== form.pwd2}
          onClick={async () => { const password = await hashPassword(form.pwd); startRealData({ pharmacyName: form.pharmacyName.trim(), managerName: form.managerName.trim(), email: form.email.trim().toLowerCase(), password }); setReal(false); toast('Pharmacie prête : données de démonstration effacées.', 'success') }}>Effacer la démo et démarrer</Button></>}>
        <div className="space-y-4">
          <Field label="Nom de la pharmacie"><Input value={form.pharmacyName} onChange={(e) => setForm({ ...form, pharmacyName: e.target.value })} placeholder="Ex. Pharmacie …" /></Field>
          <Field label="Votre nom (Responsable)"><Input value={form.managerName} onChange={(e) => setForm({ ...form, managerName: e.target.value })} /></Field>
          <Field label="Votre e-mail" hint="Sert d'identifiant de connexion"><Input type="email" value={form.email} onChange={(e) => setForm({ ...form, email: e.target.value })} /></Field>
          <Field label="Votre mot de passe" hint={`Au moins ${MIN_PASSWORD} caractères. Notez-le : il n'est stocké nulle part ailleurs.`}><Input type="password" autoComplete="new-password" value={form.pwd} onChange={(e) => setForm({ ...form, pwd: e.target.value })} /></Field>
          <Field label="Confirmez le mot de passe" hint={form.pwd2 && form.pwd !== form.pwd2 ? 'Les deux mots de passe sont différents.' : undefined}><Input type="password" autoComplete="new-password" value={form.pwd2} onChange={(e) => setForm({ ...form, pwd2: e.target.value })} /></Field>
          <Field label="Tapez DÉMARRER pour confirmer"><Input value={form.confirm} onChange={(e) => setForm({ ...form, confirm: e.target.value })} /></Field>
          <p className="text-xs text-slate-500">Conseil : téléchargez d'abord une sauvegarde si vous voulez garder la démo.</p>
        </div>
      </Modal>
    </div>
  )
}

/** Marges (prix de vente proposés) par forme et par catégorie, et seuils d'alerte automatiques. */
function PricingCard() {
  const s = useStore((x) => x)
  const st = s.settings
  const [def, setDef] = useState(String(st.defaultMargin ?? 30))
  const [byForm, setByForm] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(st.marginByForm ?? {}).map(([k, v]) => [k, String(v)])))
  const [byCat, setByCat] = useState<Record<string, string>>(() => Object.fromEntries(Object.entries(st.marginByCategory ?? {}).map(([k, v]) => [k, String(v)])))
  const [days, setDays] = useState(String(st.thresholdDays ?? 10))
  const [onlyEmpty, setOnlyEmpty] = useState(true)
  const forms = st.forms ?? DEFAULT_FORMS
  const cats = s.categories.filter((c) => !c.archived)
  const num = (v: string) => { const n = Number(v.replace(',', '.')); return n > 0 ? n : undefined }
  const pack = (o: Record<string, string>) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, num(v)]).filter(([, v]) => v !== undefined)) as Record<string, number>
  const live = s.products.filter((p) => !p.deletedAt && p.active)
  const noPrice = live.filter((p) => !(p.salePriceBase > 0) && (p.purchasePriceBase ?? 0) > 0).length
  const withData = live.filter((p) => (!onlyEmpty || !(p.threshold > 0)) && dailyConsumption(s, p.id) > 0).length
  const example = live.find((p) => (p.purchasePriceBase ?? 0) > 0)
  const save = () => act((d, c) => updateSettings(d, c, { defaultMargin: num(def) ?? 30, marginByForm: pack(byForm), marginByCategory: pack(byCat) }), { success: 'Marges enregistrées.' })
  const cell = (val: string | undefined, on: (v: string) => void, ph: string) => (
    <Input inputMode="decimal" value={val ?? ''} onChange={(e) => on(e.target.value)} placeholder={ph} className="h-8 !w-20 text-right text-sm" />
  )
  return (
    <Card className="lg:col-span-2 p-5 space-y-5">
      <div>
        <h3 className="font-semibold text-navy">Marges et prix de vente proposés</h3>
        <p className="text-xs text-slate-500">Prix proposé = prix d'achat + marge, arrondi à 50 FC (10 FC sous 500 FC). Ordre : la marge de la <b>catégorie</b>, sinon celle de la <b>forme</b>, sinon la marge par défaut. Utilisé à l'import des factures et des produits, et pour les produits sans prix.</p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Marge par défaut (%)">{cell(def, setDef, '30')}</Field>
        {example && <p className="pb-2 text-xs text-slate-500">Exemple : {productLabel(example)}, achat {Math.round(example.purchasePriceBase!)} FC → {priceWithMargin(example.purchasePriceBase!, marginFor({ settings: { ...st, defaultMargin: num(def), marginByForm: pack(byForm), marginByCategory: pack(byCat) } }, example))} FC</p>}
      </div>
      <div className="grid gap-5 md:grid-cols-2">
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Par forme</p>
          <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {forms.map((f) => <div key={f} className="flex items-center justify-between px-3 py-1.5 text-sm"><span>{f} <span className="text-xs text-slate-400">({live.filter((p) => normalize(p.form) === normalize(f)).length})</span></span>{cell(byForm[f], (v) => setByForm({ ...byForm, [f]: v }), def || '30')}</div>)}
          </div>
        </div>
        <div>
          <p className="mb-2 text-sm font-medium text-slate-700">Par catégorie <span className="font-normal text-slate-500">(prioritaire)</span></p>
          <div className="divide-y divide-slate-100 rounded-xl ring-1 ring-slate-200">
            {cats.map((c) => <div key={c.id} className="flex items-center justify-between px-3 py-1.5 text-sm"><span>{c.name} <span className="text-xs text-slate-400">({live.filter((p) => p.categoryId === c.id).length})</span></span>{cell(byCat[c.id], (v) => setByCat({ ...byCat, [c.id]: v }), '—')}</div>)}
          </div>
        </div>
      </div>
      <div className="flex flex-wrap justify-end gap-2">
        <Button variant="secondary" disabled={!noPrice} onClick={() => { save(); act((d, c) => priceProductsWithoutPrice(d, c), { success: `Prix de vente proposés pour ${noPrice} produit(s).` }) }}>Fixer le prix des {noPrice} produit(s) sans prix</Button>
        <Button onClick={save}>Enregistrer les marges</Button>
      </div>
      <div className="border-t border-slate-100 pt-5">
        <h3 className="font-semibold text-navy">Seuils d'alerte automatiques</h3>
        <p className="text-xs text-slate-500">Seuil = consommation moyenne de N jours (ventes des 60 derniers jours, ou achats des 90 derniers jours si plus élevés), arrondi à l'unité de vente. À refaire de temps en temps quand l'activité grandit.</p>
        <div className="mt-3 flex flex-wrap items-end gap-3">
          <Field label="Jours de consommation">{cell(days, setDays, '10')}</Field>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="radio" checked={onlyEmpty} onChange={() => setOnlyEmpty(true)} className="accent-primary" /> Produits sans seuil</label>
          <label className="flex items-center gap-2 pb-2 text-sm"><input type="radio" checked={!onlyEmpty} onChange={() => setOnlyEmpty(false)} className="accent-primary" /> Tous les produits</label>
          <Button className="ml-auto" disabled={!withData || !num(days)} onClick={() => act((d, c) => applyAutoThresholds(d, c, { days: num(days)!, onlyEmpty }), { success: `Seuils calculés sur ${num(days)} jours.` })}>Calculer les seuils ({withData} produit(s))</Button>
        </div>
      </div>
    </Card>
  )
}
