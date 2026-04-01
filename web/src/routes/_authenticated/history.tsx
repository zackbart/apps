import { createFileRoute, Link } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { api } from '#/lib/api'
import type { Meal, Burn, DailySummary } from '#/db/schema'
import { Card, CardContent } from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'
import { MacroCell } from '#/components/MacroCell'
import { ChevronDown, Flame, Loader2, Pencil, Trash2 } from 'lucide-react'

type MacroGoalMode = 'none' | 'ratios' | 'grams'
type MacroGoals = {
  mode: MacroGoalMode
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  proteinRatio: number | null
  carbsRatio: number | null
  fatRatio: number | null
}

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

  for (const s of summaries) {
    if (!dayMap.has(s.date)) dayMap.set(s.date, { meals: [], burns: [] })
  }

  const summaryMap = new Map<string, DailySummary>()
  for (const s of summaries) {
    summaryMap.set(s.date, s)
  }

  const dates = [...dayMap.keys()].sort((a, b) => b.localeCompare(a))

  return dates.map((date) => {
    const { meals: dayMeals, burns: dayBurns } = dayMap.get(date)!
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
  const [error, setError] = useState<string | null>(null)
  const [macroGoals, setMacroGoals] = useState<MacroGoals>({ mode: 'none', proteinG: null, carbsG: null, fatG: null, proteinRatio: null, carbsRatio: null, fatRatio: null })

  async function load() {
    try {
      setError(null)
      const [summaries, meals, burns, profile] = await Promise.all([
        api.get<DailySummary[]>('/daily-summaries'),
        api.get<Meal[]>('/meals'),
        api.get<Burn[]>('/burns'),
        api.get<{ macroGoals: MacroGoals }>('/profile').catch(() => null),
      ])
      setDays(buildDayData(summaries, meals, burns))
      if (profile?.macroGoals) setMacroGoals(profile.macroGoals)
    } catch (err) {
      console.error('History load failed:', err)
      setError(err instanceof Error ? err.message : 'Failed to load history')
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => { load() }, [])

  async function handleDeleteMeal(mealId: string) {
    try {
      await api.delete(`/meals/${mealId}`)
      await load()
    } catch (err) {
      console.error('Delete failed:', err)
    }
  }

  async function handleEditMeal(mealId: string, prompt: string) {
    await api.post(`/meals/${mealId}/edit`, { prompt })
    await load()
  }

  if (loading) {
    return (
      <div className="flex justify-center py-12">
        <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="px-4 py-12 text-center">
        <p className="text-sm text-destructive">{error}</p>
        <button
          type="button"
          onClick={() => { setLoading(true); load() }}
          className="mt-3 text-sm font-medium text-primary hover:underline"
        >
          Try again
        </button>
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
            <DaySection key={day.summary.date} day={day} macroGoals={macroGoals} onDeleteMeal={handleDeleteMeal} onEditMeal={handleEditMeal} />
          ))}
        </div>
      )}
    </div>
  )
}

