import { Suspense, useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, BarChart3, LayoutDashboard, LogOut, Menu, Package, Search,
  Settings, ShoppingCart, Truck, Wifi, WifiOff, CheckCircle2, AlertTriangle, Info, RefreshCcw, Receipt,
} from 'lucide-react'
import { Avatar, Badge, cx } from '../components/ui'
import { act, getState, isForcedOffline, logout, setForcedOffline, useOnline, useStore, useToasts } from '../data/store'
import { useCan, useMe } from '../data/selectors'
import { GlobalSearch } from './GlobalSearch'
import { TextSizeControl } from './textSize'
import { activeGrants, createRequisitionNotice, requisitionDue } from '../data/services'

type Cap = 'reports.view' | 'users.manage'
interface Sub { to: string; label: string; cap?: Cap }
interface Group { label: string; short: string; icon: typeof Package; subs: Sub[]; end?: boolean; accent?: boolean }

/** Menu regroupé : une entrée par grand domaine, les pages voisines deviennent des onglets en haut de page. */
const NAV: Group[] = [
  { label: 'Tableau de bord', short: 'Accueil', icon: LayoutDashboard, end: true, subs: [{ to: '/', label: 'Tableau de bord' }] },
  { label: 'Vendre', short: 'Vendre', icon: ShoppingCart, accent: true, subs: [{ to: '/vente', label: 'Vendre' }] },
  { label: 'Ventes & caisse', short: 'Ventes', icon: Receipt, subs: [
    { to: '/ventes', label: 'Historique des ventes' }, { to: '/cahier', label: 'Cahier de caisse' }, { to: '/caisse', label: 'Dépenses & caisse' }] },
  { label: 'Produits & stock', short: 'Produits', icon: Package, subs: [
    { to: '/produits', label: 'Produits' }, { to: '/stock', label: 'Stock & lots' }, { to: '/molecules', label: 'Molécules' }, { to: '/inventaires', label: 'Inventaires' }] },
  { label: 'Achats & fournisseurs', short: 'Achats', icon: Truck, subs: [
    { to: '/achats', label: 'Factures & fournisseurs' }, { to: '/reappro', label: 'Réapprovisionnement' }] },
  { label: 'Rapports', short: 'Rapports', icon: BarChart3, subs: [{ to: '/rapports', label: 'Rapports' }] },
  { label: 'Équipe & réglages', short: 'Équipe', icon: Settings, subs: [
    { to: '/presence', label: 'Présence' }, { to: '/admin', label: 'Administration', cap: 'users.manage' }] },
]

const inSub = (path: string, to: string) => (to === '/' ? path === '/' : path === to || path.startsWith(to + '/'))


