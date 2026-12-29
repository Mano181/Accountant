'use client'

import {
  Area, AreaChart, Bar, BarChart, CartesianGrid, Legend, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts'
import { formatINR } from '@/lib/gst'

export interface ChartSeries {
  key: string
  name: string
  /** A CSS colour, normally a theme token such as var(--color-brand). */
  color: string
}

export interface ChartRow {
  label: string
  /** Longer name shown in the tooltip (e.g. "April 2026 · FY 2026–27"). */
  title?: string
  [series: string]: string | number | undefined
}

/** Compact axis tick (₹1.2L, ₹3.4Cr). The tooltip and tables use formatINR. */
function axisTick(n: number): string {
  const a = Math.abs(n), sign = n < 0 ? '-' : ''
  if (a >= 1e7) return `${sign}₹${(a / 1e7).toFixed(1)}Cr`
  if (a >= 1e5) return `${sign}₹${(a / 1e5).toFixed(1)}L`
  if (a >= 1e3) return `${sign}₹${(a / 1e3).toFixed(1)}K`
  return `${sign}₹${Math.round(a)}`
}

type TipPayload = { dataKey?: string | number; name?: string | number; value?: unknown; color?: string }

function ChartTooltip({ active, payload, label, rows }: { active?: boolean; payload?: readonly TipPayload[]; label?: string | number; rows: ChartRow[] }) {
  if (!active || !payload?.length) return null
  const row = rows.find((r) => r.label === label)
  return (
    <div className="rounded-md border border-line bg-surface px-3 py-2 text-xs shadow-md">
      <p className="mb-1 font-medium text-ink">{row?.title ?? label}</p>
      <table className="w-full">
        <tbody>
          {payload.map((p) => (
            <tr key={String(p.dataKey)}>
              <td className="pr-3 text-muted">
                <span className="mr-1.5 inline-block h-2 w-2 rounded-full align-middle" style={{ background: p.color }} />
                {p.name}
              </td>
              <td className="money text-right font-medium text-ink">₹{formatINR(Number(p.value ?? 0))}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** Visually hidden table of the plotted numbers, so the chart is readable without sight. */
function DataTable({ rows, series }: { rows: ChartRow[]; series: ChartSeries[] }) {
  return (
    // A table ignores the 1px width of sr-only, so the wrapper has to hide it
    <div className="sr-only">
      <table>
        <thead>
          <tr><th>Period</th>{series.map((s) => <th key={s.key}>{s.name}</th>)}</tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.label}>
              <td>{r.title ?? r.label}</td>
              {series.map((s) => <td key={s.key}>₹{formatINR(Number(r[s.key] ?? 0))}</td>)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

interface BarsChartProps {
  rows: ChartRow[]
  series: ChartSeries[]
  /** One sentence describing what the chart shows, for assistive tech. */
  summary: string
  height?: number
}

/** Grouped bars per period. Negative values hang below a zero line. */
export function BarsChart({ rows, series, summary, height = 240 }: BarsChartProps) {
  return (
    <figure role="group" aria-label={summary} className="m-0">
      <div aria-hidden="true" style={{ height }}>
        <ResponsiveContainer width="100%" height="100%" minWidth={0}>
          <BarChart data={rows} margin={{ top: 8, right: 8, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--color-line)" />
            <XAxis dataKey="label" tickLine={false} axisLine={false} tick={{ fill: 'var(--color-muted)', fontSize: 12 }} />
            <YAxis tickLine={false} axisLine={false} width={56} tickFormatter={axisTick} tick={{ fill: 'var(--color-muted)', fontSize: 12 }} />
            <ReferenceLine y={0} stroke="var(--color-line)" />
            <Tooltip
              cursor={{ fill: 'var(--color-canvas)' }}
              content={(p) => <ChartTooltip active={p.active} payload={p.payload as readonly TipPayload[]} label={p.label} rows={rows} />}
            />
            {series.length > 1 && <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12, color: 'var(--color-muted)' }} />}
            {series.map((s) => (
              <Bar key={s.key} dataKey={s.key} name={s.name} fill={s.color} radius={[3, 3, 0, 0]} maxBarSize={28} isAnimationActive={false} />
            ))}
          </BarChart>
        </ResponsiveContainer>
      </div>
      <DataTable rows={rows} series={series} />
    </figure>
  )
}

/** A tiny trend line for a stat card. Decorative: the card's own text carries the value. */
export function Sparkline({ values, color = 'var(--color-brand)' }: { values: number[]; color?: string }) {
  if (values.length < 2) return null
  const data = values.map((v, i) => ({ i, v }))
  return (
    <div aria-hidden="true" className="h-8 w-14 shrink-0">
      <ResponsiveContainer width="100%" height="100%" minWidth={0}>
        <AreaChart data={data} margin={{ top: 2, right: 0, bottom: 2, left: 0 }}>
          <YAxis hide domain={['dataMin', 'dataMax']} />
          <Area type="monotone" dataKey="v" stroke={color} strokeWidth={1.5} fill={color} fillOpacity={0.12} dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  )
}