function DaySection({ day, macroGoals, onDeleteMeal, onEditMeal }: { day: DayData; macroGoals: MacroGoals; onDeleteMeal: (id: string) => void; onEditMeal: (id: string, prompt: string) => Promise<void> }) {
  const { summary, meals, burns } = day
  const label = formatDate(summary.date)
  const hasBudget = summary.budget > 0
  const isOver = hasBudget && summary.calories > summary.budget
  const hasGoals = macroGoals.mode !== 'none'

  // Compute effective goals for this day
  const budget = summary.budget
  const effectiveGoals = macroGoals.mode === 'ratios' && budget > 0
    ? {
        proteinG: macroGoals.proteinRatio != null ? Math.round(budget * macroGoals.proteinRatio / 100 / 4) : null,
        carbsG: macroGoals.carbsRatio != null ? Math.round(budget * macroGoals.carbsRatio / 100 / 4) : null,
        fatG: macroGoals.fatRatio != null ? Math.round(budget * macroGoals.fatRatio / 100 / 9) : null,
      }
    : { proteinG: macroGoals.proteinG, carbsG: macroGoals.carbsG, fatG: macroGoals.fatG }

  return (
    <section>
      <div className="mb-2">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-bold">{label}</h2>
          {hasBudget ? (
            <span className="text-xs text-muted-foreground">
              <span className={`font-bold ${isOver ? 'text-destructive' : 'text-primary'}`}>
                {Math.round(summary.calories).toLocaleString()}
              </span>
              {' / '}
              <span className="font-bold text-foreground">
                {Math.round(summary.budget).toLocaleString()}
              </span>
              {' kcal'}
            </span>
          ) : (
            <span className="text-xs text-muted-foreground">
              <span className="font-bold text-primary">
                {Math.round(summary.calories).toLocaleString()}
              </span>
              {' kcal'}
            </span>
          )}
        </div>

        {hasGoals && summary.mealCount > 0 ? (
          <div className="mt-2 space-y-1.5">
            {macroGoals.mode === 'ratios' && budget > 0 ? (
              <>
                {macroGoals.proteinRatio != null && (
                  <MiniMacroBar label="P" value={summary.proteinG} color="protein" ratio={macroGoals.proteinRatio} totalCalories={summary.calories} kcalPerGram={4} />
                )}
                {macroGoals.carbsRatio != null && (
                  <MiniMacroBar label="C" value={summary.carbsG} color="carbs" ratio={macroGoals.carbsRatio} totalCalories={summary.calories} kcalPerGram={4} />
                )}
                {macroGoals.fatRatio != null && (
                  <MiniMacroBar label="F" value={summary.fatG} color="fat" ratio={macroGoals.fatRatio} totalCalories={summary.calories} kcalPerGram={9} />
                )}
              </>
            ) : macroGoals.mode === 'grams' ? (
              <>
                {effectiveGoals.proteinG != null && (
                  <MiniMacroBar label="P" value={summary.proteinG} color="protein" goal={effectiveGoals.proteinG} />
                )}
                {effectiveGoals.carbsG != null && (
                  <MiniMacroBar label="C" value={summary.carbsG} color="carbs" goal={effectiveGoals.carbsG} />
                )}
                {effectiveGoals.fatG != null && (
                  <MiniMacroBar label="F" value={summary.fatG} color="fat" goal={effectiveGoals.fatG} />
                )}
              </>
            ) : (
              <div className="mt-1.5 flex items-center gap-2">
                <Badge variant="protein" className="text-[10px]">P {Math.round(summary.proteinG)}g</Badge>
                <Badge variant="carbs" className="text-[10px]">C {Math.round(summary.carbsG)}g</Badge>
                <Badge variant="fat" className="text-[10px]">F {Math.round(summary.fatG)}g</Badge>
              </div>
            )}
            {hasBudget && (
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full ${isOver ? 'bg-destructive' : 'bg-primary'}`}
                  style={{ width: `${Math.min((summary.calories / summary.budget) * 100, 100)}%` }}
                />
              </div>
            )}
          </div>
        ) : (
          <div className="mt-1.5 flex items-center gap-2">
            <Badge variant="protein" className="text-[10px]">P {Math.round(summary.proteinG)}g</Badge>
            <Badge variant="carbs" className="text-[10px]">C {Math.round(summary.carbsG)}g</Badge>
            <Badge variant="fat" className="text-[10px]">F {Math.round(summary.fatG)}g</Badge>
            {hasBudget && (
              <div className="ml-auto h-1.5 w-24 overflow-hidden rounded-full bg-muted">
                <div
                  className={`h-full rounded-full ${isOver ? 'bg-destructive' : 'bg-primary'}`}
                  style={{ width: `${Math.min((summary.calories / summary.budget) * 100, 100)}%` }}
                />
              </div>
            )}
          </div>
        )}
      </div>

      {(meals.length > 0 || burns.length > 0) && (
        <Card>
          <CardContent className="divide-y divide-border p-0">
            {meals.map((meal) => (
              <MealRow key={meal.id} meal={meal} onDelete={onDeleteMeal} onEdit={onEditMeal} />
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

function MealRow({ meal, onDelete, onEdit }: { meal: Meal; onDelete: (id: string) => void; onEdit: (id: string, prompt: string) => Promise<void> }) {
  const [expanded, setExpanded] = useState(false)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  const [editing, setEditing] = useState(false)
  const [editPrompt, setEditPrompt] = useState('')
  const [editLoading, setEditLoading] = useState(false)
  const [editError, setEditError] = useState<string | null>(null)
  const confidenceVariant = {
    low: 'destructive' as const,
    medium: 'warning' as const,
    high: 'success' as const,
  }

  async function handleDelete() {
    if (!confirmingDelete) {
      setConfirmingDelete(true)
      return
    }
    onDelete(meal.id)
  }

  async function handleEdit() {
    if (!editPrompt.trim()) return
    setEditLoading(true)
    setEditError(null)
    try {
      await onEdit(meal.id, editPrompt.trim())
      setEditing(false)
      setEditPrompt('')
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'Failed to update meal')
    } finally {
      setEditLoading(false)
    }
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
            <Badge
              variant={confidenceVariant[meal.confidence]}
              className="ml-1 shrink-0 text-[9px] px-1.5 py-0"
            >
              {meal.confidence}
            </Badge>
            {meal.mealType && (
              <Badge variant="secondary" className="shrink-0 text-[9px] px-1.5 py-0">
                {meal.mealType}
              </Badge>
            )}
          </div>
        </div>
        <ChevronDown
          className={`h-4 w-4 shrink-0 text-muted-foreground/40 transition-transform duration-200 ${expanded ? 'rotate-180' : ''}`}
        />
      </button>

      {expanded && (
        <div className="border-t border-border bg-muted/30 px-4 py-3 space-y-3">
          {/* Item breakdown (new meals) or flat macros (old meals) */}
          {meal.items && meal.items.length > 0 ? (
            <>
              <div className="grid grid-cols-4 gap-2">
                <MacroCell label="Cal" value={meal.calories} macro="calories" />
                <MacroCell label="Protein" value={meal.proteinG} macro="protein" />
                <MacroCell label="Carbs" value={meal.carbsG} macro="carbs" />
                <MacroCell label="Fat" value={meal.fatG} macro="fat" />
              </div>
              <div className="rounded-lg border border-border divide-y divide-border">
                {meal.items.map((item, i) => (
                  <div key={i} className="px-3 py-2">
                    <div className="flex items-baseline justify-between gap-2">
                      <div className="min-w-0">
                        <p className="text-sm font-medium truncate">{item.name}</p>
                        <p className="text-[11px] text-muted-foreground">{item.quantity}</p>
                      </div>
                      <span className="shrink-0 text-xs font-bold text-primary">
                        {Math.round(item.calories)} kcal
                      </span>
                    </div>
                    <div className="mt-1 flex gap-3">
                      <span className="text-[10px] font-medium text-[var(--color-protein)]">
                        P {Math.round(item.proteinG)}g
                      </span>
                      <span className="text-[10px] font-medium text-[var(--color-carbs)]">
                        C {Math.round(item.carbsG)}g
                      </span>
                      <span className="text-[10px] font-medium text-[var(--color-fat)]">
                        F {Math.round(item.fatG)}g
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            </>
          ) : (
            <>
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
            </>
          )}

          {/* Edit form */}
          {editing && (
            <div className="space-y-2">
              <textarea
                value={editPrompt}
                onChange={(e) => setEditPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault()
                    handleEdit()
                  }
                }}
                placeholder='e.g. "I only ate half the rice" or "add a side of broccoli"'
                className="w-full rounded-lg border border-border bg-card px-3 py-2 text-sm placeholder:text-muted-foreground/60 focus:outline-none focus:ring-2 focus:ring-primary/30 resize-none"
                rows={2}
                disabled={editLoading}
                autoFocus
              />
              {editError && (
                <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
                  {editError}
                </div>
              )}
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setEditing(false); setEditPrompt(''); setEditError(null) }}
                  disabled={editLoading}
                  className="rounded-lg px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-muted transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={handleEdit}
                  disabled={editLoading || !editPrompt.trim()}
                  className="flex items-center gap-1.5 rounded-lg bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground transition disabled:opacity-50"
                >
                  {editLoading ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      Updating...
                    </>
                  ) : (
                    'Update Meal'
                  )}
                </button>
              </div>
            </div>
          )}

          {/* Action buttons */}
          <div className="flex justify-between pt-1">
            {!editing ? (
              <button
                type="button"
                onClick={() => { setEditing(true); setConfirmingDelete(false) }}
                className="flex items-center gap-1.5 rounded-full border border-border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:text-primary hover:border-primary/30 hover:bg-primary/5 transition"
              >
                <Pencil className="h-3 w-3" />
                Edit
              </button>
            ) : <div />}
            <button
              type="button"
              onClick={handleDelete}
              onBlur={() => setConfirmingDelete(false)}
              className={`flex items-center gap-1.5 rounded-full border px-3 py-1.5 text-xs font-medium transition ${
                confirmingDelete
                  ? 'border-destructive/30 bg-destructive/10 text-destructive'
                  : 'border-border text-muted-foreground hover:text-destructive hover:border-destructive/30 hover:bg-destructive/5'
              }`}
            >
              <Trash2 className="h-3 w-3" />
              {confirmingDelete ? 'Tap again to delete' : 'Delete'}
            </button>
          </div>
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

function MiniMacroBar({
  label,
  value,
  color,
  goal,
  ratio,
  totalCalories,
  kcalPerGram,
}: {
  label: string
  value: number
  color: string
  goal?: number
  ratio?: number
  totalCalories?: number
  kcalPerGram?: number
}) {
  const isRatioMode = ratio != null && totalCalories != null && kcalPerGram != null
  const currentRatio = isRatioMode && totalCalories > 0
    ? Math.round((value * kcalPerGram) / totalCalories * 100)
    : 0

  const pct = isRatioMode
    ? (ratio > 0 ? Math.min(currentRatio / ratio, 1.0) * 100 : 0)
    : (goal && goal > 0 ? Math.min((value / goal) * 100, 100) : 0)
  const isOver = isRatioMode ? currentRatio > ratio : (goal ? value > goal : false)

  return (
    <div className="flex items-center gap-2">
      <span className="w-3 text-[10px] font-bold" style={{ color: `var(--color-${color})` }}>{label}</span>
      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full transition-all duration-300"
          style={{
            width: `${pct}%`,
            backgroundColor: isOver ? 'var(--color-destructive)' : `var(--color-${color})`,
          }}
        />
      </div>
      <span className="text-[10px] tabular-nums text-muted-foreground">
        {isRatioMode ? (
          <>
            <span className="font-bold" style={{ color: isOver ? 'var(--color-destructive)' : `var(--color-${color})` }}>{currentRatio}%</span>
            <span className="opacity-60">/{ratio}%</span>
          </>
        ) : goal ? (
          <>
            <span className="font-bold" style={{ color: isOver ? 'var(--color-destructive)' : `var(--color-${color})` }}>{Math.round(value)}</span>
            <span className="opacity-60">/{goal}g</span>
          </>
        ) : (
          <span className="font-bold" style={{ color: `var(--color-${color})` }}>{Math.round(value)}g</span>
        )}
      </span>
    </div>
  )
}
