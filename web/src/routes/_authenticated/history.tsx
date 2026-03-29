import { createFileRoute, Link } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { api } from '#/lib/api'
import type { Meal, Burn } from '#/db/schema'
import { Card, CardContent } from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'
import { ChevronDown, Flame } from 'lucide-react'

export const Route = createFileRoute('/_authenticated/history')({
  component: HistoryPage,
})

type DayGroup = {
  date: string
  meals: Meal[]
  burns: Burn[]
  consumed: number
  burned: number
  net: number
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number }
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

function groupByDay(meals: Meal[], burns: Burn[]): DayGroup[] {
  const mealMap = new Map<string, Meal[]>()
  for (const meal of meals) {
    const date = logicalDay(meal.createdAt)
    if (!mealMap.has(date)) mealMap.set(date, [])
    mealMap.get(date)!.push(meal)
  }

  const burnMap = new Map<string, Burn[]>()
  for (const burn of burns) {
    const date = logicalDay(burn.createdAt)
    if (!burnMap.has(date)) burnMap.set(date, [])
    burnMap.get(date)!.push(burn)
  }

  const allDates = new Set([...mealMap.keys(), ...burnMap.keys()])
  return Array.from(allDates)
    .sort((a, b) => b.localeCompare(a))
    .map((date) => {
      const dayMeals = mealMap.get(date) ?? []
      const dayBurns = burnMap.get(date) ?? []
      const totals = dayMeals.reduce(
        (acc, m) => ({
          calories: acc.calories + m.calories,
          proteinG: acc.proteinG + m.proteinG,
          carbsG: acc.carbsG + m.carbsG,
          fatG: acc.fatG + m.fatG,
        }),
        { calories: 0, proteinG: 0, carbsG: 0, fatG: 0 },
      )
      const burned = dayBurns.reduce((acc, b) => acc + b.calories, 0)
      return {
        date,
        meals: dayMeals,
        burns: dayBurns,
        consumed: totals.calories,
        burned,
        net: totals.calories - burned,
        totals,
      }
    })
}

function HistoryPage() {
  const [meals, setMeals] = useState<Meal[]>([])
  const [burns, setBurns] = useState<Burn[]>([])
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    async function load() {
      try {
        const [m, b] = await Promise.all([
          api.get<Meal[]>('/meals'),
          api.get<Burn[]>('/burns'),
        ])
        setMeals(m)
        setBurns(b)
      } catch {
        // Show empty state
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  const days = groupByDay(meals, burns)
  const totalEntries = meals.length + burns.length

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

      {totalEntries === 0 ? (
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
        <div className="space-y-5">
          {days.map((day) => (
            <DaySection key={day.date} day={day} />
          ))}
        </div>
      )}
    </div>
  )
}

function DaySection({ day }: { day: DayGroup }) {
  const label = formatDate(day.date)
  const hasBurns = day.burns.length > 0

  return (
    <section>
      {/* Day header */}
      <div className="mb-2">
        <h2 className="text-sm font-bold">{label}</h2>
        <div className="mt-1 flex items-center gap-3 text-xs text-muted-foreground">
          <span className="font-semibold text-primary">
            {Math.round(day.consumed)} kcal
          </span>
          {hasBurns && (
            <>
              <span className="font-semibold text-warning">
                -{Math.round(day.burned)} burned
              </span>
              <span className={`font-semibold ${day.net < 0 ? 'text-success' : day.net > 0 ? 'text-destructive' : 'text-muted-foreground'}`}>
                {day.net > 0 ? '+' : ''}{Math.round(day.net)} net
              </span>
            </>
          )}
        </div>
        {/* Macro summary row */}
        <div className="mt-1.5 flex gap-2">
          <Badge variant="protein" className="text-[10px]">
            P {Math.round(day.totals.proteinG)}g
          </Badge>
          <Badge variant="carbs" className="text-[10px]">
            C {Math.round(day.totals.carbsG)}g
          </Badge>
          <Badge variant="fat" className="text-[10px]">
            F {Math.round(day.totals.fatG)}g
          </Badge>
        </div>
      </div>

      {/* Entries */}
      <Card>
        <CardContent className="divide-y divide-border p-0">
          {day.meals.map((meal) => (
            <MealRow key={meal.id} meal={meal} />
          ))}
          {day.burns.map((burn) => (
            <BurnRow key={burn.id} burn={burn} />
          ))}
        </CardContent>
      </Card>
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
            <MacroCell label="Cal" value={meal.calories} unit="kcal" macro="calories" />
            <MacroCell label="Protein" value={meal.proteinG} unit="g" macro="protein" />
            <MacroCell label="Carbs" value={meal.carbsG} unit="g" macro="carbs" />
            <MacroCell label="Fat" value={meal.fatG} unit="g" macro="fat" />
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

function formatDate(isoDate: string): string {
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
  return new Date(datetime).toLocaleTimeString([], {
    hour: '2-digit',
    minute: '2-digit',
  })
}
