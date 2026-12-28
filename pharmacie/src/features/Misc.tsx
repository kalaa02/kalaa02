import { useEffect, useMemo, useRef, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, Check, CheckCheck, Clock, LogIn, LogOut, Smartphone } from 'lucide-react'
import { Avatar, Badge, Button, Card, CardHeader, Empty, PageHeader, Select, Table, Tabs, UrgencyBadge, UrgencyLegend, cx } from '../components/ui'
import { URGENCY } from '../domain/urgency'
import { act, setRaw, useStore } from '../data/store'
import { KEEP_NOTIFICATIONS, requisitionTime, toggleAttendance } from '../data/services'
import { useCan, useMe } from '../data/selectors'
import { dateFr, dateTimeFr, timeFr } from '../domain/format'

const SHOWN = 15

export function Notifications() {
  const s = useStore((x) => x)
  const nav = useNavigate()
  const [tab, setTab] = useState<'unread' | 'read' | 'processed'>('unread')
  const [type, setType] = useState('')
  const all = s.notifications.filter((n) => n.status === tab && (!type || n.type === type))
    .sort((a, b) => URGENCY[a.type].rank - URGENCY[b.type].rank || b.createdAt.localeCompare(a.createdAt))
  const list = all.slice(0, SHOWN)
  const setStatus = (ids: string[], status: 'read' | 'processed') => setRaw((d) => { for (const n of d.notifications) if (ids.includes(n.id)) n.status = status })
  // Vues = lues : en quittant la page, les notifications affichées passent dans « Lues » et ne reviennent plus en tête.
  const seen = useRef<Set<string>>(new Set())
  useEffect(() => { if (tab === 'unread') for (const n of list) seen.current.add(n.id) })
  useEffect(() => () => { const ids = [...seen.current]; if (ids.length) setRaw((d) => { for (const n of d.notifications) if (ids.includes(n.id) && n.status === 'unread') n.status = 'read' }) }, [])
  const open = (n: (typeof list)[number]) => {
    if (n.status === 'unread') setStatus([n.id], 'read')
    nav(n.type === 'requisition' ? '/reappro' : n.entityType === 'molecule' || n.entityType === 'category' ? '/reappro?onglet=molecules' : n.entityType === 'product' ? `/produits/${n.entityId}` : n.entityType === 'lot' ? `/produits/${s.lots.find((l) => l.id === n.entityId)?.productId}` : n.entityType === 'invoice' ? `/achats/${n.entityId}` : n.entityType === 'sale' ? `/ventes?id=${n.entityId}` : '/caisse')
  }
  const [perm, setPerm] = useState(typeof Notification !== 'undefined' ? Notification.permission : 'denied')
  const count = (st: string) => s.notifications.filter((n) => n.status === st).length
  return (
    <div>
      <PageHeader title="Notifications" subtitle="Les plus urgentes d'abord ; une notification vue passe dans « Lues »" icon={Bell}
        actions={tab === 'unread' && all.length > 0 ? <Button variant="secondary" icon={CheckCheck} onClick={() => setStatus(all.map((n) => n.id), 'read')}>Tout marquer lu</Button> : undefined} />
      <div className="grid xl:grid-cols-[1fr_320px] gap-6">
        <Card>
          <div className="flex flex-wrap gap-3 p-4 border-b border-slate-100">
            <Tabs value={tab} onChange={setTab} items={[
              { value: 'unread', label: 'Non lues', count: count('unread') },
              { value: 'read', label: 'Lues', count: count('read') },
              { value: 'processed', label: 'Traitées', count: count('processed') },
            ]} />
            <Select value={type} onChange={(e) => setType(e.target.value)} className="!w-auto ml-auto"><option value="">Tous types</option>{(Object.keys(URGENCY) as (keyof typeof URGENCY)[]).filter((k) => k !== 'ok').map((k) => <option key={k} value={k}>{URGENCY[k].label}</option>)}</Select>
          </div>
          <UrgencyLegend kinds={['expired', 'out_of_stock', 'expiry', 'low_stock', 'debt', 'requisition']} className="px-5 py-2 border-b border-slate-100" />
          {list.length === 0 ? <Empty icon={BellOff} title="Rien ici" text="Vous êtes à jour." /> : (
            <ul className="divide-y divide-slate-100">
              {list.map((n) => (
                <li key={n.id} className="flex items-start gap-4 px-5 py-4 hover:bg-slate-50 group">
                  <span className={cx('mt-1.5 size-3 rounded-full shrink-0 ring-4', URGENCY[n.type].dot)} />
                  <button className="flex-1 text-left min-w-0" onClick={() => open(n)}>
                    <div className="flex flex-wrap items-center gap-2"><p className="font-medium text-navy">{n.title}</p><UrgencyBadge kind={n.type} /></div>
                    <p className="text-sm text-slate-600 mt-0.5">{n.body}</p>
                    <p className="text-xs text-slate-400 mt-1">{dateTimeFr(n.createdAt)}</p>
                  </button>
                  {n.status !== 'processed' && <Button size="sm" variant="ghost" icon={Check} onClick={() => setStatus([n.id], 'processed')}>Traité</Button>}
                </li>
              ))}
            </ul>
          )}
          {all.length > SHOWN && <p className="px-5 py-3 text-sm text-slate-500 border-t border-slate-100">Et {all.length - SHOWN} autre(s), moins urgentes : elles s'afficheront quand celles-ci seront lues ou traitées. Filtrez par type pour les voir.</p>}
        </Card>
        <Card className="h-fit">
          <CardHeader title="Réquisition quotidienne" subtitle={requisitionTime(s) ? `Chaque jour à ${requisitionTime(s)} (réglable dans Équipe & réglages)` : 'Désactivée (Équipe & réglages)'} />
          <div className="px-5 pb-5 space-y-3 text-sm">
            <p className="text-slate-600">Une notification « Réquisition du jour » liste les produits en rupture ou sous le seuil, avec un lien vers Réapprovisionnement.</p>
            {perm !== 'granted' && typeof Notification !== 'undefined' && perm !== 'denied' && (
              <Button variant="secondary" icon={Smartphone} onClick={() => Notification.requestPermission().then(setPerm)}>Recevoir aussi une alerte du téléphone / ordinateur</Button>
            )}
            {perm === 'granted' && <Badge tone="success">Alertes du système activées sur cet appareil</Badge>}
            <p className="text-xs text-slate-400">Les {KEEP_NOTIFICATIONS} dernières notifications traitées sont gardées ; les plus anciennes sont supprimées automatiquement.</p>
          </div>
        </Card>
      </div>
    </div>
  )
}

export function Attendance() {
  const s = useStore((x) => x)
  const me = useMe()!
  const can = useCan()
  const [user, setUser] = useState(can('users.manage') ? '' : me.id)
  const open = s.attendance.find((a) => a.userId === me.id && !a.checkOutAt)
  const list = s.attendance.filter((a) => (!user || a.userId === user) && (can('users.manage') || a.userId === me.id))
  const dur = (a: (typeof list)[number]) => { const ms = Date.parse(a.checkOutAt ?? new Date().toISOString()) - Date.parse(a.checkInAt); return `${Math.floor(ms / 3600000)} h ${String(Math.floor((ms % 3600000) / 60000)).padStart(2, '0')}` }
  const present = s.users.filter((u) => s.attendance.some((a) => a.userId === u.id && !a.checkOutAt))
  return (
    <div>
      <PageHeader title="Présence" subtitle="Pointage arrivée / départ — indépendant de la paie" icon={Clock} />
      <div className="grid lg:grid-cols-[360px_1fr] gap-6">
        <div className="space-y-6">
          <Card className="p-6 text-center">
            <Avatar name={me.displayName} className="size-16 mx-auto text-lg" />
            <p className="mt-3 font-semibold text-navy">{me.displayName}</p>
            <p className="text-sm text-slate-500">{open ? `Présent depuis ${timeFr(open.checkInAt)}` : 'Non pointé'}</p>
            <p className="mt-4 text-4xl font-bold tracking-tight text-navy tabular">{new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })}</p>
            <Button size="lg" className="mt-5 w-full" variant={open ? 'secondary' : 'primary'} icon={open ? LogOut : LogIn}
              onClick={() => act((d, c) => toggleAttendance(d, c), { success: open ? 'Départ enregistré.' : 'Arrivée enregistrée.' })}>
              {open ? 'Pointer mon départ' : 'Pointer mon arrivée'}
            </Button>
          </Card>
          <Card>
            <CardHeader title="Présents maintenant" subtitle={`${present.length} personne(s)`} />
            <ul className="px-5 pb-5 space-y-2">{present.length === 0 ? <p className="text-sm text-slate-400">Personne</p> : present.map((u) => <li key={u.id} className="flex items-center gap-3"><Avatar name={u.displayName} /><span className="text-sm font-medium flex-1">{u.displayName}</span><span className="size-2 rounded-full bg-success ring-4 ring-emerald-100" /></li>)}</ul>
          </Card>
        </div>
        <Card>
          <div className="flex items-center justify-between p-4 border-b border-slate-100">
            <h3 className="font-semibold text-navy">Historique</h3>
            {can('users.manage') && <Select value={user} onChange={(e) => setUser(e.target.value)} className="!w-auto"><option value="">Tout le personnel</option>{s.users.map((u) => <option key={u.id} value={u.id}>{u.displayName}</option>)}</Select>}
          </div>
          {list.length === 0 ? <Empty icon={Clock} title="Aucun pointage" /> : (
            <Table head={['Date', 'Personne', 'Arrivée', 'Départ', 'Durée']}>
              {list.slice(0, 200).map((a) => (
                <tr key={a.id}>
                  <td className="px-4 py-2.5 whitespace-nowrap">{dateFr(a.dateKey)}</td>
                  <td className="px-4 py-2.5"><span className="flex items-center gap-2"><Avatar name={s.users.find((u) => u.id === a.userId)?.displayName ?? '?'} className="size-6 text-[10px]" />{s.users.find((u) => u.id === a.userId)?.displayName}</span></td>
                  <td className="px-4 py-2.5 tabular">{timeFr(a.checkInAt)}</td>
                  <td className="px-4 py-2.5 tabular">{a.checkOutAt ? timeFr(a.checkOutAt) : <Badge tone="success" dot>en poste</Badge>}</td>
                  <td className="px-4 py-2.5 tabular text-slate-600">{dur(a)}</td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </div>
  )
}

export function useAuditList(filter: string, controlledOnly: boolean) {
  const logs = useStore((s) => s.auditLogs)
  return useMemo(() => logs.filter((l) => (!filter || l.action.startsWith(filter)) && (!controlledOnly || l.controlled)).slice(0, 400), [logs, filter, controlledOnly])
}
