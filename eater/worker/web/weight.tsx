import { useState } from 'preact/hooks'
import { api, type Settings, type Weight } from './api'
import { dataChanged, dayLabel, Field, Loading, localDate, Segments, toast, useLoad, useTask } from './ui'

type Range = '30' | '90' | '365' | '3650'

export function WeightPage({ settings }: { settings: Settings | undefined }) {
  const unit = settings?.weightUnit ?? 'lb'
  const [range, setRange] = useState<Range>('90')
  const { data, ...status } = useLoad(() => api.history(Number(range)), [range])
  const [value, setValue] = useState('')
  const [date, setDate] = useState(localDate())
  const [busy, run] = useTask()
  if (!data) return <Loading {...status} />

  const weights = data.weights
  const latest = weights[0]
  const first = weights.at(-1)
  const change = latest && first && latest !== first ? Math.round((latest[unit] - first[unit]) * 10) / 10 : null
  return (
    <div class="page">
      <header class="page-head"><h1>Weight</h1></header>
      {latest
        ? <p class="weight-now"><strong>{latest[unit]}</strong> {unit}<span class="quiet">{dayLabel(latest.date)}{change !== null && first && `, ${change > 0 ? 'up' : change < 0 ? 'down' : 'no change'}${change ? ` ${Math.abs(change)} ${unit}` : ''} since ${dayLabel(first.date)}`}</span></p>
        : <p class="quiet">No weight in this range. Add one below.</p>}
      <form class="weigh-in" onSubmit={(event) => {
        event.preventDefault()
        void run(async () => {
          await api.saveWeight(date, Number(value), unit)
          setValue('')
          dataChanged()
          toast('Weight saved')
        })
      }}>
        <Field label={`Weight (${unit})`} type="number" inputMode="decimal" step={0.1} min={unit === 'lb' ? 45 : 20} max={unit === 'lb' ? 1100 : 500} required
          value={value} placeholder={latest ? String(latest[unit]) : ''} onInput={(event) => setValue(event.currentTarget.value)} />
        <Field label="Day" type="date" required max={localDate()} value={date} onInput={(event) => setDate(event.currentTarget.value)} />
        <button class="primary" disabled={busy || !value}>Save weight</button>
      </form>
      {weights.length > 1 && <Chart weights={[...weights].reverse()} unit={unit} />}
      <Segments label="Range" value={range} onChange={setRange} options={[['30', '30 days'], ['90', '90 days'], ['365', 'Year'], ['3650', 'All']]} />
      {weights.length > 0 && <section><h2>Weigh-ins</h2>
        <ul class="list">{weights.map((weight) => (
          <li key={weight.date} class="weigh-row"><span>{dayLabel(weight.date)}</span><strong>{weight[unit]} {unit}</strong>
            <button class="danger" disabled={busy} aria-label={`Delete weight for ${dayLabel(weight.date)}`} onClick={() => {
              if (confirm(`Delete the weight for ${dayLabel(weight.date)}?`)) void run(async () => { await api.deleteWeight(weight.date); dataChanged() })
            }}>Delete</button></li>
        ))}</ul>
      </section>}
    </div>
  )
}

function Chart({ weights, unit }: { weights: Weight[]; unit: 'lb' | 'kg' }) {
  const [picked, setPicked] = useState<number | null>(null)
  const values = weights.map((weight) => weight[unit])
  const low = Math.floor(Math.min(...values) - 1)
  const high = Math.ceil(Math.max(...values) + 1)
  const start = Date.parse(weights[0]!.date)
  const span = Date.parse(weights.at(-1)!.date) - start
  const points = weights.map((weight) => ({
    x: 34 + (Date.parse(weight.date) - start) / span * 294,
    y: 12 + (high - weight[unit]) / (high - low) * 126,
  }))
  const shown = picked !== null && picked < weights.length ? picked : weights.length - 1
  const point = points[shown]!
  return (
    <figure class="chart">
      <figcaption>{dayLabel(weights[shown]!.date)}: <strong>{weights[shown]![unit]} {unit}</strong></figcaption>
      <svg viewBox="0 0 340 160" role="img" aria-label={`Weight from ${values[0]} to ${values.at(-1)} ${unit}`}
        onPointerLeave={() => setPicked(null)}
        onPointerMove={(event) => {
          const box = event.currentTarget.getBoundingClientRect()
          const x = (event.clientX - box.left) / box.width * 340
          setPicked(points.reduce((best, candidate, index) => Math.abs(candidate.x - x) < Math.abs(points[best]!.x - x) ? index : best, 0))
        }}>
        {[high, (high + low) / 2, low].map((line, index) => <g key={index}>
          <line x1="34" x2="328" y1={12 + index * 63} y2={12 + index * 63} /><text x="28" y={16 + index * 63} text-anchor="end">{line}</text>
        </g>)}
        <polyline points={points.map(({ x, y }) => `${x},${y}`).join(' ')} />
        {points.length <= 40 && points.map(({ x, y }, index) => <circle key={index} cx={x} cy={y} r="2.5" />)}
        <circle class="picked" cx={point.x} cy={point.y} r="5" />
        <text x="34" y="156">{dayLabel(weights[0]!.date)}</text><text x="328" y="156" text-anchor="end">{dayLabel(weights.at(-1)!.date)}</text>
      </svg>
    </figure>
  )
}
