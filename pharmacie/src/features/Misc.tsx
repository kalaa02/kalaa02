import { useMemo, useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { Bell, BellOff, Check, CheckCheck, Clock, LogIn, LogOut, Mail, MessageCircle, Smartphone } from 'lucide-react'
import { Avatar, Badge, Button, Card, CardHeader, Empty, PageHeader, Select, Table, Tabs, cx } from '../components/ui'
import { act, setRaw, useStore } from '../data/store'
import { toggleAttendance } from '../data/services'
import { useCan, useMe } from '../data/selectors'
import { dateFr, dateTimeFr, timeFr } from '../domain/format'
import type { NotificationType } from '../domain/types'

const NT: Record<NotificationType, string> = { out_of_stock: 'Rupture', low_stock: 'Seuil bas', expiry: 'Péremption', expired: 'Périmé', debt: 'Dette', anomaly: 'Anomalie' }

export function Notifications() {
  const s = useStore((x) => x)
  const nav = useNavigate()
  const [tab, setTab] = useState<'unread' | 'read' | 'processed'>('unread')
  const [type, setType] = useState('')
  const list = s.notifications.filter((n) => n.status === tab && (!type || n.type === type))
  const setStatus = (ids: string[], status: 'read' | 'processed') => setRaw((d) => { for (const n of d.notifications) if (ids.includes(n.id)) n.status = status })
  const open = (n: (typeof list)[number]) => {
    if (n.status === 'unread') setStatus([n.id], 'read')
    nav(n.entityType === 'product' ? `/produits/${n.entityId}` : n.entityType === 'lot' ? `/produits/${s.lots.find((l) => l.id === n.entityId)?.productId}` : n.entityType === 'invoice' ? `/achats/${n.entityId}` : n.entityType === 'sale' ? `/ventes?id=${n.entityId}` : '/caisse')
  }
  return (
    <div>
      <PageHeader title="Notifications" subtitle="Ruptures, seuils, péremptions, dettes et anomalies" icon={Bell}
        actions={tab === 'unread' && list.length > 0 ? <Button variant="secondary" icon={CheckCheck} onClick={() => setStatus(list.map((n) => n.id), 'read')}>Tout marquer lu</Button> : undefined} />
      <div className="grid xl:grid-cols-[1fr_320px] gap-6">
        <Card>
          <div className="flex flex-wrap gap-3 p-4 border-b border-slate-100">
            <Tabs value={tab} onChange={setTab} items={[
              { value: 'unread', label: 'Non lues', count: s.notifications.filter((n) => n.status === 'unread').length },
              { value: 'read', label: 'Lues', count: s.notifications.filter((n) => n.status === 'read').length },
              { value: 'processed', label: 'Traitées', count: s.notifications.filter((n) => n.status === 'processed').length },
            ]} />
            <Select value={type} onChange={(e) => setType(e.target.value)} className="!w-auto ml-auto"><option value="">Tous types</option>{Object.entries(NT).map(([k, v]) => <option key={k} value={k}>{v}</option>)}</Select>
          </div>
          {list.length === 0 ? <Empty icon={BellOff} title="Rien ici" text="Vous êtes à jour." /> : (
            <ul className="divide-y divide-slate-100">
              {list.map((n) => (
                <li key={n.id} className="flex items-start gap-4 px-5 py-4 hover:bg-slate-50 group">
                  <span className={cx('mt-1.5 size-2.5 rounded-full shrink-0', n.severity === 'danger' ? 'bg-danger ring-4 ring-red-100' : n.severity === 'warning' ? 'bg-warning ring-4 ring-amber-100' : 'bg-primary ring-4 ring-primary-100')} />
                  <button className="flex-1 text-left min-w-0" onClick={() => open(n)}>
                    <div className="flex flex-wrap items-center gap-2"><p className="font-medium text-navy">{n.title}</p><Badge tone={n.severity === 'danger' ? 'danger' : 'warning'}>{NT[n.type]}</Badge></div>
                    <p className="text-sm text-slate-600 mt-0.5">{n.body}</p>
                    <p className="text-xs text-slate-400 mt-1">{dateTimeFr(n.createdAt)}</p>
                  </button>
                  {n.status !== 'processed' && <Button size="sm" variant="ghost" icon={Check} onClick={() => setStatus([n.id], 'processed')}>Traité</Button>}
                </li>
              ))}
            </ul>
          )}
        </Card>
        <Card className="h-fit">
          <CardHeader title="Canaux de diffusion" subtitle="L'échec d'un canal n'annule jamais l'événement" />
          <ul className="px-5 pb-5 space-y-3 text-sm">
            {[[Smartphone, 'Application', 'Actif', 'success'], [Mail, 'E-mail', 'Adaptateur prévu (serveur)', 'neutral'], [MessageCircle, 'WhatsApp', 'Adaptateur prévu (serveur)', 'neutral']].map(([I, l, st, tone]) => {
              const Icon = I as typeof Mail
              return <li key={l as string} className="flex items-center gap-3"><span className="grid size-9 place-items-center rounded-xl bg-slate-100 text-slate-600"><Icon className="size-4" /></span><span className="flex-1 font-medium text-navy">{l as string}</span><Badge tone={tone as 'success'}>{st as string}</Badge></li>
            })}
          </ul>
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
