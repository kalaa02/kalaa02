import { useEffect, useRef, type ButtonHTMLAttributes, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react'
import { X, type LucideIcon } from 'lucide-react'
import { LEGEND, URGENCY, type Urgency } from '../domain/urgency'

export const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(' ')

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger' | 'success'
const VARIANTS: Record<Variant, string> = {
  primary: 'bg-primary text-white hover:bg-primary-600 shadow-sm shadow-primary/30',
  secondary: 'bg-white text-slate-700 ring-1 ring-slate-200 hover:bg-slate-50 hover:ring-slate-300',
  ghost: 'text-slate-600 hover:bg-slate-100',
  danger: 'bg-danger text-white hover:bg-red-800 shadow-sm shadow-red-900/20',
  success: 'bg-success text-white hover:bg-emerald-900',
}

export function Button({ variant = 'primary', size = 'md', icon: Icon, className, children, ...rest }:
  ButtonHTMLAttributes<HTMLButtonElement> & { variant?: Variant; size?: 'sm' | 'md' | 'lg'; icon?: LucideIcon }) {
  return (
    <button
      {...rest}
      className={cx(
        'inline-flex items-center justify-center gap-2 rounded-xl font-medium transition active:scale-[.98] disabled:opacity-40 disabled:pointer-events-none select-none whitespace-nowrap',
        size === 'sm' && 'h-8 px-3 text-sm', size === 'md' && 'h-10 px-4 text-sm', size === 'lg' && 'h-12 px-5 text-base',
        VARIANTS[variant], className,
      )}
    >
      {Icon && <Icon className={size === 'lg' ? 'size-5' : 'size-4'} strokeWidth={2.2} />}
      {children}
    </button>
  )
}

export function Card({ className, children, ...rest }: { className?: string; children: ReactNode } & React.HTMLAttributes<HTMLDivElement>) {
  return <div {...rest} className={cx('rounded-2xl bg-white shadow-card ring-1 ring-slate-900/5', className)}>{children}</div>
}

export function CardHeader({ title, subtitle, action, icon: Icon }: { title: ReactNode; subtitle?: ReactNode; action?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex items-start justify-between gap-3 px-5 pt-4 pb-3">
      <div className="flex items-center gap-2.5 min-w-0">
        {Icon && <span className="grid size-8 place-items-center rounded-lg bg-primary-50 text-primary"><Icon className="size-4" /></span>}
        <div className="min-w-0">
          <h3 className="font-semibold text-navy truncate">{title}</h3>
          {subtitle && <p className="text-xs text-slate-500 truncate">{subtitle}</p>}
        </div>
      </div>
      {action}
    </div>
  )
}

type Tone = 'neutral' | 'primary' | 'success' | 'warning' | 'danger' | 'violet'
const TONES: Record<Tone, string> = {
  neutral: 'bg-slate-100 text-slate-700 ring-slate-200',
  primary: 'bg-primary-50 text-primary-700 ring-primary-100',
  success: 'bg-emerald-50 text-success ring-emerald-200',
  warning: 'bg-amber-50 text-amber-800 ring-amber-200',
  danger: 'bg-red-50 text-danger ring-red-200',
  violet: 'bg-violet-50 text-violet-700 ring-violet-200',
}
export function Badge({ tone = 'neutral', children, dot, className }: { tone?: Tone; children: ReactNode; dot?: boolean; className?: string }) {
  return (
    <span className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', TONES[tone], className)}>
      {dot && <span className="size-1.5 rounded-full bg-current" />}
      {children}
    </span>
  )
}

export function Field({ label, hint, error, children, className }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode; className?: string }) {
  return (
    <label className={cx('block', className)}>
      <span className="mb-1.5 block text-sm font-medium text-slate-700">{label}</span>
      {children}
      {hint && !error && <span className="mt-1 block text-xs text-slate-500">{hint}</span>}
      {error && <span className="mt-1 block text-xs text-danger">{error}</span>}
    </label>
  )
}

const inputCls = 'w-full h-10 rounded-xl bg-white px-3 text-sm ring-1 ring-slate-200 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-primary transition disabled:bg-slate-50'
export function Input(props: InputHTMLAttributes<HTMLInputElement>) {
  return <input {...props} className={cx(inputCls, props.className)} />
}
export function Select(props: SelectHTMLAttributes<HTMLSelectElement>) {
  return <select {...props} className={cx(inputCls, 'pr-8', props.className)} />
}
export function Textarea(props: React.TextareaHTMLAttributes<HTMLTextAreaElement>) {
  return <textarea {...props} className={cx(inputCls, 'h-auto min-h-20 py-2', props.className)} />
}

