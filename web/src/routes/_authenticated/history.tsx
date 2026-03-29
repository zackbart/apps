import { createFileRoute, Link } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { api } from '#/lib/api'
import type { Meal, Burn, DailySummary } from '#/db/schema'
import { Card, CardContent } from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'
import { CalorieBar } from '#/components/CalorieBar'
import { ChevronDown, Flame } from 'lucide-react'

export const Route = createFileRoute('/_authenticated/history')({
  component: HistoryPage,
})

type DayData = {
  summary: DailySummary
  meals: Meal[]
  burns: Burn[]
}

// Days start at 4 AM. Meals before 4 AM belong to the previous calendar day.
function logicalDay(createdAt: string): string {
  const hour = parseInt(createdAt.slice(11, 13))
  if (hour < 4) {
    const [y, m, d] = createdAt.slice(0, 10).split('-').map(Number)
    return new Date(y!, m! - 1, d! - 1).toLocaleDateString('en-CA')
  }
  return createdAt.slice(0, 10)
}

function buildDayData(
  summaries: DailySummary[],
  meals: Meal[],
  burns: Burn[],
): DayData[] {
  // Build a map of all dates from meals and burns
  const dayMap = new Map<string, { meals: Meal[]; burns: Burn[] }>()

  for (const meal of meals) {
    const date = logicalDay(meal.createdAt)
    if (!dayMap.has(date)) dayMap.set(date, { meals: [], burns: [] })
    dayMap.get(date)!.meals.push(meal)
  }

  for (const burn of burns) {
    const date = logicalDay(burn.createdAt)
    if (!dayMap.has(date)) dayMap.set(date, { meals: [], burns: [] })
    dayMap.get(date)!.burns.push(burn)
  }

  // Also seed days from summaries (e.g. budget-only days with no individual records)
  for (const s of summaries) {
    if (!dayMap.has(s.date)) dayMap.set(s.date, { meals: [], burns: [] })
  }

  // Index summaries by date for quick lookup
  const summaryMap = new Map<string, DailySummary>()
  for (const s of summaries) {
    summaryMap.set(s.date, s)
  }

  // Build day data sorted newest first
  const dates = [...dayMap.keys()].sort((a, b) => b.localeCompare(a))

  return dates.map((date) => {
    const { meals: dayMeals, burns: dayBurns } = dayMap.get(date)!
    // Use stored summary if available, otherwise compute from meals/burns
    const summary = summaryMap.get(date) ?? {
      id: date,
      userId: '',
      date,
      calories: dayMeals.reduce((sum, m) => sum + m.calories, 0),
      proteinG: dayMeals.reduce((sum, m) => sum + m.proteinG, 0),
      carbsG: dayMeals.reduce((sum, m) => sum + m.carbsG, 0),
      fatG: dayMeals.reduce((sum, m) => sum + m.fatG, 0),
      mealCount: dayMeals.length,
      budget: 0,
      budgetSource: 'none' as const,
      updatedAt: '',
    }
    return { summary, meals: dayMeals, burns: dayBurns }
  })
}

function HistoryPage() {
  const [days, setDays] = useState<DayData[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      try {
        const [summaries, meals, burns] = await Promise.all([
          api.get<DailySummary[]>('/daily-summaries'),
          api.get<Meal[]>('/meals'),
          api.get<Burn[]>('/burns'),
        ])
        setDays(buildDayData(summaries, meals, burns))
      } catch (err) {
        console.error('History load failed:', err)
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    )
  }

  return (
    <div className="px-4 py-6">
      <div className="mb-6">
        <h1 className="text-xl font-semibold">History</h1>
      </div>

      {days.length === 0 ? (
        <Card className="py-12 text-center">
          <CardContent>
            <p className="text-muted-foreground">No activity yet.</p>
            <Link
              to="/"
              className="mt-3 inline-block text-sm font-medium text-primary hover:underline"
            >
              Log your first meal to get started
            </Link>
          </CardContent>
        </Card>
      ) : (
        <div className="space-y-5">
          {days.map((day) => (
            <DaySection key={day.summary.date} day={day} />
          ))}
        </div>
      )}
    </div>
  )
}

function DaySection({ day }: { day: DayData }) {
  const { summary, meals, burns } = day
  const label = formatDate(summary.date)
  const hasBudget = summary.budget > 0

  return (
    <section>
      {/* Day header */}
      <div className="mb-2">
        <h2 className="text-sm font-bold">{label}</h2>

        {/* Budget bar or consumed-only */}
        {hasBudget ? (
          <div className="mt-2">
            <CalorieBar eaten={summary.calories} budget={summary.budget} />
          </div>
        ) : (
          <p className="mt-1 text-xs text-muted-foreground">
            <span className="font-semibold text-primary">
              {Math.round(summary.calories)} kcal
            </span>{' '}
            consumed
          </p>
        )}

        {/* Macro summary pills */}
        <div className="mt-2 flex gap-2">
          <Badge variant="protein" className="text-[10px]">
            P {Math.round(summary.proteinG)}g
          </Badge>
          <Badge variant="carbs" className="text-[10px]">
            C {Math.round(summary.carbsG)}g
          </Badge>
          <Badge variant="fat" className="text-[10px]">
            F {Math.round(summary.fatG)}g
          </Badge>
        </div>
      </div>

      {/* Entries (hidden for budget-only days with no meals or burns) */}
      {(meals.length > 0 || burns.length > 0) && (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {meals.map((meal) => (
              <MealRow key={meal.id} meal={meal} />
            ))}
            {burns.map((burn) => (
              <BurnRow key={burn.id} burn={burn} />
            ))}
          </CardContent>
        </Card>
      )}
    </section>
  )
}

