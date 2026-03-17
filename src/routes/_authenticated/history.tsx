import { createFileRoute, Link } from '@tanstack/react-router'
import { getMeals } from '#/server-functions/get-meals'
import type { Meal } from '#/db/schema'
import { Nav } from '#/components/Nav'
import { Card, CardContent } from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'

export const Route = createFileRoute('/_authenticated/history')({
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
  const { user } = Route.useRouteContext()
  const days = groupByDay(meals)

  return (
    <div className="min-h-full">
      <Nav user={user} currentPage="history" />

      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-xl font-semibold">History</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            {meals.length} meal{meals.length !== 1 ? 's' : ''} logged
          </p>
        </div>

        {days.length === 0 ? (
          <Card className="py-12 text-center">
            <CardContent>
              <p className="text-muted-foreground">No meals logged yet.</p>
              <Link
                to="/"
                className="mt-3 inline-block text-sm font-medium text-primary hover:underline"
              >
                Log your first meal
              </Link>
            </CardContent>
          </Card>
        ) : (
          <div className="space-y-6">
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
      <div className="mb-2 flex items-center justify-between">
        <h2 className="text-sm font-medium">{label}</h2>
        <div className="flex gap-3 text-xs text-muted-foreground">
          <span>
            <span className="font-semibold text-primary tabular-nums">
              {Math.round(day.totals.calories)}
            </span>{' '}
            kcal
          </span>
          <span className="tabular-nums">
            <span className="font-medium text-foreground">
              {Math.round(day.totals.proteinG)}g
            </span>{' '}
            P
          </span>
          <span className="hidden tabular-nums sm:inline">
            <span className="font-medium text-foreground">
              {Math.round(day.totals.carbsG)}g
            </span>{' '}
            C
          </span>
          <span className="hidden tabular-nums sm:inline">
            <span className="font-medium text-foreground">
              {Math.round(day.totals.fatG)}g
            </span>{' '}
            F
          </span>
        </div>
      </div>

      <Card>
        <CardContent className="divide-y divide-border p-0">
          {day.meals.map((meal) => (
            <MealRow key={meal.id} meal={meal} />
          ))}
        </CardContent>
      </Card>
    </section>
  )
}

function MealRow({ meal }: { meal: Meal }) {
  const confidenceVariant = {
    low: 'destructive' as const,
    medium: 'warning' as const,
    high: 'success' as const,
  }

  return (
    <div className="flex items-start gap-4 px-4 py-3">
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium">{meal.name}</p>
          <Badge
            variant={confidenceVariant[meal.confidence]}
            className="shrink-0 text-[10px]"
          >
            {meal.confidence}
          </Badge>
        </div>
        {meal.description && (
          <p className="mt-0.5 truncate text-xs text-muted-foreground">
            {meal.description}
          </p>
        )}
      </div>
      <div className="shrink-0 text-right">
        <p className="text-sm font-semibold tabular-nums text-primary">
          {Math.round(meal.calories)} kcal
        </p>
        <p className="text-[11px] tabular-nums text-muted-foreground">
          P {Math.round(meal.proteinG)}g · C {Math.round(meal.carbsG)}g · F{' '}
          {Math.round(meal.fatG)}g
        </p>
        <p className="mt-0.5 text-[11px] text-muted-foreground/60">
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