export function Modal({ open, onClose, title, subtitle, children, footer, size = 'md' }:
  { open: boolean; onClose: () => void; title: ReactNode; subtitle?: ReactNode; children: ReactNode; footer?: ReactNode; size?: 'sm' | 'md' | 'lg' | 'xl' }) {
  const ref = useRef<HTMLDivElement>(null)
  // onClose change à chaque rendu chez l'appelant : on le garde dans une référence pour ne
  // placer le curseur sur le premier champ qu'à l'ouverture (sinon il y revenait à chaque frappe).
  const closeRef = useRef(onClose)
  useEffect(() => { closeRef.current = onClose })
  useEffect(() => {
    if (!open) return
    ref.current?.querySelector<HTMLElement>('input,select,textarea,button[data-autofocus]')?.focus()
  }, [open])
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && closeRef.current()
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open])
  if (!open) return null
  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6" role="dialog" aria-modal>
      <div className="absolute inset-0 bg-navy-900/50 backdrop-blur-[2px]" onClick={onClose} />
      <div ref={ref} className={cx(
        'anim-pop relative w-full bg-white shadow-2xl rounded-t-3xl sm:rounded-3xl max-h-[calc(100dvh-env(safe-area-inset-top)-1rem)] sm:max-h-[92vh] flex flex-col pb-[env(safe-area-inset-bottom)] sm:pb-0',
        size === 'sm' && 'sm:max-w-md', size === 'md' && 'sm:max-w-lg', size === 'lg' && 'sm:max-w-2xl', size === 'xl' && 'sm:max-w-4xl',
      )}>
        <div className="flex items-start justify-between gap-4 px-6 pt-5 pb-3">
          <div>
            <h2 className="text-lg font-semibold text-navy">{title}</h2>
            {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
          </div>
          <button onClick={onClose} className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Fermer"><X className="size-5" /></button>
        </div>
        <div className="px-6 pb-5 overflow-y-auto scrollbar-thin">{children}</div>
        {footer && <div className="flex flex-wrap justify-end gap-2 border-t border-slate-100 px-6 py-4 bg-slate-50/60 rounded-b-3xl">{footer}</div>}
      </div>
    </div>
  )
}

export function PageHeader({ title, subtitle, actions, icon: Icon }: { title: string; subtitle?: ReactNode; actions?: ReactNode; icon?: LucideIcon }) {
  return (
    <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between mb-6 anim-fade-up">
      <div className="flex items-center gap-3">
        {Icon && <span className="hidden sm:grid size-11 place-items-center rounded-2xl bg-gradient-to-br from-primary to-navy text-white shadow-lift"><Icon className="size-5" /></span>}
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-navy">{title}</h1>
          {subtitle && <p className="text-sm text-slate-500 mt-0.5">{subtitle}</p>}
        </div>
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  )
}

export function Empty({ icon: Icon, title, text, action }: { icon: LucideIcon; title: string; text?: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      <span className="grid size-14 place-items-center rounded-2xl bg-slate-100 text-slate-400 mb-3"><Icon className="size-7" /></span>
      <p className="font-medium text-slate-700">{title}</p>
      {text && <p className="text-sm text-slate-500 mt-1 max-w-sm">{text}</p>}
      {action && <div className="mt-4">{action}</div>}
    </div>
  )
}

export function Stat({ label, value, icon: Icon, tone = 'primary', hint, onClick, trend }:
  { label: string; value: ReactNode; icon: LucideIcon; tone?: 'primary' | 'success' | 'warning' | 'danger' | 'navy' | 'violet' | 'red' | 'purple' | 'orange' | 'yellow'; hint?: ReactNode; onClick?: () => void; trend?: number }) {
  const t = {
    primary: 'from-primary/15 to-primary/5 text-primary',
    success: 'from-success/15 to-success/5 text-success',
    warning: 'from-warning/20 to-warning/5 text-warning',
    danger: 'from-danger/15 to-danger/5 text-danger',
    navy: 'from-navy/15 to-navy/5 text-navy',
    violet: 'from-violet-500/15 to-violet-500/5 text-violet-600',
    red: 'from-red-600/20 to-red-600/5 text-red-600',
    purple: 'from-violet-600/20 to-violet-600/5 text-violet-700',
    orange: 'from-orange-500/20 to-orange-500/5 text-orange-600',
    yellow: 'from-yellow-400/30 to-yellow-400/5 text-yellow-700',
  }[tone]
  return (
    <Card className={cx('p-4 sm:p-5 group relative overflow-hidden', onClick && 'cursor-pointer hover:shadow-lift hover:-translate-y-0.5 transition')} onClick={onClick}>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[13px] font-medium text-slate-500">{label}</p>
        <span className={cx('grid size-9 place-items-center rounded-xl bg-gradient-to-br', t)}><Icon className="size-[18px]" /></span>
      </div>
      <p className="mt-2 text-2xl font-bold tracking-tight text-navy tabular">{value}</p>
      <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 min-h-4">
        {trend !== undefined && Number.isFinite(trend) && (
          <span className={cx('font-semibold', trend >= 0 ? 'text-success' : 'text-danger')}>{trend >= 0 ? '▲' : '▼'} {Math.abs(trend).toFixed(0)} %</span>
        )}
        {hint}
      </div>
    </Card>
  )
}

