import { createFileRoute, Link } from '@tanstack/react-router'
import { useRef, useState, useEffect } from 'react'
import { api } from '#/lib/api'
import type { AnalyzeResponse, MealItem } from '#/db/schema'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'
import { Loader2, Check, UtensilsCrossed, ChevronLeft, ArrowRight, Sunrise, Sun, Moon, Leaf, Camera, ArrowUp, X } from 'lucide-react'
import { CalorieBar } from '#/components/CalorieBar'
import { MacroCell } from '#/components/MacroCell'

type DayTotals = {
  calories: number
  proteinG: number
  carbsG: number
  fatG: number
  mealCount: number
}

type BurnTotals = {
  calories: number
  burnCount: number
  budgetSource?: string
}

type MacroGoals = {
  mode: 'none' | 'ratios' | 'grams'
  proteinG: number | null
  carbsG: number | null
  fatG: number | null
  proteinRatio: number | null
  carbsRatio: number | null
  fatRatio: number | null
}

type ProfileData = {
  macroGoals: MacroGoals
}

export const Route = createFileRoute('/_authenticated/')({
  component: HomePage,
})

function HomePage() {
  const [totals, setTotals] = useState<DayTotals | null>(null)
  const [burns, setBurns] = useState<BurnTotals | null>(null)
  const [macroGoals, setMacroGoals] = useState<MacroGoals>({ mode: 'none', proteinG: null, carbsG: null, fatG: null, proteinRatio: null, carbsRatio: null, fatRatio: null })
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageData, setImageData] = useState<{
    base64: string
    mimeType: string
  } | null>(null)
  const [description, setDescription] = useState('')
  const [analysis, setAnalysis] = useState<AnalyzeResponse | null>(null)
  const [savedResult, setSavedResult] = useState<AnalyzeResponse | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [isConfirming, setIsConfirming] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    async function load() {
      try {
        const [t, b, p] = await Promise.all([
          api.get<DayTotals>('/meals/today'),
          api.get<BurnTotals>('/burns/today'),
          api.get<ProfileData>('/profile').catch(() => null),
        ])
        setTotals(t)
        setBurns(b)
        if (p?.macroGoals) setMacroGoals(p.macroGoals)
      } catch {
        // Silently fail — data will show empty
      }
    }
    load()
  }, [savedResult]) // Re-fetch when a meal is saved

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return

    const reader = new FileReader()
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string
      const img = new Image()
      img.onload = () => {
        const maxDim = 1400
        const scale = Math.min(1, maxDim / Math.max(img.width, img.height))
        const w = Math.round(img.width * scale)
        const h = Math.round(img.height * scale)

        const canvas = document.createElement('canvas')
        canvas.width = w
        canvas.height = h
        const ctx = canvas.getContext('2d')!
        ctx.drawImage(img, 0, 0, w, h)

        const resizedDataUrl = canvas.toDataURL('image/jpeg', 0.8)
        setImagePreview(resizedDataUrl)
        const [, base64] = resizedDataUrl.split(',')
        setImageData({ base64: base64 ?? '', mimeType: 'image/jpeg' })
      }
      img.src = dataUrl
    }
    reader.readAsDataURL(file)
    setAnalysis(null)
    setSavedResult(null)
    setError(null)
  }

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault()
    if (!imageData && !description.trim()) {
      setError('Please upload a photo or enter a description.')
      return
    }
    setIsLoading(true)
    setError(null)
    setAnalysis(null)
    setSavedResult(null)
    try {
      const data = await api.post<AnalyzeResponse>('/meals/analyze', {
        imageBase64: imageData?.base64,
        mimeType: imageData?.mimeType,
        description,
      })
      if (data.saved) {
        // High confidence — auto-saved
        setSavedResult(data)
      } else {
        // Needs clarification
        setAnalysis(data)
      }
    } catch (err) {
      console.error('Meal analysis error:', err)
      setError('Unable to analyze your meal. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  async function handleConfirm(answers: Record<string, string>, mealType?: string) {
    if (!analysis) return
    setIsConfirming(true)
    setError(null)
    try {
      const data = await api.post<AnalyzeResponse>('/meals/confirm', {
        imageBase64: imageData?.base64,
        mimeType: imageData?.mimeType,
        description,
        analysis,
        answers,
        mealType: mealType || undefined,
      })
      setSavedResult(data)
      setAnalysis(null)
    } catch (err) {
      console.error('Meal save error:', err)
      setError('Unable to save your meal. Please try again.')
    } finally {
      setIsConfirming(false)
    }
  }

  function handleReset() {
    setImagePreview(null)
    setImageData(null)
    setDescription('')
    setAnalysis(null)
    setSavedResult(null)
    setError(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  const hasInput = !!imageData || !!description.trim()

  return (
    <div className="px-4 py-6">
        <div className="mb-6">
          <h1 className="text-xl font-semibold">Log a meal</h1>
        </div>

        {totals && burns && <TodayTotals totals={totals} burns={burns} macroGoals={macroGoals} />}

        {isLoading ? (
          <Card className="animate-in fade-in duration-300">
            <CardContent className="flex flex-col items-center justify-center py-16">
              <UtensilsCrossed className="mb-4 h-10 w-10 text-primary animate-pulse" />
              <p className="text-sm font-medium text-muted-foreground">
                Analyzing your meal...
              </p>
              <Loader2 className="mt-4 h-5 w-5 animate-spin text-primary/60" />
            </CardContent>
          </Card>
        ) : (
          <form onSubmit={handleSubmit} className="space-y-3 animate-in fade-in duration-300">
            {/* Photo area */}
            {imagePreview ? (
              <div className="relative overflow-hidden rounded-2xl">
                <img
                  src={imagePreview}
                  alt="Food preview"
                  className="h-56 w-full object-cover cursor-pointer"
                  onClick={() => fileInputRef.current?.click()}
                />
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation()
                    setImagePreview(null)
                    setImageData(null)
                    if (fileInputRef.current) fileInputRef.current.value = ''
                  }}
                  className="absolute top-2 right-2 rounded-full bg-black/50 p-1.5 text-white transition hover:bg-black/70"
                >
                  <X className="h-4 w-4" />
                </button>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => fileInputRef.current?.click()}
                className="flex w-full flex-col items-center justify-center gap-3 rounded-2xl border border-dashed border-primary/15 bg-card py-10 transition hover:border-primary/30 hover:bg-muted/50"
              >
                <Camera className="h-7 w-7 text-primary" />
                <span className="text-sm font-semibold text-foreground/70">
                  Snap your meal
                </span>
              </button>
            )}
            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/gif"
              onChange={handleImageChange}
              className="hidden"
            />

            {/* Composer bar */}
            <div className="flex items-center gap-2 rounded-full border border-border/60 bg-card px-4 py-2 shadow-sm">
              <input
                type="text"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && hasInput) {
                    e.preventDefault()
                    handleSubmit(e)
                  }
                }}
                placeholder="or just describe it..."
                className="min-w-0 flex-1 bg-transparent text-sm outline-none placeholder:text-muted-foreground/50"
              />
              <button
                type="submit"
                disabled={isLoading || isConfirming || !hasInput}
                className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full transition ${
                  hasInput
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-muted-foreground/30'
                }`}
              >
                <ArrowUp className="h-4 w-4" />
              </button>
            </div>

            {error && (
              <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                {error}
              </div>
            )}

            {hasInput && (
              <button
                type="button"
                onClick={handleReset}
                className="mx-auto flex items-center gap-1 text-xs font-medium text-muted-foreground transition hover:text-foreground"
              >
                <X className="h-3 w-3" />
                Clear
              </button>
            )}
          </form>
        )}

        {analysis && (
          <ClarificationCard
            analysis={analysis}
            onConfirm={handleConfirm}
            isConfirming={isConfirming}
          />
        )}

        {savedResult && <MealResultCard result={savedResult} />}
    </div>
  )
}

// --- Clarification Card ---

const MEAL_TYPES = ['breakfast', 'lunch', 'dinner', 'snack'] as const
type MealType = (typeof MEAL_TYPES)[number]

function ClarificationCard({
  analysis,
  onConfirm,
  isConfirming,
}: {
  analysis: AnalyzeResponse
  onConfirm: (answers: Record<string, string>, mealType?: string) => void
  isConfirming: boolean
}) {
  const [answers, setAnswers] = useState<Record<string, string>>({})
  const [customInputs, setCustomInputs] = useState<Record<string, string>>({})
  const [showCustom, setShowCustom] = useState<Record<string, boolean>>({})
  const [mealType, setMealType] = useState<MealType | null>(null)
  const [currentStep, setCurrentStep] = useState(() =>
    analysis.questions.length > 0 ? 0 : analysis.questions.length,
  )

  const totalSteps = analysis.questions.length + 2 // questions + meal type + review
  const isOnQuestion = currentStep < analysis.questions.length
  const isOnMealType = currentStep === analysis.questions.length
  const isOnReview = currentStep === analysis.questions.length + 1
  const progress = ((currentStep + 1) / totalSteps) * 100

  function autoAdvance() {
    setTimeout(() => {
      if (currentStep < totalSteps - 1) setCurrentStep((s) => s + 1)
    }, 250)
  }

  const hasChanges = analysis.questions.some((q) => answers[q.id] !== undefined && answers[q.id] !== q.assumed)

  const mealTypeIcons: Record<string, typeof Sunrise> = {
    breakfast: Sunrise,
    lunch: Sun,
    dinner: Moon,
    snack: Leaf,
  }

  return (
    <Card className="mt-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
      <CardContent className="p-5">
        {/* Progress bar */}
        <div className="mb-5 flex items-center gap-3">
          {currentStep > 0 && (
            <button
              type="button"
              onClick={() => setCurrentStep((s) => s - 1)}
              className="shrink-0 rounded-full p-1 text-muted-foreground hover:text-foreground hover:bg-muted transition"
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
          )}
          <div className="flex-1">
            <div className="h-1 overflow-hidden rounded-full bg-muted">
              <div
                className="h-full rounded-full bg-primary transition-all duration-300"
                style={{ width: `${progress}%` }}
              />
            </div>
          </div>
          <span className="shrink-0 text-[11px] text-muted-foreground">
            {isOnQuestion
              ? `${currentStep + 1}/${analysis.questions.length}`
              : isOnMealType
                ? 'Type'
                : 'Review'}
          </span>
        </div>

        {/* Step content */}
        <div className="min-h-[200px]">
          {isOnQuestion && (() => {
            const q = analysis.questions[currentStep]!
            const selected = answers[q.id]
            const isCustom = showCustom[q.id]
            return (
              <div key={q.id} className="animate-in fade-in duration-200 space-y-4">
                {/* Related item context */}
                {q.itemIndex !== undefined && q.itemIndex < analysis.items.length && (
                  <div className="flex items-center justify-center gap-1.5">
                    <span className="rounded-full bg-muted px-3 py-1 text-xs text-muted-foreground">
                      {analysis.items[q.itemIndex]!.name}
                    </span>
                  </div>
                )}

                <p className="text-center text-lg font-semibold">{q.question}</p>

                <div className="space-y-2">
                  {q.options.map((option) => (
                    <button
                      key={option}
                      type="button"
                      onClick={() => {
                        setAnswers((prev) => ({ ...prev, [q.id]: option }))
                        setShowCustom((prev) => ({ ...prev, [q.id]: false }))
                        autoAdvance()
                      }}
                      className={`w-full rounded-lg px-4 py-3 text-sm font-medium transition ${
                        selected === option && !isCustom
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-foreground hover:bg-muted/80'
                      }`}
                    >
                      {option}
                    </button>
                  ))}
                  <button
                    type="button"
                    onClick={() => {
                      setShowCustom((prev) => ({ ...prev, [q.id]: !prev[q.id] }))
                      if (!showCustom[q.id] && customInputs[q.id]) {
                        setAnswers((prev) => ({ ...prev, [q.id]: customInputs[q.id]! }))
                      }
                    }}
                    className={`w-full rounded-lg px-4 py-3 text-sm font-medium transition ${
                      isCustom
                        ? 'bg-primary text-primary-foreground'
                        : 'bg-muted text-foreground hover:bg-muted/80'
                    }`}
                  >
                    Other...
                  </button>
                  {isCustom && (
                    <div className="flex gap-2">
                      <input
                        type="text"
                        value={customInputs[q.id] ?? ''}
                        onChange={(e) => {
                          setCustomInputs((prev) => ({ ...prev, [q.id]: e.target.value }))
                          setAnswers((prev) => ({ ...prev, [q.id]: e.target.value }))
                        }}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter') autoAdvance()
                        }}
                        placeholder="Type your answer..."
                        className="flex-1 rounded-lg border border-border bg-muted/50 px-3 py-2 text-sm focus:border-primary focus:outline-none"
                        autoFocus
                      />
                      <button
                        type="button"
                        onClick={autoAdvance}
                        className="shrink-0 rounded-lg bg-primary p-2 text-primary-foreground transition hover:bg-primary/90"
                      >
                        <ArrowRight className="h-4 w-4" />
                      </button>
                    </div>
                  )}
                </div>

                <button
                  type="button"
                  onClick={() => setCurrentStep((s) => s + 1)}
                  className="mx-auto block text-sm text-muted-foreground hover:text-foreground transition"
                >
                  Skip
                </button>
              </div>
            )
          })()}

          {isOnMealType && (
            <div className="animate-in fade-in duration-200 space-y-4">
              <p className="text-center text-lg font-semibold">What type of meal is this?</p>
              <div className="space-y-2">
                {MEAL_TYPES.map((type) => {
                  const Icon = mealTypeIcons[type]!
                  return (
                    <button
                      key={type}
                      type="button"
                      onClick={() => {
                        setMealType(type)
                        autoAdvance()
                      }}
                      className={`flex w-full items-center gap-3 rounded-lg px-4 py-3 text-sm font-medium capitalize transition ${
                        mealType === type
                          ? 'bg-primary text-primary-foreground'
                          : 'bg-muted text-foreground hover:bg-muted/80'
                      }`}
                    >
                      <Icon className="h-4 w-4" />
                      {type}
                      {mealType === type && <Check className="ml-auto h-4 w-4" />}
                    </button>
                  )
                })}
              </div>
              {mealType ? (
                <button
                  type="button"
                  onClick={() => setCurrentStep((s) => s + 1)}
                  className="w-full rounded-lg bg-primary px-4 py-3 text-sm font-semibold text-primary-foreground transition hover:bg-primary/90"
                >
                  Continue
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setCurrentStep((s) => s + 1)}
                  className="mx-auto block text-sm text-muted-foreground hover:text-foreground transition"
                >
                  Skip
                </button>
              )}
            </div>
          )}

          {isOnReview && (
            <div className="animate-in fade-in duration-200 space-y-4">
              <div className="text-center">
                <p className="text-lg font-semibold">{analysis.name}</p>
                {mealType && (
                  <span className="mt-1 inline-block rounded-full bg-muted px-3 py-1 text-xs font-medium capitalize text-muted-foreground">
                    {mealType}
                  </span>
                )}
              </div>
              <ItemBreakdown items={analysis.items} totals={analysis} />
              <Button
                onClick={() => onConfirm(hasChanges ? answers : {}, mealType ?? undefined)}
                disabled={isConfirming}
                className="w-full"
              >
                {isConfirming ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    Saving...
                  </>
                ) : hasChanges ? (
                  'Update & Save'
                ) : (
                  <>
                    <Check className="h-4 w-4" />
                    Looks Good
                  </>
                )}
              </Button>
            </div>
          )}
        </div>
      </CardContent>
    </Card>
  )
}

// --- Saved Result Card ---

function MealResultCard({ result }: { result: AnalyzeResponse }) {
  return (
    <Card className="mt-6 animate-in fade-in slide-in-from-bottom-2 duration-300">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">{result.name}</CardTitle>
            {result.createdAt && (
              <p className="mt-0.5 text-xs text-muted-foreground">
                {new Date(result.createdAt).toLocaleTimeString([], {
                  hour: '2-digit',
                  minute: '2-digit',
                })}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            <Badge variant="success" className="text-[10px]">
              <Check className="mr-0.5 h-3 w-3" />
              Saved
            </Badge>
          </div>
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <ItemBreakdown items={result.items} totals={result} />
      </CardContent>
    </Card>
  )
}

// --- Shared Components ---

function ItemBreakdown({
  items,
  totals,
}: {
  items: MealItem[]
  totals: { calories: number; proteinG: number; carbsG: number; fatG: number }
}) {
  return (
    <div className="space-y-3">
      {/* Summary totals */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <MacroCell label="Calories" value={totals.calories} unit="kcal" macro="calories" />
        <MacroCell label="Protein" value={totals.proteinG} unit="g" macro="protein" />
        <MacroCell label="Carbs" value={totals.carbsG} unit="g" macro="carbs" />
        <MacroCell label="Fat" value={totals.fatG} unit="g" macro="fat" />
      </div>

      {/* Individual items */}
      {items.length > 0 && (
        <div className="rounded-lg border border-border divide-y divide-border">
          {items.map((item, i) => (
            <div key={i} className="px-3 py-2.5">
              <div className="flex items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-semibold truncate">{item.name}</p>
                  <p className="text-[11px] text-muted-foreground">{item.quantity}</p>
                </div>
                <span className="shrink-0 text-sm font-bold text-primary">
                  {Math.round(item.calories)}
                  <span className="text-[10px] font-medium opacity-50 ml-0.5">kcal</span>
                </span>
              </div>
              <div className="mt-1.5 flex gap-3">
                <span className="text-[11px] font-medium text-[var(--color-protein)]">
                  P {Math.round(item.proteinG)}g
                </span>
                <span className="text-[11px] font-medium text-[var(--color-carbs)]">
                  C {Math.round(item.carbsG)}g
                </span>
                <span className="text-[11px] font-medium text-[var(--color-fat)]">
                  F {Math.round(item.fatG)}g
                </span>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  )
}

function MacroProgressBar({
  label,
  value,
  goal,
  color,
  ratio,
  totalCalories,
  kcalPerGram,
}: {
  label: string
  value: number
  goal: number
  color: string
  ratio?: number | null
  totalCalories?: number
  kcalPerGram?: number
}) {
  // In ratio mode, show current % vs target %
  const isRatioMode = ratio != null && totalCalories != null && kcalPerGram != null
  const currentRatio = isRatioMode && totalCalories > 0
    ? Math.round((value * kcalPerGram) / totalCalories * 100)
    : 0

  const pct = isRatioMode
    ? (ratio! > 0 ? Math.min(currentRatio / ratio!, 1.0) * 100 : 0)
    : (goal > 0 ? Math.min((value / goal) * 100, 100) : 0)
  const isOver = isRatioMode ? currentRatio > ratio! : value > goal

  return (
    <div className="space-y-1">
      <div className="flex items-baseline justify-between">
        <span className="text-xs font-semibold" style={{ color: `var(--color-${color})` }}>
          {label}
        </span>
        {isRatioMode ? (
          <span className="text-xs tabular-nums text-muted-foreground">
            <span className="font-bold" style={{ color: isOver ? 'var(--color-destructive)' : `var(--color-${color})` }}>
              {currentRatio}%
            </span>
            <span className="opacity-60"> / {ratio}%</span>
            <span className="opacity-40 ml-1">({Math.round(value)}g)</span>
          </span>
        ) : (
          <span className="text-xs tabular-nums text-muted-foreground">
            <span className="font-bold" style={{ color: isOver ? 'var(--color-destructive)' : `var(--color-${color})` }}>
              {Math.round(value)}
            </span>
            <span className="opacity-60"> / {Math.round(goal)}g</span>
          </span>
        )}
      </div>
      <div className="h-2 overflow-hidden rounded-full bg-muted">
        <div
          className="h-full rounded-full transition-all duration-500 ease-out"
          style={{
            width: `${pct}%`,
            backgroundColor: isOver ? 'var(--color-destructive)' : `var(--color-${color})`,
          }}
        />
      </div>
    </div>
  )
}

function TodayTotals({
  totals,
  burns,
  macroGoals,
}: {
  totals: DayTotals
  burns: BurnTotals
  macroGoals: MacroGoals
}) {
  const hasBurns = burns.burnCount > 0
  const hasGoals = macroGoals.mode !== 'none'

  // Compute gram goals for ratios mode
  const budget = burns.calories
  const computedGoals = macroGoals.mode === 'ratios' && budget > 0
    ? {
        proteinG: macroGoals.proteinRatio != null ? Math.round(budget * macroGoals.proteinRatio / 100 / 4) : null,
        carbsG: macroGoals.carbsRatio != null ? Math.round(budget * macroGoals.carbsRatio / 100 / 4) : null,
        fatG: macroGoals.fatRatio != null ? Math.round(budget * macroGoals.fatRatio / 100 / 9) : null,
      }
    : macroGoals

  // For ratios mode with no budget, fall back to plain cells
  const showProgressBars = hasGoals && !(macroGoals.mode === 'ratios' && budget <= 0)

  return (
    <Card className="mb-6">
      <CardContent className="p-5 space-y-4">
        {hasBurns ? (
          <CalorieBar eaten={totals.calories} budget={burns.calories} />
        ) : (
          <div className="flex flex-col items-center text-center py-2">
            <p className="text-sm text-muted-foreground">No calorie budget set</p>
            <Link to="/profile" className="mt-1 text-sm font-medium text-primary hover:underline">
              Set up budget →
            </Link>
          </div>
        )}

        {totals.mealCount > 0 && showProgressBars ? (
          <div className="space-y-2.5">
            {computedGoals.proteinG != null && (
              <MacroProgressBar label="Protein" value={totals.proteinG} goal={computedGoals.proteinG} color="protein" ratio={macroGoals.mode === 'ratios' ? macroGoals.proteinRatio : undefined} totalCalories={macroGoals.mode === 'ratios' ? totals.calories : undefined} kcalPerGram={macroGoals.mode === 'ratios' ? 4 : undefined} />
            )}
            {computedGoals.carbsG != null && (
              <MacroProgressBar label="Carbs" value={totals.carbsG} goal={computedGoals.carbsG} color="carbs" ratio={macroGoals.mode === 'ratios' ? macroGoals.carbsRatio : undefined} totalCalories={macroGoals.mode === 'ratios' ? totals.calories : undefined} kcalPerGram={macroGoals.mode === 'ratios' ? 4 : undefined} />
            )}
            {computedGoals.fatG != null && (
              <MacroProgressBar label="Fat" value={totals.fatG} goal={computedGoals.fatG} color="fat" ratio={macroGoals.mode === 'ratios' ? macroGoals.fatRatio : undefined} totalCalories={macroGoals.mode === 'ratios' ? totals.calories : undefined} kcalPerGram={macroGoals.mode === 'ratios' ? 9 : undefined} />
            )}
          </div>
        ) : totals.mealCount > 0 ? (
          <div className="grid grid-cols-3 gap-2">
            <MacroCell label="Protein" value={totals.proteinG} unit="g" macro="protein" />
            <MacroCell label="Carbs" value={totals.carbsG} unit="g" macro="carbs" />
            <MacroCell label="Fat" value={totals.fatG} unit="g" macro="fat" />
          </div>
        ) : null}
      </CardContent>
    </Card>
  )
}
