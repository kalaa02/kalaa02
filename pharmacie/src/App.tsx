import { lazy, type ComponentType } from 'react'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './app/Layout'
import { useStore } from './data/store'
import { useCan } from './data/selectors'
import { Login } from './features/Login'
import { Dashboard } from './features/Dashboard'
import { Pos } from './features/Pos'
import { Products } from './features/Products'

// Pages chargées à la demande : démarrage plus rapide. Elles sont toutes préchargées juste après
// l'ouverture (temps libre), pour rester disponibles hors connexion.
const PAGES = {
  Molecules: () => import('./features/Molecules').then((m) => ({ default: m.Molecules })),
  Sales: () => import('./features/Sales').then((m) => ({ default: m.Sales })),
  ProductDetail: () => import('./features/ProductDetail').then((m) => ({ default: m.ProductDetail })),
  Stock: () => import('./features/Stock').then((m) => ({ default: m.Stock })),
  Cash: () => import('./features/Cash').then((m) => ({ default: m.Cash })),
  GuidedCount: () => import('./features/GuidedCount').then((m) => ({ default: m.GuidedCount })),
  Restock: () => import('./features/Restock').then((m) => ({ default: m.Restock })),
  Reports: () => import('./features/Reports').then((m) => ({ default: m.Reports })),
  Admin: () => import('./features/Admin').then((m) => ({ default: m.Admin })),
  Journal: () => import('./features/Journal').then((m) => ({ default: m.Journal })),
  InvoicePage: () => import('./features/Purchasing').then((m) => ({ default: m.InvoicePage })),
  Purchasing: () => import('./features/Purchasing').then((m) => ({ default: m.Purchasing })),
  Inventories: () => import('./features/Inventory').then((m) => ({ default: m.Inventories })),
  InventorySessionPage: () => import('./features/Inventory').then((m) => ({ default: m.InventorySessionPage })),
  Attendance: () => import('./features/Misc').then((m) => ({ default: m.Attendance })),
  Notifications: () => import('./features/Misc').then((m) => ({ default: m.Notifications })),
}
type Loader = () => Promise<{ default: ComponentType }>
const L = Object.fromEntries(Object.entries(PAGES).map(([k, f]) => [k, lazy(f as Loader)])) as unknown as Record<keyof typeof PAGES, ComponentType>
const preload = () => Object.values(PAGES).forEach((f) => void f().catch(() => {}))
if (typeof window !== 'undefined') window.addEventListener('load', () => ('requestIdleCallback' in window ? window.requestIdleCallback(preload) : setTimeout(preload, 1500)))

function Guard({ cap, children }: { cap: 'users.manage'; children: React.ReactNode }) {
  const can = useCan()
  return can(cap) ? <>{children}</> : <Navigate to="/" replace />
}

export default function App() {
  const logged = useStore((s) => !!s.users.find((u) => u.id === s.currentUserId && u.active))
  if (!logged) return <Login />
  return (
    <HashRouter>
      <Routes>
        <Route element={<Layout />}>
          <Route index element={<Dashboard />} />
          <Route path="vente" element={<Pos />} />
          <Route path="ventes" element={<L.Sales />} />
          <Route path="cahier" element={<L.Journal />} />
          <Route path="produits" element={<Products />} />
          <Route path="produits/:id" element={<L.ProductDetail />} />
          <Route path="molecules" element={<L.Molecules />} />
          <Route path="stock" element={<L.Stock />} />
          <Route path="achats" element={<L.Purchasing />} />
          <Route path="achats/:id" element={<L.InvoicePage />} />
          <Route path="caisse" element={<L.Cash />} />
          <Route path="inventaires" element={<L.Inventories />} />
          <Route path="inventaires/guide" element={<L.GuidedCount />} />
          <Route path="inventaires/:id" element={<L.InventorySessionPage />} />
          <Route path="reappro" element={<L.Restock />} />
          <Route path="notifications" element={<L.Notifications />} />
          <Route path="presence" element={<L.Attendance />} />
          <Route path="rapports" element={<L.Reports />} />
          <Route path="admin" element={<Guard cap="users.manage"><L.Admin /></Guard>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}