export function Layout() {
  const me = useMe()!
  const can = useCan()
  const online = useOnline()
  const pending = useStore((s) => s.syncQueue.length)
  const unread = useStore((s) => s.notifications.filter((n) => n.status === 'unread').length)
  const pharmacy = useStore((s) => s.settings.pharmacyName)
  const [searchOpen, setSearchOpen] = useState(false)
  const [drawer, setDrawer] = useState(false)
  const loc = useLocation()
  const nav = useNavigate()

  const [account, setAccount] = useState(false)
  useEffect(() => { setDrawer(false); setAccount(false) }, [loc.pathname])
  // Réquisition quotidienne à l'heure réglée (Équipe & réglages) : une notification par jour, pour le Responsable
  const isManager = can('reports.view')
  useEffect(() => {
    if (!isManager) return
    const check = () => {
      if (!requisitionDue(getState())) return
      const n = act((d, c) => createRequisitionNotice(d, c), { silent: true })
      if (n && typeof Notification !== 'undefined' && Notification.permission === 'granted') {
        try { new Notification(n.title, { body: n.body, icon: './favicon.svg' }) } catch { /* notifications système indisponibles */ }
      }
    }
    check()
    const t = window.setInterval(check, 60_000)
    return () => window.clearInterval(t)
  }, [isManager])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true) }
      if (e.key === 'F2') { e.preventDefault(); nav('/vente') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nav])

  // groupes visibles (sous-pages autorisées) ; un groupe réduit à une page prend le nom de cette page
  const items = NAV.map((g) => ({ ...g, subs: g.subs.filter((x) => !x.cap || can(x.cap)) })).filter((g) => g.subs.length)
    .map((g) => ({ ...g, to: g.subs[0].to, label: g.subs.length === 1 && g.subs[0].to !== '/' ? g.subs[0].label : g.label }))
  const current = items.find((g) => g.subs.some((x) => inSub(loc.pathname, x.to)))
  const showTabs = current && current.subs.length > 1 && current.subs.some((x) => x.to === loc.pathname)
  const isOn = (g: (typeof items)[number]) => g === current

  const sidebar = (
    <div className="flex h-full flex-col bg-hero text-white">
      <div className="flex items-center gap-3 px-5 h-16 shrink-0">
        <span className="grid size-9 place-items-center rounded-xl bg-white/15 ring-1 ring-white/20 backdrop-blur">
          <svg viewBox="0 0 24 24" className="size-5" fill="white"><path d="M9.5 3h5v6.5H21v5h-6.5V21h-5v-6.5H3v-5h6.5z" /></svg>
        </span>
        <div className="min-w-0">
          <p className="font-bold tracking-tight leading-tight">PharmaFlow</p>
          <p className="text-[11px] text-white/60 truncate">{pharmacy}</p>
          <p className="text-[10px] text-white/40 truncate">Version du {__APP_VERSION__}</p>
        </div>
      </div>
      <nav className="flex-1 overflow-y-auto px-3 py-2 space-y-0.5 scrollbar-thin">
        {items.map((n) => (
          <NavLink key={n.to} to={n.to} end={n.end}
            className={() => cx(
              'flex items-center gap-3 rounded-xl px-3 h-10 text-sm font-medium transition',
              isOn(n) ? 'bg-white text-navy shadow-lg shadow-black/10' : 'text-white/75 hover:bg-white/10 hover:text-white',
            )}>
            {() => { const isActive = isOn(n); return (<>
              <n.icon className={cx('size-[18px]', isActive && 'text-primary')} />
              <span className="flex-1">{n.label}</span>
              {n.accent && <kbd className={cx('text-[10px] rounded px-1.5 py-0.5', isActive ? 'bg-primary-50 text-primary' : 'bg-white/10 text-white/70')}>F2</kbd>}
            </>) }}
          </NavLink>
        ))}
      </nav>
      <div className="p-3 shrink-0">
        <div className="rounded-2xl bg-white/10 ring-1 ring-white/15 p-3 flex items-center gap-3">
          <Avatar name={me.displayName} className="size-9 ring-2 ring-white/30" />
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold truncate">{me.displayName}</p>
            <p className="text-[11px] text-white/60">{me.role === 'manager' ? 'Responsable' : activeGrants(me).length ? 'Opérateur · droits étendus' : 'Opérateur'}</p>
          </div>
          <button onClick={logout} className="rounded-lg p-2 text-white/70 hover:bg-white/10 hover:text-white" title="Se déconnecter" aria-label="Se déconnecter"><LogOut className="size-4" /></button>
        </div>
        <TextSizeControl dark className="mt-2 px-1" />
        <button onClick={() => void import('./liveUpdate').then((m) => m.checkUpdate())} className="mt-1 flex w-full items-center gap-2 rounded-lg px-1 py-1.5 text-xs text-white/70 hover:bg-white/10 hover:text-white"><RefreshCcw className="size-3.5" /> Rechercher une mise à jour</button>
      </div>
    </div>
  )

  return (
    <div className="flex h-full">
      <aside className="hidden lg:block w-64 shrink-0 h-full">{sidebar}</aside>
      {/* Téléphone : tout le menu dans un panneau qui monte du bas (à portée du pouce) */}
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden" role="dialog" aria-modal aria-label="Menu">
          <div className="absolute inset-0 bg-navy-900/50 backdrop-blur-[2px]" onClick={() => setDrawer(false)} />
          <div className="anim-pop absolute inset-x-0 bottom-0 max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] overflow-y-auto scrollbar-thin rounded-t-3xl bg-white shadow-2xl px-4 pt-3 pb-[calc(1rem+env(safe-area-inset-bottom))]">
            <div className="mx-auto mb-3 h-1.5 w-10 rounded-full bg-slate-200" />
            <AccountRow me={me} onClose={() => setDrawer(false)} />
            <div className="mt-3 space-y-3">
              {/* pages seules (tableau de bord, vendre, rapports…) en raccourcis, puis les groupes avec leurs onglets */}
              <div className="grid grid-cols-2 gap-2">
                {items.filter((g) => g.subs.length === 1).map((g) => (
                  <NavLink key={g.to} to={g.to} end={g.end}
                    className={() => cx('flex items-center gap-2 min-h-12 rounded-xl px-3 py-2 text-sm font-medium ring-1 transition',
                      isOn(g) ? 'bg-primary-50 text-primary ring-primary/30' : 'bg-slate-50 text-navy ring-slate-200 active:bg-slate-100')}>
                    <g.icon className="size-4 shrink-0" />{g.label}
                  </NavLink>
                ))}
              </div>
              {items.filter((g) => g.subs.length > 1).map((g) => (
                <div key={g.label}>
                  <p className="flex items-center gap-2 px-1 mb-1.5 text-xs font-semibold uppercase tracking-wide text-slate-400"><g.icon className="size-3.5" />{g.label}</p>
                  <div className="grid grid-cols-2 gap-2">
                    {g.subs.map((x) => (
                      <NavLink key={x.to} to={x.to} end
                        className={({ isActive }) => cx('flex items-center min-h-12 rounded-xl px-3 py-2 text-sm font-medium ring-1 transition',
                          isActive ? 'bg-primary-50 text-primary ring-primary/30' : 'bg-slate-50 text-navy ring-slate-200 active:bg-slate-100')}>
                        {x.label}
                      </NavLink>
                    ))}
                  </div>
                </div>
              ))}
              <NavLink to="/notifications" className="flex items-center gap-2 min-h-12 rounded-xl px-3 text-sm font-medium bg-slate-50 text-navy ring-1 ring-slate-200"><Bell className="size-4" /> Notifications {unread > 0 && <Badge tone="danger" className="ml-auto">{unread}</Badge>}</NavLink>
            </div>
            <p className="mt-4 text-center text-[11px] text-slate-400">{pharmacy} · version du {__APP_VERSION__}</p>
          </div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col h-full">
        {/* pt : barre d'état du téléphone (application Android plein écran) */}
        <header className="sticky top-0 z-30 h-[calc(4rem+env(safe-area-inset-top))] pt-[env(safe-area-inset-top)] shrink-0 flex items-center gap-2 sm:gap-3 px-3 sm:px-6 bg-background/80 backdrop-blur border-b border-slate-200/70">
          <button onClick={() => setSearchOpen(true)}
            className="flex-1 min-w-0 max-w-xl flex items-center gap-3 h-10 rounded-xl bg-white px-3 text-sm text-slate-400 ring-1 ring-slate-200 hover:ring-slate-300 transition text-left">
            <Search className="size-4" />
            <span className="flex-1 truncate"><span className="sm:hidden">Rechercher…</span><span className="hidden sm:inline">Rechercher produit, lot, facture, fournisseur…</span></span>
            <kbd className="hidden sm:inline text-[11px] rounded-md bg-slate-100 px-1.5 py-0.5 text-slate-500 font-sans">Ctrl K</kbd>
          </button>
          <div className="flex items-center gap-1.5 ml-auto shrink-0">
            <button onClick={() => setForcedOffline(!isForcedOffline())} title="Basculer le mode hors ligne (démonstration)"
              className={cx('flex items-center gap-1.5 h-9 rounded-full px-3 text-xs font-medium ring-1 transition',
                online ? 'bg-emerald-50 text-success ring-emerald-200' : 'bg-amber-50 text-amber-800 ring-amber-200')}>
              {online ? <Wifi className="size-3.5" /> : <WifiOff className="size-3.5" />}
              <span className="hidden sm:inline">{online ? 'En ligne' : 'Hors ligne'}</span>
              {pending > 0 && <span className="rounded-full bg-amber-500 text-white px-1.5 text-[10px]">{pending}</span>}
            </button>
            <NavLink to="/notifications" className="relative rounded-xl p-2.5 text-slate-600 hover:bg-slate-100" aria-label="Notifications">
              <Bell className="size-5" />
              {unread > 0 && <span className="absolute top-1 right-1 min-w-4 h-4 rounded-full bg-danger text-white text-[10px] font-bold grid place-items-center px-1 ring-2 ring-background">{unread > 15 ? '15+' : unread}</span>}
            </NavLink>
            <div className="relative lg:hidden">
              <button onClick={() => setAccount(!account)} aria-label="Mon compte" aria-expanded={account} className="rounded-full p-0.5 ring-2 ring-transparent hover:ring-slate-200">
                <Avatar name={me.displayName} className="size-9" />
              </button>
              {account && <>
                <div className="fixed inset-0 z-40" onClick={() => setAccount(false)} />
                <div className="anim-pop absolute right-0 top-12 z-50 w-72 max-w-[calc(100vw-1.5rem)] rounded-2xl bg-white p-3 shadow-2xl ring-1 ring-slate-200">
                  <AccountRow me={me} onClose={() => setAccount(false)} />
                </div>
              </>}
            </div>
          </div>
        </header>
        {!online && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-6 py-2 flex items-center gap-2">
            <WifiOff className="size-4" /> Mode hors ligne : les ventes restent possibles et seront synchronisées au retour de la connexion.
            {pending > 0 && <Badge tone="warning" className="ml-auto"><RefreshCcw className="size-3" /> {pending} en attente</Badge>}
          </div>
        )}
        <UpdateBanner />
        <main className="flex-1 overflow-y-auto scrollbar-thin">
          <div className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8 pb-[calc(7rem+env(safe-area-inset-bottom))] lg:pb-10">
            {showTabs && (
              <nav className="mb-5 -mt-1 flex gap-1 overflow-x-auto scrollbar-thin rounded-xl bg-slate-100 p-1 w-fit max-w-full" aria-label={current.label}>
                {current.subs.map((x) => (
                  <NavLink key={x.to} to={x.to} end
                    className={({ isActive }) => cx('whitespace-nowrap rounded-lg px-3.5 h-9 grid place-items-center text-sm font-medium transition',
                      isActive ? 'bg-white text-navy shadow-sm' : 'text-slate-600 hover:text-navy')}>
                    {x.label}
                  </NavLink>
                ))}
              </nav>
            )}
            <Suspense fallback={<div className="grid h-40 place-items-center text-sm text-slate-400">Chargement…</div>}><Outlet /></Suspense>
          </div>
        </main>

        {/* Navigation mobile */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 pb-[env(safe-area-inset-bottom)]">
          {[0, 3, 1, 2].map((i) => items.find((g) => g.icon === NAV[i].icon)).filter((n) => !!n).map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={() => cx('flex flex-col items-center justify-center gap-0.5 h-16 text-[11px] font-medium', isOn(n) ? 'text-primary' : 'text-slate-500')}>
              {n.accent
                ? <span className="-mt-7 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-primary to-navy text-white shadow-lift ring-4 ring-white"><n.icon className="size-6" /></span>
                : <n.icon className="size-5" />}
              <span>{n.short}</span>
            </NavLink>
          ))}
          <button onClick={() => setDrawer(true)} aria-label="Menu" className={cx('flex flex-col items-center justify-center gap-0.5 h-16 text-[11px] font-medium', drawer ? 'text-primary' : 'text-slate-500')}>
            <Menu className="size-5" /><span>Menu</span>
          </button>
        </nav>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Toasts />
    </div>
  )
}