export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { value: T; label: ReactNode; count?: number }[] }) {
  return (
    <div className="inline-flex rounded-xl bg-slate-100 p-1 gap-1 overflow-x-auto max-w-full scrollbar-thin">
      {items.map((it) => (
        <button key={it.value} onClick={() => onChange(it.value)}
          className={cx('px-3 h-8 rounded-lg text-sm font-medium transition whitespace-nowrap flex items-center gap-1.5',
            value === it.value ? 'bg-white text-navy shadow-sm' : 'text-slate-500 hover:text-slate-700')}>
          {it.label}
          {it.count !== undefined && <span className={cx('rounded-full px-1.5 text-[11px]', value === it.value ? 'bg-primary-50 text-primary' : 'bg-slate-200 text-slate-600')}>{it.count}</span>}
        </button>
      ))}
    </div>
  )
}

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cx('overflow-x-auto scrollbar-thin', className)}>
      <table className="w-full text-sm">
        <thead>
          <tr className="text-left text-xs uppercase tracking-wide text-slate-500 border-b border-slate-100">
            {head.map((h, i) => <th key={i} className="px-4 py-2.5 font-medium whitespace-nowrap">{h}</th>)}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">{children}</tbody>
      </table>
    </div>
  )
}

export function Progress({ value, tone = 'primary' }: { value: number; tone?: 'primary' | 'warning' | 'danger' | 'success' | 'purple' | 'yellow' | 'lime' | 'indigo' }) {
  const c = { primary: 'bg-primary', warning: 'bg-warning', danger: 'bg-danger', success: 'bg-success', purple: 'bg-violet-600', yellow: 'bg-yellow-400', lime: 'bg-lime-500', indigo: 'bg-indigo-500' }[tone]
  return <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden"><div className={cx('h-full rounded-full transition-all', c)} style={{ width: `${Math.max(2, Math.min(100, value))}%` }} /></div>
}

export function Avatar({ name, className }: { name: string; className?: string }) {
  const initials = name.split(/\s+/).map((x) => x[0]).slice(0, 2).join('').toUpperCase()
  const hue = [...name].reduce((a, c) => a + c.charCodeAt(0), 0) % 360
  return <span className={cx('grid place-items-center rounded-full text-xs font-semibold text-white shrink-0', className ?? 'size-8')} style={{ background: `linear-gradient(135deg, hsl(${hue} 55% 45%), hsl(${(hue + 40) % 360} 55% 35%))` }}>{initials}</span>
}

export function Confirm({ open, onClose, onConfirm, title, text, confirmLabel = 'Confirmer', danger, children, disabled }:
  { open: boolean; onClose: () => void; onConfirm: () => void; title: string; text?: ReactNode; confirmLabel?: string; danger?: boolean; children?: ReactNode; disabled?: boolean }) {
  return (
    <Modal open={open} onClose={onClose} title={title} size="sm"
      footer={<><Button variant="secondary" onClick={onClose}>Annuler</Button><Button variant={danger ? 'danger' : 'primary'} disabled={disabled} onClick={onConfirm}>{confirmLabel}</Button></>}>
      {text && <p className="text-sm text-slate-600">{text}</p>}
      {children}
    </Modal>
  )
}

/** Pastille de couleur d'urgence (même code couleur partout). */
export function UrgencyBadge({ kind, children, className }: { kind: Urgency; children?: ReactNode; className?: string }) {
  const u = URGENCY[kind]
  return <span title={u.hint} className={cx('inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-xs font-medium ring-1 ring-inset whitespace-nowrap', u.badge, className)}>{children ?? u.label}</span>
}

/** Légende des couleurs d'urgence. */
export function UrgencyLegend({ kinds = LEGEND, className }: { kinds?: Urgency[]; className?: string }) {
  return <div className={cx('flex flex-wrap items-center gap-1.5 text-xs text-slate-500', className)}><span>Couleurs :</span>{kinds.map((k) => <UrgencyBadge key={k} kind={k} />)}</div>
}
