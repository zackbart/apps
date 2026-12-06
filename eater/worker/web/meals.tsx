import { useState } from 'preact/hooks'
import { api, type MealRecord } from './api'
import { MealRow, MealSheet } from './meal-sheet'
import { dayLabel, Loading, MacroLine, MACROS, useLoad, whole } from './ui'

const PAGE = 60

export function Meals() {
  const [limit, setLimit] = useState(PAGE)
  const { data: meals, ...status } = useLoad(() => api.meals(limit), [limit])
  const [open, setOpen] = useState<MealRecord | null>(null)
  if (!meals) return <Loading {...status} />

  const more = meals.length === limit
  const days = new Map<string, MealRecord[]>()
  for (const meal of meals) days.set(meal.consumedDate, [...(days.get(meal.consumedDate) ?? []), meal])
  const oldestDayMayBePartial = more && days.size > 1
  const shown = oldestDayMayBePartial ? [...days].slice(0, -1) : [...days]
  return (
    <div class="page">
      <header class="page-head"><h1>Meals</h1></header>
      {meals.length === 0 && <div class="empty"><p>No meals yet. Log your first one from Today.</p></div>}
      {shown.map(([date, eaten]) => {
        const sum = (key: 'calories' | typeof MACROS[number]['key']) => eaten.reduce((total, meal) => total + meal[key], 0)
        return (
          <section key={date}>
            <div class="day-head"><h2>{dayLabel(date)}</h2><span class="kcal">{whole(sum('calories'))} kcal</span>
              <MacroLine of={{ calories: 0, proteinG: sum('proteinG'), carbsG: sum('carbsG'), fatG: sum('fatG'), fiberG: sum('fiberG') }} /></div>
            <ul class="list">{eaten.map((meal) => <MealRow key={meal.id} meal={meal} onOpen={setOpen} />)}</ul>
          </section>
        )
      })}
      {more && <button class="secondary" onClick={() => setLimit(limit + PAGE)}>Show older meals</button>}
      {open && <MealSheet initial={open} onClose={() => setOpen(null)} />}
    </div>
  )
}