/** Nom, rôle et déconnexion (téléphone : menu du compte et panneau Menu). */
function AccountRow({ me, onClose }: { me: NonNullable<ReturnType<typeof useMe>>; onClose: () => void }) {
  return (
    <div className="rounded-2xl bg-slate-50 ring-1 ring-slate-200 p-3">
      <div className="flex items-center gap-3">
        <Avatar name={me.displayName} className="size-10 shrink-0" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-navy break-words">{me.displayName}</p>
          <p className="text-xs text-slate-500">{me.role === 'manager' ? 'Responsable' : activeGrants(me).length ? 'Opérateur · droits étendus' : 'Opérateur'}</p>
        </div>
      </div>
      <TextSizeControl className="mt-3" />
      <button onClick={() => void import('./liveUpdate').then((m) => m.checkUpdate())} className="mt-3 w-full flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-medium text-primary bg-white ring-1 ring-primary/30 active:bg-primary-50">
        <RefreshCcw className="size-4" /> Rechercher une mise à jour
      </button>
      <button onClick={() => { onClose(); logout() }} className="mt-3 w-full flex items-center justify-center gap-2 h-11 rounded-xl text-sm font-medium text-danger bg-white ring-1 ring-red-200 active:bg-red-50">
        <LogOut className="size-4" /> Se déconnecter
      </button>
    </div>
  )
}

