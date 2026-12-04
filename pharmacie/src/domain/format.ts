const nf = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 })

export const money = (n: number) => `${nf.format(Math.round(n))} FC`
export const num = (n: number) => nf.format(n)
export const compactMoney = (n: number) => {
  const a = Math.abs(n)
  if (a >= 1_000_000) return `${(n / 1_000_000).toLocaleString('fr-FR', { maximumFractionDigits: 1 })} M FC`
  if (a >= 10_000) return `${(n / 1000).toLocaleString('fr-FR', { maximumFractionDigits: 0 })} k FC`
  return money(n)
}

export const dateFr = (iso: string) =>
  new Date(iso.length === 10 ? iso + 'T12:00:00' : iso).toLocaleDateString('fr-FR', { day: '2-digit', month: 'short', year: 'numeric' })
export const dateTimeFr = (iso: string) =>
  new Date(iso).toLocaleString('fr-FR', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' })
export const timeFr = (iso: string) => new Date(iso).toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' })

export const uid = (p = '') => p + Date.now().toString(36) + Math.random().toString(36).slice(2, 8)

export function relativeDays(days: number): string {
  if (days < 0) return `périmé depuis ${-days} j`
  if (days === 0) return "expire aujourd'hui"
  if (days < 31) return `dans ${days} j`
  const m = Math.round(days / 30)
  return `dans ${m} mois`
}