function MealRow({ meal }: { meal: Meal }) {
  const [expanded, setExpanded] = useState(false)
  const confidenceVariant = {
    low: 'destructive' as const,
    medium: 'warning' as const,
    high: 'success' as const,
  }

  return (
    <div>
      <button
        type="button"
        onClick={() => setExpanded(!expanded)}
        className="flex w-full items-center gap-3 px-4 py-3 text-left transition-colors hover:bg-muted/50"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-sm font-semibold">{meal.name}</p>
          <div className="mt-0.5 flex items-center gap-1.5">
            <span className="text-xs font-semibold text-primary">
              {Math.round(meal.calories)} kcal
            </span>
            <span className="text-muted-foreground/30">·</span>
            <span className="text-[11px] text-muted-foreground">
              {formatTime(meal.createdAt)}
            </span>
            <Badge
              variant={confidenceVariant[meal.confidence]}
              className="ml-1 shrink-0 text-[9px] px-1.5 py-0"
            >
              {meal.confidence}
            </Badge>
          </div>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground/40 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div className="border-t border-border bg-muted/30 px-4 py-3 space-y-3">
          <div className="grid grid-cols-4 gap-2">
            <MacroCell label="Cal" value={meal.calories} macro="calories" />
            <MacroCell label="Protein" value={meal.proteinG} macro="protein" />
            <MacroCell label="Carbs" value={meal.carbsG} macro="carbs" />
            <MacroCell label="Fat" value={meal.fatG} macro="fat" />
          </div>

          {meal.portionNotes && (
            <div className="rounded-xl bg-card px-3 py-2.5 border border-border">
              <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-muted-foreground">
                Portion notes
              </p>
              <p className="text-sm leading-relaxed">{meal.portionNotes}</p>
            </div>
          )}
        </div>
      )}
    </div>
  )
}

function BurnRow({ burn }: { burn: Burn }) {
  return (
    <div className="flex w-full items-center gap-3 px-4 py-3">
      <div className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-warning/10">
        <Flame className="h-3.5 w-3.5 text-warning" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-semibold">{burn.activityName}</p>
        <div className="mt-0.5 flex items-center gap-1.5">
          <span className="text-xs font-semibold text-warning">
            -{Math.round(burn.calories)} kcal
          </span>
          <span className="text-muted-foreground/30">·</span>
          <span className="text-[11px] text-muted-foreground">
            {formatTime(burn.createdAt)}
          </span>
          {burn.durationMinutes && (
            <>
              <span className="text-muted-foreground/30">·</span>
              <span className="text-[11px] text-muted-foreground">
                {burn.durationMinutes} min
              </span>
            </>
          )}
          <Badge variant="secondary" className="ml-1 shrink-0 text-[9px] px-1.5 py-0">
            {burn.source}
          </Badge>
        </div>
      </div>
    </div>
  )
}

const macroColors = {
  calories: 'bg-primary/10 text-primary',
  protein: 'bg-[var(--color-protein)]/10 text-[var(--color-protein)]',
  carbs: 'bg-[var(--color-carbs)]/10 text-[var(--color-carbs)]',
  fat: 'bg-[var(--color-fat)]/10 text-[var(--color-fat)]',
} as const

function MacroCell({
  label,
  value,
  macro = 'calories',
}: {
  label: string
  value: number
  unit?: string
  macro?: keyof typeof macroColors
}) {
  return (
    <div className={`rounded-xl px-2 py-2 text-center ${macroColors[macro]}`}>
      <div className="text-sm font-bold">
        {Math.round(value)}
      </div>
      <div className="text-[10px] font-semibold opacity-70">
        {label}
      </div>
    </div>
  )
}

// Pure string-based formatting — no Date() constructors that diverge between SSR and client
function formatDate(isoDate: string): string {
  if (typeof window === 'undefined') return isoDate

  const now = new Date()
  const logicalToday =
    now.getHours() < 4
      ? new Date(now.getTime() - 86400000).toLocaleDateString('en-CA')
      : now.toLocaleDateString('en-CA')
  const logicalYesterday = new Date(
    new Date(logicalToday + 'T12:00:00').getTime() - 86400000,
  ).toLocaleDateString('en-CA')

  if (isoDate === logicalToday) return 'Today'
  if (isoDate === logicalYesterday) return 'Yesterday'

  const [year, month, day] = isoDate.split('-').map(Number)
  return new Date(year!, month! - 1, day!).toLocaleDateString(undefined, {
    weekday: 'long',
    month: 'long',
    day: 'numeric',
  })
}

function formatTime(datetime: string): string {
  if (typeof window === 'undefined') return ''
  return new Date(datetime).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}
