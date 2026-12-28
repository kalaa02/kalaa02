import { Molecules } from './features/Molecules'
import { HashRouter, Navigate, Route, Routes } from 'react-router-dom'
import { Layout } from './app/Layout'
import { useStore } from './data/store'
import { useCan } from './data/selectors'
import { Login } from './features/Login'
import { Dashboard } from './features/Dashboard'
import { Pos } from './features/Pos'
import { Sales } from './features/Sales'
import { Products } from './features/Products'
import { ProductDetail } from './features/ProductDetail'
import { Stock } from './features/Stock'
import { InvoicePage, Purchasing } from './features/Purchasing'
import { Cash } from './features/Cash'
import { Inventories, InventorySessionPage } from './features/Inventory'
import { GuidedCount } from './features/GuidedCount'
import { Restock } from './features/Restock'
import { Reports } from './features/Reports'
import { Attendance, Notifications } from './features/Misc'
import { Admin } from './features/Admin'
import { Journal } from './features/Journal'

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
          <Route path="ventes" element={<Sales />} />
          <Route path="cahier" element={<Journal />} />
          <Route path="produits" element={<Products />} />
          <Route path="produits/:id" element={<ProductDetail />} />
          <Route path="molecules" element={<Molecules />} />
          <Route path="stock" element={<Stock />} />
          <Route path="achats" element={<Purchasing />} />
          <Route path="achats/:id" element={<InvoicePage />} />
          <Route path="caisse" element={<Cash />} />
          <Route path="inventaires" element={<Inventories />} />
          <Route path="inventaires/guide" element={<GuidedCount />} />
          <Route path="inventaires/:id" element={<InventorySessionPage />} />
          <Route path="reappro" element={<Restock />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="presence" element={<Attendance />} />
          <Route path="rapports" element={<Reports />} />
          <Route path="admin" element={<Guard cap="users.manage"><Admin /></Guard>} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Route>
      </Routes>
    </HashRouter>
  )
}
