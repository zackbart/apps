import { createFileRoute, Link } from '@tanstack/react-router'
import { getMeals } from '../server-functions/get-meals'
import type { Meal } from '../db/schema'

export const Route = createFileRoute('/history')({
  loader: () => getMeals(),
  component: HistoryPage,
})

type DayGroup = {
  date: string
  meals: Meal[]
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number }
}

function groupByDay(meals: Meal[]): DayGroup[] {
  const map = new Map<string, Meal[]>()
  for (const meal of meals) {
    const date = meal.createdAt.slice(0, 10)
    if (!map.has(date)) map.set(date, [])
    map.get(date)!.push(meal)
  }
  return Array.from(map.entries())
    .sort(([a], [b]) => b.localeCompare(a))
    .map(([date, dayMeals]) => ({
      date,
      meals: dayMeals,
      totals: dayMeals.reduce(
        (acc, m) => ({
          calories: acc.calories + m.calories,
          proteinG: acc.proteinG + m.proteinG,
          carbsG: acc.carbsG + m.carbsG,
          fatG: acc.fatG + m.fatG,
        }),
        { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
      ),
    }))
}

function HistoryPage() {
  const meals = Route.useLoaderData()
  const days = groupByDay(meals)

  return (
    <div className="min-h-full">
      <nav className="border-b border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <Link
            to="/"
            className="text-xl font-bold tracking-tight text-emerald-700"
          >
            🥗 Eater
          </Link>
          <Link
            to="/"
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-gray-100 hover:text-gray-900"
          >
            ← Log Meal
          </Link>
        </div>
      </nav>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-6">
          <h2 className="text-2xl font-bold text-gray-900">Meal History</h2>
          <p className="mt-1 text-sm text-gray-500">
            {meals.length} meal{meals.length !== 1 ? 's' : ''} logged in total
          </p>
        </div>

        {days.length === 0 ? (
          <div className="rounded-2xl border-2 border-dashed border-gray-200 py-16 text-center">
            <p className="text-gray-400">No meals logged yet.</p>
            <Link
              to="/"
              className="mt-3 inline-block text-sm font-medium text-emerald-600 hover:underline"
            >
              Log your first meal →
            </Link>
          </div>
        ) : (
          <div className="space-y-8">
            {days.map((day) => (
              <DaySection key={day.date} day={day} />
            ))}
          </div>
        )}
      </main>
    </div>
  )
}

function DaySection({ day }: { day: DayGroup }) {
  const label = formatDate(day.date)
  return (
    <section>
      {/* Day header with totals */}
      <div className="mb-3 flex items-center justify-between">
        <h3 className="font-semibold text-gray-700">{label}</h3>
        <div className="flex gap-4 text-sm text-gray-500">
          <span>
            <span className="font-semibold text-emerald-600">
              {Math.round(day.totals.calories)}
            </span>{' '}
            kcal
          </span>
          <span>
            <span className="font-semibold text-gray-700">
              {Math.round(day.totals.proteinG)}g
            </span>{' '}
            protein
          </span>
          <span className="hidden sm:inline">
            <span className="font-semibold text-gray-700">
              {Math.round(day.totals.carbsG)}g
            </span>{' '}
            carbs
          </span>
          <span className="hidden sm:inline">
            <span className="font-semibold text-gray-700">
              {Math.round(day.totals.fatG)}g
            </span>{' '}
            fat
          </span>
        </div>
      </div>

      <div className="overflow-hidden rounded-xl border border-gray-200 bg-white shadow-sm">
        {day.meals.map((meal, idx) => (
          <MealRow
            key={meal.id}
            meal={meal}
            last={idx === day.meals.length - 1}
          />
        ))}
      </div>
    </section>
  )
}

function MealRow({ meal, last }: { meal: Meal; last: boolean }) {
  const confidenceColors = {
    low: 'text-red-500',
    medium: 'text-yellow-500',
    high: 'text-green-500',
  }
  return (
    <div
      className={`flex items-start gap-4 px-4 py-3 ${!last ? 'border-b border-gray-100' : ''}`}
    >
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <p className="truncate font-medium text-gray-900">{meal.name}</p>
          <span
            className={`shrink-0 text-xs ${confidenceColors[meal.confidence]}`}
          >
            ●
          </span>
        </div>
        {meal.description && (
          <p className="mt-0.5 truncate text-xs text-gray-400">
            {meal.description}
          </p>
        )}
        {meal.portionNotes && (
          <p className="mt-1 text-xs text-gray-400 line-clamp-2">
            {meal.portionNotes}
          </p>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p className="font-semibold text-emerald-600">
          {Math.round(meal.calories)} kcal
        </p>
        <p className="text-xs text-gray-400">
          P {Math.round(meal.proteinG)}g · C {Math.round(meal.carbsG)}g · F{' '}
          {Math.round(meal.fatG)}g
        </p>
        <p className="mt-0.5 text-xs text-gray-300">
          {formatTime(meal.createdAt)}
        </p>
      </div>
    </div>
  )
}

function formatDate(isoDate: string): string {
  const [year, month, day] = isoDate.split('-').map(Number)
  const date = new Date(year!, month! - 1, day!)
  const today = new Date()
  const yesterday = new Date(today)
  yesterday.setDate(today.getDate() - 1)

  if (isoDate === today.toISOString().slice(0, 10)) return 'Today'
  if (isoDate === yesterday.toISOString().slice(0, 10)) return 'Yesterday'
  return date.toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
}

function formatTime(datetime: string): string {
  return new Date(datetime).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}
