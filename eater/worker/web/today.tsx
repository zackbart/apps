import { useEffect, useRef, useState } from 'preact/hooks'
import { api, type DraftView, type MealRecord, type Settings } from './api'
import { DraftSheet, MealRow, MealSheet } from './meal-sheet'
import { ShareSheet } from './table'
import { dataChanged, Icon, Loading, loadImage, MACROS, Plate, toast, useLoad, useTask, whole } from './ui'

function greeting(hour = new Date().getHours()): string {
  if (hour >= 5 && hour < 12) return 'Good morning'
  if (hour >= 12 && hour < 17) return 'Good afternoon'
  if (hour >= 17 && hour < 22) return 'Good evening'
  return 'Late-night bite?'
}

export function Today({ hidden, settings, onWeight }: { hidden: boolean; settings: Settings | undefined; onWeight: () => void }) {
  const { data: day, ...status } = useLoad(api.day)
  const recent = useLoad(() => api.meals(40))
  const [open, setOpen] = useState<MealRecord | null>(null)
  const [sharing, setSharing] = useState(false)
  const [, run] = useTask()
  if (!day) return hidden ? null : <Loading {...status} />

  const names = new Set(day.meals.map((meal) => meal.name.toLowerCase()))
  const repeats = (recent.data ?? []).filter((meal) => {
    const name = meal.name.toLowerCase()
    return !names.has(name) && names.add(name)
  }).slice(0, 8)
  const unit = settings?.weightUnit ?? 'lb'
  return <>
    <div class="page today" hidden={hidden}>
      <header class="page-head"><h1>{greeting()}</h1>
        <button class="icon-button" aria-label="Share your day" onClick={() => setSharing(true)}><Icon name="share" /></button>
      </header>
      <div class="hero">
        <Plate of={day.totals}>
          <strong>{whole(day.totals.calories)}</strong>
          <span>kcal eaten</span>
        </Plate>
        <dl class="macros">
          {MACROS.map((macro) => {
            const goal = settings?.goals[macro.key]
            const value = day.totals[macro.key]
            return (
              <div key={macro.key}>
                <dt><i class={macro.key} />{macro.label}</dt>
                <dd>{whole(value)}<small>{goal ? ` / ${goal}g` : 'g'}</small></dd>
                {goal && <progress class={macro.key} max={goal} value={Math.min(value, goal)} aria-label={`${macro.label} goal`} />}
              </div>
            )
          })}
        </dl>
      </div>
      {day.meals.length > 0 && <section><h2>Eaten today</h2>
        <ul class="list">{day.meals.map((meal) => <MealRow key={meal.id} meal={meal} onOpen={setOpen} />)}</ul>
      </section>}
      {repeats.length > 0 && <section><h2>Log again</h2>
        <div class="repeats">{repeats.map((meal) => (
          <button key={meal.id} onClick={() => run(async () => { await api.copyMeal(meal.id); dataChanged(); toast(`${meal.name} logged`) })}>
            <strong>{meal.name}</strong><span>{whole(meal.calories)} kcal</span>
          </button>
        ))}</div>
      </section>}
      <button class="weight-link" onClick={onWeight}>
        <span>Weight</span><strong>{day.weight ? `${day.weight[unit]} ${unit}` : 'Add your weight'}</strong>
      </button>
    </div>
    <Composer hidden={hidden} />
    {open && <MealSheet initial={open} onClose={() => setOpen(null)} />}
    {sharing && <ShareSheet day={day.totals} onClose={() => setSharing(false)} />}
  </>
}

async function shrink(file: File): Promise<string> {
  const url = URL.createObjectURL(file)
  const image = await loadImage(url)
    .catch(() => { throw new Error('This photo can’t be read. Try a JPEG or PNG.') })
    .finally(() => URL.revokeObjectURL(url))
  const scale = Math.min(1, 1280 / Math.max(image.naturalWidth, image.naturalHeight))
  const canvas = document.createElement('canvas')
  canvas.width = Math.round(image.naturalWidth * scale)
  canvas.height = Math.round(image.naturalHeight * scale)
  canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height)
  return canvas.toDataURL('image/jpeg', 0.8)
}

function Composer({ hidden }: { hidden: boolean }) {
  const [text, setText] = useState('')
  const [photo, setPhoto] = useState('')
  const [draft, setDraft] = useState<DraftView | null>(null)
  const [busy, run] = useTask()
  const requestId = useRef('')
  const field = useRef<HTMLTextAreaElement>(null)
  const form = useRef<HTMLFormElement>(null)
  useEffect(() => {
    const node = form.current
    if (!node) return
    const observer = new ResizeObserver(() => {
      if (node.offsetHeight) document.documentElement.style.setProperty('--composer', `${node.offsetHeight}px`)
    })
    observer.observe(node)
    return () => observer.disconnect()
  }, [])
  useEffect(() => { requestId.current = crypto.randomUUID() }, [text, photo])
  useEffect(() => {
    const node = field.current
    if (!node) return
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight}px`
  }, [text, hidden])
  const clear = () => { setText(''); setPhoto(''); setDraft(null) }
  const ready = (text.trim() !== '' || photo !== '') && !busy

  return <>
    <form ref={form} class="composer" hidden={hidden} aria-busy={busy} onSubmit={(event) => {
      event.preventDefault()
      if (!ready) return
      field.current?.blur()
      void run(async () => {
        const result = await api.log({
          id: requestId.current,
          description: text.trim(),
          ...(photo ? { imageBase64: photo.slice(photo.indexOf(',') + 1), mimeType: 'image/jpeg' } : {}),
        })
        if (result.status === 'needs_clarification') return setDraft(result.draft)
        clear()
        dataChanged()
        toast(`${result.meal.name}: ${whole(result.meal.calories)} kcal, ${whole(result.meal.fiberG)}g fiber`)
      })
    }}>
      {photo && <div class="composer-photo"><img src={photo} alt="Meal to log" />
        <button type="button" class="icon-button" aria-label="Remove photo" disabled={busy} onClick={() => setPhoto('')}><Icon name="close" /></button></div>}
      <div class="composer-row">
        <label class="icon-button" aria-label="Add a photo"><Icon name="camera" />
          <input type="file" accept="image/*" disabled={busy} onChange={(event) => {
            const file = event.currentTarget.files?.[0]
            event.currentTarget.value = ''
            if (file) void run(async () => setPhoto(await shrink(file)))
          }} />
        </label>
        <textarea ref={field} rows={1} maxLength={2000} placeholder="What did you eat?" aria-label="What did you eat?" value={text} readOnly={busy}
          onInput={(event) => setText(event.currentTarget.value)} />
        <button class="send" aria-label="Log meal" disabled={!ready}>{busy ? <span class="spinner" /> : <Icon name="send" />}</button>
      </div>
    </form>
    {draft && <DraftSheet draft={draft} onClose={() => { requestId.current = crypto.randomUUID(); setDraft(null) }} onSaved={clear} />}
  </>
}
