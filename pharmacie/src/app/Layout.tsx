import { useEffect, useState } from 'react'
import { NavLink, Outlet, useLocation, useNavigate } from 'react-router-dom'
import {
  Bell, BarChart3, Boxes, ClipboardCheck, Clock, FileText, LayoutDashboard, LogOut, Menu, Package, Search,
  Settings, ShoppingCart, Truck, Wallet, Wifi, WifiOff, NotebookPen, CheckCircle2, AlertTriangle, Info, RefreshCcw, Receipt,
} from 'lucide-react'
import { Avatar, Badge, cx } from '../components/ui'
import { isForcedOffline, logout, setForcedOffline, useOnline, useStore, useToasts } from '../data/store'
import { useCan, useMe } from '../data/selectors'
import { GlobalSearch } from './GlobalSearch'
import { activeGrants } from '../data/services'

const NAV = [
  { to: '/', label: 'Tableau de bord', icon: LayoutDashboard, end: true },
  { to: '/vente', label: 'Vendre', icon: ShoppingCart, accent: true },
  { to: '/ventes', label: 'Historique ventes', icon: Receipt },
  { to: '/cahier', label: 'Cahier de caisse', icon: NotebookPen },
  { to: '/produits', label: 'Produits', icon: Package },
  { to: '/stock', label: 'Stock & lots', icon: Boxes },
  { to: '/achats', label: 'Achats & fournisseurs', icon: Truck },
  { to: '/caisse', label: 'Dépenses & caisse', icon: Wallet },
  { to: '/inventaires', label: 'Inventaires', icon: ClipboardCheck },
  { to: '/reappro', label: 'Réapprovisionnement', icon: FileText },
  { to: '/rapports', label: 'Rapports', icon: BarChart3, cap: 'reports.view' as const },
  { to: '/presence', label: 'Présence', icon: Clock },
  { to: '/admin', label: 'Administration', icon: Settings, cap: 'users.manage' as const },
]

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

  useEffect(() => setDrawer(false), [loc.pathname])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') { e.preventDefault(); setSearchOpen(true) }
      if (e.key === 'F2') { e.preventDefault(); nav('/vente') }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [nav])

  const items = NAV.filter((n) => !n.cap || can(n.cap))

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
            className={({ isActive }) => cx(
              'flex items-center gap-3 rounded-xl px-3 h-10 text-sm font-medium transition',
              isActive ? 'bg-white text-navy shadow-lg shadow-black/10' : 'text-white/75 hover:bg-white/10 hover:text-white',
            )}>
            {({ isActive }) => (<>
              <n.icon className={cx('size-[18px]', isActive && 'text-primary')} />
              <span className="flex-1">{n.label}</span>
              {n.accent && <kbd className={cx('text-[10px] rounded px-1.5 py-0.5', isActive ? 'bg-primary-50 text-primary' : 'bg-white/10 text-white/70')}>F2</kbd>}
            </>)}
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
      </div>
    </div>
  )

  return (
    <div className="flex h-full">
      <aside className="hidden lg:block w-64 shrink-0 h-full">{sidebar}</aside>
      {drawer && (
        <div className="fixed inset-0 z-40 lg:hidden">
          <div className="absolute inset-0 bg-navy-900/50" onClick={() => setDrawer(false)} />
          <div className="absolute left-0 top-0 bottom-0 w-72 anim-slide">{sidebar}</div>
        </div>
      )}

      <div className="flex-1 min-w-0 flex flex-col h-full">
        <header className="sticky top-0 z-30 h-16 shrink-0 flex items-center gap-3 px-4 sm:px-6 bg-background/80 backdrop-blur border-b border-slate-200/70">
          <button className="lg:hidden rounded-lg p-2 -ml-2 text-slate-600 hover:bg-slate-100" onClick={() => setDrawer(true)} aria-label="Menu"><Menu className="size-5" /></button>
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
              {unread > 0 && <span className="absolute top-1 right-1 min-w-4 h-4 rounded-full bg-danger text-white text-[10px] font-bold grid place-items-center px-1 ring-2 ring-background">{unread > 99 ? '99+' : unread}</span>}
            </NavLink>
          </div>
        </header>
        {!online && (
          <div className="bg-amber-50 border-b border-amber-200 text-amber-900 text-sm px-6 py-2 flex items-center gap-2">
            <WifiOff className="size-4" /> Mode hors ligne : les ventes restent possibles et seront synchronisées au retour de la connexion.
            {pending > 0 && <Badge tone="warning" className="ml-auto"><RefreshCcw className="size-3" /> {pending} en attente</Badge>}
          </div>
        )}
        <main className="flex-1 overflow-y-auto scrollbar-thin">
          <div className="mx-auto max-w-[1400px] p-4 sm:p-6 lg:p-8 pb-28 lg:pb-10">
            <Outlet />
          </div>
        </main>

        {/* Navigation mobile */}
        <nav className="lg:hidden fixed bottom-0 inset-x-0 z-30 bg-white/95 backdrop-blur border-t border-slate-200 grid grid-cols-5 pb-[env(safe-area-inset-bottom)]">
          {[NAV[0], NAV[4], NAV[1], NAV[5], NAV[7]].map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => cx('flex flex-col items-center justify-center gap-0.5 h-16 text-[11px] font-medium', isActive ? 'text-primary' : 'text-slate-500')}>
              {n.accent
                ? <span className="-mt-7 grid size-14 place-items-center rounded-2xl bg-gradient-to-br from-primary to-navy text-white shadow-lift ring-4 ring-white"><n.icon className="size-6" /></span>
                : <n.icon className="size-5" />}
              <span>{n.accent ? 'Vendre' : n.label.split(' ')[0]}</span>
            </NavLink>
          ))}
        </nav>
      </div>
      <GlobalSearch open={searchOpen} onClose={() => setSearchOpen(false)} />
      <Toasts />
    </div>
  )
}

function Toasts() {
  const toasts = useToasts()
  return (
    <div className="fixed z-[60] bottom-20 lg:bottom-6 right-4 left-4 sm:left-auto sm:w-96 space-y-2 pointer-events-none" aria-live="polite">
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

