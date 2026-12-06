import { useState } from 'preact/hooks'
import { api, type DraftView, type MealRecord } from './api'
import { ShareSheet } from './table'
import type { MealType } from './types'
import { dataChanged, Field, Icon, localDate, MacroLine, MACROS, Photo, Plate, Segments, Sheet, toast, useTask, whole } from './ui'

export function MealRow({ meal, onOpen }: { meal: MealRecord; onOpen: (meal: MealRecord) => void }) {
  return (
    <li><button class="meal-row" onClick={() => onOpen(meal)}>
      <Plate of={meal} small />
      <span class="meal-text"><strong>{meal.name}</strong><MacroLine of={meal} /></span>
      <span class="kcal">{whole(meal.calories)}</span>
    </button></li>
  )
}

function localInput(instant: string): string {
  const at = new Date(instant)
  return `${localDate(at)}T${String(at.getHours()).padStart(2, '0')}:${String(at.getMinutes()).padStart(2, '0')}`
}

export function MealSheet({ initial, onClose }: { initial: MealRecord; onClose: () => void }) {
  const [meal, setMeal] = useState(initial)
  const [mode, setMode] = useState<'view' | 'edit' | 'share'>('view')
  const [instruction, setInstruction] = useState('')
  const [busy, run] = useTask()
  const saved = (next: MealRecord) => { setMeal(next); dataChanged() }

  if (mode === 'share') return <ShareSheet meal={meal} onClose={() => setMode('view')} />
  if (mode === 'edit') return <EditMeal key="edit" meal={meal} onClose={() => setMode('view')} onSaved={(next) => { saved(next); setMode('view') }} />
  return (
    <Sheet key="view" title="Meal" onClose={onClose} action={<button class="icon-button" aria-label="Share meal" onClick={() => setMode('share')}><Icon name="share" /></button>}>
      {meal.photoPath && <Photo path={meal.photoPath} alt={meal.name} />}
      <h3 class="meal-title">{meal.name}</h3>
      <p class="quiet">{new Date(meal.consumedAt).toLocaleString(undefined, { weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</p>
      <p class="meal-total"><strong>{whole(meal.calories)}</strong> kcal</p>
      <MacroLine of={meal} />
      {meal.confidence === 'low' && <p class="notice">This is a rough estimate. Tell Eater what to correct, or edit the numbers.</p>}
      <ul class="items">
        {meal.items.map((item, index) => (
          <li key={index}>
            <span class="meal-text"><strong>{item.name}</strong><span class="quiet">{item.quantity}, fiber {item.fiberG}g</span></span>
            <span class="kcal">{whole(item.calories)}</span>
          </li>
        ))}
      </ul>
      <form class="refine" onSubmit={(event) => {
        event.preventDefault()
        void run(async () => { saved(await api.refineMeal(meal.id, instruction)); setInstruction(''); toast('Meal updated') })
      }}>
        <Field label="Correct this meal" placeholder="The rice was half a cup" value={instruction} maxLength={1000} onInput={(event) => setInstruction(event.currentTarget.value)} />
        <button class="secondary" disabled={busy || !instruction.trim()}>{busy ? 'Working…' : 'Update estimate'}</button>
      </form>
      <div class="actions">
        <button class="primary" disabled={busy} onClick={() => run(async () => { await api.copyMeal(meal.id); dataChanged(); toast('Logged again'); onClose() })}>Log again</button>
        <button class="secondary" disabled={busy} onClick={() => setMode('edit')}>Edit details</button>
        <button class="danger" disabled={busy} onClick={() => {
          if (confirm(`Delete ${meal.name}? This cannot be undone.`)) void run(async () => { await api.deleteMeal(meal.id); dataChanged(); toast('Meal deleted'); onClose() })
        }}>Delete meal</button>
      </div>
    </Sheet>
  )
}

const isMealType = (value: string | null): value is MealType => value === 'breakfast' || value === 'lunch' || value === 'dinner' || value === 'snack'

const MEAL_TYPES: [MealType, string][] = [['breakfast', 'Breakfast'], ['lunch', 'Lunch'], ['dinner', 'Dinner'], ['snack', 'Snack']]

function EditMeal({ meal, onClose, onSaved }: { meal: MealRecord; onClose: () => void; onSaved: (meal: MealRecord) => void }) {
  const [name, setName] = useState(meal.name)
  const [mealType, setMealType] = useState<MealType | ''>(isMealType(meal.mealType) ? meal.mealType : '')
  const [consumedAt, setConsumedAt] = useState(localInput(meal.consumedAt))
  const [items, setItems] = useState(meal.items)
  const [busy, run] = useTask()
  const set = (index: number, patch: object) => setItems(items.map((item, at) => at === index ? { ...item, ...patch } : item))
  return (
    <Sheet title="Edit meal" onClose={onClose}>
      <form onSubmit={(event) => {
        event.preventDefault()
        void run(async () => onSaved(await api.patchMeal(meal.id, {
          name,
          ...(mealType ? { mealType } : {}),
          ...(consumedAt === localInput(meal.consumedAt) ? {} : { consumedAt: new Date(consumedAt).toISOString() }),
          ...(items === meal.items ? {} : { items }),
        })))
      }}>
        <Field label="Name" required maxLength={200} value={name} onInput={(event) => setName(event.currentTarget.value)} />
        <Field label="Eaten at" type="datetime-local" required value={consumedAt} onInput={(event) => setConsumedAt(event.currentTarget.value)} />
        <Segments label="Meal type" value={mealType} options={MEAL_TYPES} onChange={setMealType} />
        {items.map((item, index) => (
          <fieldset key={index}>
            <legend>{item.name}</legend>
            <Field label="Portion" required maxLength={200} value={item.quantity} onInput={(event) => set(index, { quantity: event.currentTarget.value })} />
            <div class="numbers">
              <Field label="kcal" type="number" inputMode="numeric" min={0} max={5000} step={1} required value={item.calories} onInput={(event) => set(index, { calories: event.currentTarget.valueAsNumber })} />
              {MACROS.map((macro) => (
                <Field key={macro.key} label={macro.label} type="number" inputMode="decimal" min={0} max={1000} step={0.1} required value={item[macro.key]}
                  onInput={(event) => set(index, { [macro.key]: event.currentTarget.valueAsNumber })} />
              ))}
            </div>
            {items.length > 1 && <button type="button" class="danger" onClick={() => setItems(items.filter((_, at) => at !== index))}>Remove {item.name}</button>}
          </fieldset>
        ))}
        <button class="primary" disabled={busy}>Save changes</button>
      </form>
    </Sheet>
  )
}

export function DraftSheet({ draft, onClose, onSaved }: { draft: DraftView; onClose: () => void; onSaved: () => void }) {
  const [answers, setAnswers] = useState<Record<string, string>>(() => Object.fromEntries(draft.questions.map((question) => [question.id, question.assumed])))
  const [busy, run] = useTask()
  const changed = draft.questions.some((question) => answers[question.id] !== question.assumed)
  const discard = () => {
    if (busy) return
    onClose()
    void api.discardDraft(draft.id).catch(() => {})
  }
  return (
    <Sheet title="A quick check" onClose={discard}>
      <h3 class="meal-title">{draft.name}</h3>
      <p class="quiet">About {whole(draft.calories)} kcal. Change anything that’s wrong.</p>
      {draft.questions.map((question) => (
        <fieldset key={question.id} class="question">
          <legend>{question.question}</legend>
          {question.options.map((option) => (
            <label key={option}><input type="radio" name={question.id} checked={answers[question.id] === option} disabled={busy}
              onChange={() => setAnswers({ ...answers, [question.id]: option })} /><span>{option}</span></label>
          ))}
        </fieldset>
      ))}
      <button class="primary" disabled={busy} onClick={() => run(async () => {
        await api.resolveDraft(draft.id, answers)
        onSaved()
        dataChanged()
        toast('Meal logged')
      })}>{busy ? 'Updating the estimate…' : changed ? 'Update and log meal' : 'Log meal'}</button>
    </Sheet>
  )
}
