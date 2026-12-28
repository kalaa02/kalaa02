// Taille du texte, réglée sur chaque appareil (A− / A+). Tout l'écran est en « rem » : changer la taille
// de base de la page agrandit ou réduit textes, boutons et espacements ensemble.
import { useState } from 'react'
import { cx } from '../components/ui'

const KEY = 'pharmaflow.textSize'
export const TEXT_SIZES = [85, 92, 100, 110, 120, 135, 150]

export function getTextSize() { const v = Number(localStorage.getItem(KEY)); return TEXT_SIZES.includes(v) ? v : 100 }

/** Taille adaptée à l'écran : un peu plus petite sur les petits téléphones (≤ 360 px de large),
 *  un peu plus grande sur les tablettes ; le choix A− / A+ s'applique ensuite par-dessus. */
export function screenScale(w = window.innerWidth): number {
  if (w <= 330) return 0.88
  if (w <= 365) return 0.94
  if (w <= 480) return 1
  if (w <= 1024 && matchMedia('(pointer: coarse)').matches) return 1.06
  return 1
}
export function applyTextSize(v = getTextSize()) {
  const k = Math.round(v * screenScale() * 10) / 10
  document.documentElement.style.fontSize = k === 100 ? '' : `${k}%`
}
let watching = false
/** Recalcule la taille quand l'écran change (rotation, fenêtre redimensionnée). */
export function watchScreenSize() {
  if (watching) return
  watching = true
  let t: ReturnType<typeof setTimeout> | undefined
  window.addEventListener('resize', () => { clearTimeout(t); t = setTimeout(() => applyTextSize(), 150) })
}

/** Boutons A− / taille / A+ ; `dark` pour la barre latérale foncée. */
export function TextSizeControl({ dark, className }: { dark?: boolean; className?: string }) {
  const [v, setV] = useState(getTextSize)
  const set = (n: number) => { localStorage.setItem(KEY, String(n)); applyTextSize(n); setV(n) }
  const i = TEXT_SIZES.indexOf(v)
  const btn = cx('grid h-9 min-w-9 place-items-center rounded-lg px-2 font-semibold transition disabled:opacity-30',
    dark ? 'text-white/80 hover:bg-white/10' : 'bg-white text-navy ring-1 ring-slate-200 active:bg-slate-100')
  return (
    <div className={cx('flex items-center gap-1', className)} role="group" aria-label="Taille du texte">
      <span className={cx('mr-auto text-xs', dark ? 'text-white/60' : 'text-slate-500')}>Taille du texte</span>
      <button className={cx(btn, 'text-xs')} disabled={i <= 0} onClick={() => set(TEXT_SIZES[i - 1])} aria-label="Réduire le texte" title="Réduire le texte">A−</button>
      <button className={cx('w-12 rounded-lg text-xs tabular-nums', dark ? 'text-white/70 hover:bg-white/10' : 'text-slate-600')} onClick={() => set(100)} title="Taille normale (adaptée à cet écran)">{v} %</button>
      <button className={cx(btn, 'text-base')} disabled={i >= TEXT_SIZES.length - 1} onClick={() => set(TEXT_SIZES[i + 1])} aria-label="Agrandir le texte" title="Agrandir le texte">A+</button>
    </div>
  )
}
