// « Seuils & commandes » : réquisition, seuils par molécule et réglages (marges, seuils automatiques) sur une seule page.
import { useSearchParams } from 'react-router-dom'
import { Tabs } from '../components/ui'
import { useCan } from '../data/selectors'
import { Restock } from './Restock'
import { Molecules } from './Molecules'
import { PricingCard } from './PricingCard'

type Tab = 'commandes' | 'molecules' | 'reglages'

export function Thresholds() {
  const can = useCan()
  const [params, setParams] = useSearchParams()
  const reglages = can('settings.edit')
  const raw = params.get('onglet') as Tab | null
  const tab: Tab = raw === 'molecules' || (raw === 'reglages' && reglages) ? raw : 'commandes'
  return (
    <div>
      <div className="mb-4"><Tabs value={tab} onChange={(v) => setParams(v === 'commandes' ? {} : { onglet: v }, { replace: true })} items={[
        { value: 'commandes', label: 'À commander' },
        { value: 'molecules', label: 'Molécules' },
        ...(reglages ? [{ value: 'reglages' as Tab, label: 'Réglages' }] : []),
      ]} /></div>
      {tab === 'commandes' && <Restock />}
      {tab === 'molecules' && <Molecules />}
      {tab === 'reglages' && <div className="grid lg:grid-cols-2 gap-6"><PricingCard /></div>}
    </div>
  )
}