function Toasts() {
  const toasts = useToasts()
  return (
    <div className="fixed z-[60] bottom-[calc(5.5rem+env(safe-area-inset-bottom))] lg:bottom-6 right-4 left-4 sm:left-auto sm:w-96 space-y-2 pointer-events-none" aria-live="polite">
      {toasts.map((t) => (
        <div key={t.id} className={cx('anim-slide pointer-events-auto rounded-2xl px-4 py-3 shadow-2xl flex gap-3 items-start text-sm ring-1',
          t.tone === 'success' && 'bg-navy text-white ring-white/10',
          t.tone === 'danger' && 'bg-white text-slate-800 ring-red-200',
          t.tone === 'info' && 'bg-white text-slate-800 ring-slate-200')}>
          {t.tone === 'success' ? <CheckCircle2 className="size-5 text-emerald-400 shrink-0" /> : t.tone === 'danger' ? <AlertTriangle className="size-5 text-danger shrink-0" /> : <Info className="size-5 text-primary shrink-0" />}
          <div className="flex-1">
            <p className="font-medium">{t.message}</p>
            {t.detail && <p className="text-xs opacity-60 mt-0.5 font-mono">{t.detail}</p>}
          </div>
        </div>
      ))}
    </div>
  )
}


/** Bandeau « nouvelle version prête » (application Android) : appliquée d'un geste, ou toute seule à la mise en arrière-plan. */
function UpdateBanner() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    const on = () => setReady(true)
    window.addEventListener('pharmaflow:update-ready', on)
    import('./liveUpdate').then((m) => { if (m.updateReady()) setReady(true) }).catch(() => {})
    return () => window.removeEventListener('pharmaflow:update-ready', on)
  }, [])
  if (!ready) return null
  return (
    <div className="flex items-center gap-3 bg-primary px-4 py-2 text-sm text-white">
      <RefreshCcw className="size-4 shrink-0" />
      <span className="flex-1">Nouvelle version prête.</span>
      <button type="button" onClick={() => import('./liveUpdate').then((m) => m.applyNow())} className="rounded-lg bg-white px-3 py-1 text-xs font-semibold text-primary">Mettre à jour</button>
    </div>
  )
}
