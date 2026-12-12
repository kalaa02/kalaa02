import { useEffect, useRef, useState } from 'react'
import { compactMoney, money } from '../domain/format'

export function AreaChart({ data, height = 220, color = '#16697A', format = compactMoney }:
  { data: { label: string; value: number; sub?: string }[]; height?: number; color?: string; format?: (n: number) => string }) {
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(640)
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const H = height, P = { l: 8, r: 8, t: 16, b: 26 }
  const max = Math.max(1, ...data.map((d) => d.value)) * 1.12
  const x = (i: number) => P.l + (i * (W - P.l - P.r)) / Math.max(1, data.length - 1)
  const y = (v: number) => P.t + (1 - v / max) * (H - P.t - P.b)
  const pts = data.map((d, i) => [x(i), y(d.value)] as const)
  const line = pts.map(([a, b], i) => {
    if (i === 0) return `M${a},${b}`
    const [pa, pb] = pts[i - 1]
    const cx = (pa + a) / 2
    return `C${cx},${pb} ${cx},${b} ${a},${b}`
  }).join(' ')
  const area = `${line} L${x(data.length - 1)},${H - P.b} L${x(0)},${H - P.b} Z`
  const id = 'g' + color.replace('#', '')
 const step = Math.ceil(data.length / Math.max(2, Math.floor(W / 80)))
  return (
    <div className="relative" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block w-full" onMouseLeave={() => setHover(null)}>
        <defs>
          <linearGradient id={id} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0" stopColor={color} stopOpacity=".28" />
            <stop offset="1" stopColor={color} stopOpacity="0" />
          </linearGradient>
        </defs>
        {[0.25, 0.5, 0.75, 1].map((g) => (
          <line key={g} x1={P.l} x2={W - P.r} y1={y(max * g / 1.12)} y2={y(max * g / 1.12)} stroke="#E2E8F0" strokeDasharray="3 4" />
        ))}
        <path d={area} fill={`url(#${id})`} />
        <path d={line} fill="none" stroke={color} strokeWidth="2.5" strokeLinecap="round" />
        {data.map((d, i) => (
          <g key={i}>
            <rect x={x(i) - (W / data.length) / 2} y={0} width={W / data.length} height={H} fill="transparent" onMouseEnter={() => setHover(i)} />
            {i % step === 0 && <text x={x(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#94A3B8">{d.label}</text>}
          </g>
        ))}
        {hover !== null && (
          <g>
            <line x1={x(hover)} x2={x(hover)} y1={P.t} y2={H - P.b} stroke={color} strokeOpacity=".3" />
            <circle cx={x(hover)} cy={y(data[hover].value)} r="5" fill="white" stroke={color} strokeWidth="2.5" />
          </g>
        )}
      </svg>
      {hover !== null && (
        <div className="pointer-events-none absolute -top-2 rounded-lg bg-navy px-2.5 py-1.5 text-xs text-white shadow-lg"
          style={{ left: `${(x(hover) / W) * 100}%`, transform: `translateX(${hover > data.length / 2 ? '-105%' : '5%'})` }}>
          <div className="font-semibold tabular">{format(data[hover].value)}</div>
          <div className="opacity-70">{data[hover].sub ?? data[hover].label}</div>
        </div>
      )}
    </div>
  )
}

export function BarList({ items, format = money }: { items: { label: string; value: number; color?: string; sub?: string }[]; format?: (n: number) => string }) {
  const max = Math.max(1, ...items.map((i) => i.value))
  return (
    <ul className="space-y-3">
      {items.map((it) => (
        <li key={it.label}>
          <div className="flex justify-between gap-3 text-sm mb-1">
            <span className="text-slate-700 truncate">{it.label}{it.sub && <span className="text-slate-400"> · {it.sub}</span>}</span>
            <span className="font-semibold text-navy tabular shrink-0">{format(it.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-slate-100 overflow-hidden">
            <div className="h-full rounded-full transition-all" style={{ width: `${(it.value / max) * 100}%`, background: it.color ?? 'linear-gradient(90deg,#16697A,#1B8A9E)' }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

export function Donut({ items, size = 160, center }: { items: { label: string; value: number; color: string }[]; size?: number; center?: React.ReactNode }) {
  const total = items.reduce((a, i) => a + i.value, 0) || 1
  const r = 60, c = 2 * Math.PI * r
  let off = 0
  return (
    <div className="flex items-center gap-5 flex-wrap">
      <div className="relative shrink-0" style={{ width: size, height: size }}>
        <svg viewBox="0 0 160 160" className="-rotate-90">
          <circle cx="80" cy="80" r={r} fill="none" stroke="#F1F5F9" strokeWidth="20" />
          {items.map((it) => {
            const len = (it.value / total) * c
            const el = <circle key={it.label} cx="80" cy="80" r={r} fill="none" stroke={it.color} strokeWidth="20" strokeDasharray={`${Math.max(0, len - 2)} ${c}`} strokeDashoffset={-off} />
            off += len
            return el
          })}
        </svg>
        <div className="absolute inset-0 grid place-items-center text-center">{center}</div>
      </div>
      <ul className="space-y-1.5 text-sm min-w-0 flex-1">
        {items.map((it) => (
          <li key={it.label} className="flex items-center gap-2">
            <span className="size-2.5 rounded-full shrink-0" style={{ background: it.color }} />
            <span className="text-slate-600 truncate flex-1">{it.label}</span>
            <span className="font-medium text-navy tabular">{Math.round((it.value / total) * 100)} %</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

export function Sparkline({ values, color = '#16697A' }: { values: number[]; color?: string }) {
  const max = Math.max(1, ...values)
  const pts = values.map((v, i) => `${(i / Math.max(1, values.length - 1)) * 100},${30 - (v / max) * 28}`).join(' ')
  return <svg viewBox="0 0 100 32" className="w-24 h-8" preserveAspectRatio="none"><polyline points={pts} fill="none" stroke={color} strokeWidth="2" vectorEffect="non-scaling-stroke" /></svg>
}

/** Barres (chiffre d'affaires) + courbe (bénéfice), avec infobulle. */
export function ComboChart({ data, height = 260, format = compactMoney }:
  { data: { label: string; bar: number; line: number; sub?: string }[]; height?: number; format?: (n: number) => string }) {
  const [hover, setHover] = useState<number | null>(null)
  const box = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(640)
  useEffect(() => {
    if (!box.current) return
    const ro = new ResizeObserver(([e]) => setW(Math.max(200, Math.round(e.contentRect.width))))
    ro.observe(box.current)
    return () => ro.disconnect()
  }, [])
  const H = height, P = { l: 44, r: 8, t: 14, b: 26 }
  const hi = Math.max(1, ...data.map((d) => Math.max(d.bar, d.line))) * 1.1
  const lo = Math.min(0, ...data.map((d) => d.line)) * 1.1
  const n = Math.max(1, data.length)
  const slot = (W - P.l - P.r) / n
  const cx = (i: number) => P.l + slot * (i + 0.5)
  const y = (v: number) => P.t + ((hi - v) / (hi - lo)) * (H - P.t - P.b)
  const bw = Math.max(2, Math.min(36, slot * 0.62))
  const line = data.map((d, i) => `${i ? 'L' : 'M'}${cx(i)},${y(d.line)}`).join(' ')
  const step = Math.ceil(n / Math.max(2, Math.floor(W / 70)))
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((g) => lo + (hi - lo) * g)
  return (
    <div className="relative" ref={box}>
      <svg viewBox={`0 0 ${W} ${H}`} width={W} height={H} className="block w-full" onMouseLeave={() => setHover(null)} role="img" aria-label="Chiffre d'affaires et bénéfice">
        {ticks.map((v) => (
          <g key={v}>
            <line x1={P.l} x2={W - P.r} y1={y(v)} y2={y(v)} stroke={Math.abs(v) < 1e-9 ? '#CBD5E1' : '#E2E8F0'} strokeDasharray={Math.abs(v) < 1e-9 ? '' : '3 4'} />
            <text x={P.l - 6} y={y(v) + 4} textAnchor="end" fontSize="10" fill="#94A3B8">{compactMoney(v).replace(' FC', '')}</text>
          </g>
        ))}
        {data.map((d, i) => (
          <g key={i}>
            <rect x={cx(i) - bw / 2} y={y(Math.max(0, d.bar))} width={bw} height={Math.abs(y(0) - y(d.bar))} rx={Math.min(4, bw / 3)} fill="#16697A" fillOpacity={hover === i ? 0.95 : 0.7} />
            <rect x={P.l + slot * i} y={0} width={slot} height={H} fill="transparent" onMouseEnter={() => setHover(i)} onTouchStart={() => setHover(i)} />
            {i % step === 0 && <text x={cx(i)} y={H - 6} textAnchor="middle" fontSize="11" fill="#94A3B8">{d.label}</text>}
          </g>
        ))}
        <path d={line} fill="none" stroke="#D97706" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" pointerEvents="none" />
        {data.map((d, i) => <circle key={i} cx={cx(i)} cy={y(d.line)} r={hover === i ? 5 : n > 40 ? 0 : 3} fill="white" stroke="#D97706" strokeWidth="2" pointerEvents="none" />)}
      </svg>
      <div className="flex gap-4 px-2 text-xs text-slate-500">
        <span className="flex items-center gap-1.5"><span className="size-2.5 rounded-sm bg-[#16697A]/70" /> Chiffre d'affaires</span>
        <span className="flex items-center gap-1.5"><span className="h-0.5 w-4 bg-[#D97706]" /> Bénéfice</span>
      </div>
      {hover !== null && data[hover] && (
        <div className="pointer-events-none absolute top-0 rounded-lg bg-navy px-2.5 py-1.5 text-xs text-white shadow-lg"
          style={{ left: `${(cx(hover) / W) * 100}%`, transform: `translateX(${hover > n / 2 ? '-105%' : '5%'})` }}>
          <div className="font-semibold">{data[hover].label}</div>
          <div className="tabular">CA : {format(data[hover].bar)}</div>
          <div className="tabular text-amber-300">Bénéfice : {format(data[hover].line)}</div>
          {data[hover].sub && <div className="opacity-70">{data[hover].sub}</div>}
        </div>
      )}
    </div>
  )
}
