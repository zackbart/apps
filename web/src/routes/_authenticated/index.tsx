import { createFileRoute, Link } from '@tanstack/react-router'
import { useRef, useState, useEffect } from 'react'
import { api } from '#/lib/api'
import { Nav } from '#/components/Nav'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Textarea } from '#/components/ui/textarea'
import { Badge } from '#/components/ui/badge'
import { Loader2, Upload, RotateCcw } from 'lucide-react'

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

type MacroResult = {
  name: string
  calories: number
  protein_g: number
  carbs_g: number
  fat_g: number
  confidence: 'low' | 'medium' | 'high'
  portion_notes: string
  id: string
  createdAt: string
}

export const Route = createFileRoute('/_authenticated/')({
  component: HomePage,
})

function HomePage() {
  const [totals, setTotals] = useState<DayTotals | null>(null)
  const [burns, setBurns] = useState<BurnTotals | null>(null)
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageData, setImageData] = useState<{
    base64: string
    mimeType: string
  } | null>(null)
  const [description, setDescription] = useState('')
  const [result, setResult] = useState<MacroResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    async function load() {
      try {
        const [t, b] = await Promise.all([
          api.get<DayTotals>('/meals/today'),
          api.get<BurnTotals>('/burns/today'),
        ])
        setTotals(t)
        setBurns(b)
      } catch {
        // Silently fail — data will show empty
      }
    }
    load()
  }, [result]) // Re-fetch when a new meal is analyzed

  function handleImageChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0]
    if (!file) return
    const reader = new FileReader()
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string
      setImagePreview(dataUrl)
      const [header, base64] = dataUrl.split(',')
      const mimeType = header.match(/:(.*?);/)?.[1] ?? 'image/jpeg'
      setImageData({ base64: base64 ?? '', mimeType })
    }
    reader.readAsDataURL(file)
    setResult(null)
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
    setResult(null)
    try {
      const data = await api.post<MacroResult>('/meals/analyze', {
        imageBase64: imageData?.base64,
        mimeType: imageData?.mimeType,
        description,
      })
      setResult(data)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Analysis failed.')
    } finally {
      setIsLoading(false)
    }
  }

  function handleReset() {
    setImagePreview(null)
    setImageData(null)
    setDescription('')
    setResult(null)
    setError(null)
    if (fileInputRef.current) fileInputRef.current.value = ''
  }

  return (
    <div className="min-h-full">
      <Nav currentPage="home" />

      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-xl font-semibold">Log a meal</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Upload a photo or describe what you ate.
          </p>
        </div>

        {totals && burns && <TodayTotals totals={totals} burns={burns} />}

        <Card>
          <CardContent className="p-5">
            <form onSubmit={handleSubmit} className="space-y-4">
              {/* Image upload */}
              <div>
                <label className="mb-1.5 block text-sm font-semibold text-foreground">
                  Photo
                  <span className="ml-1 font-normal text-foreground/40">
                    (optional)
                  </span>
                </label>
                <div
                  className="relative cursor-pointer rounded-lg border border-dashed border-border bg-muted/50 transition hover:border-primary/40 hover:bg-muted"
                  onClick={() => fileInputRef.current?.click()}
                >
                  {imagePreview ? (
                    <div className="relative overflow-hidden rounded-lg">
                      <img
                        src={imagePreview}
                        alt="Food preview"
                        className="max-h-56 w-full object-cover"
                      />
                      <div className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition hover:opacity-100">
                        <span className="rounded-md bg-card/90 px-3 py-1.5 text-xs font-medium">
                          Click to change
                        </span>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-col items-center justify-center py-10 text-muted-foreground">
                      <Upload className="mb-2 h-8 w-8 opacity-40" />
                      <p className="text-sm font-medium">Upload a food photo</p>
                      <p className="mt-0.5 text-xs opacity-60">
                        JPEG, PNG, WebP, GIF
                      </p>
                    </div>
                  )}
                  <input
                    ref={fileInputRef}
                    type="file"
                    accept="image/jpeg,image/png,image/webp,image/gif"
                    onChange={handleImageChange}
                    className="hidden"
                  />
                </div>
              </div>

              {/* Description */}
              <div>
                <label
                  htmlFor="description"
                  className="mb-1.5 block text-sm font-semibold text-foreground"
                >
                  Description
                  <span className="ml-1 font-normal text-foreground/40">
                    (required if no photo)
                  </span>
                </label>
                <Textarea
                  id="description"
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder="e.g. grilled chicken breast with steamed broccoli and brown rice"
                />
              </div>

              {error && (
                <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
                  {error}
                </div>
              )}

              <div className="flex gap-2">
                <Button
                  type="submit"
                  disabled={isLoading || (!imageData && !description.trim())}
                  className="flex-1"
                >
                  {isLoading ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" />
                      Analyzing...
                    </>
                  ) : (
                    'Analyze Meal'
                  )}
                </Button>
                {(imagePreview || description || result) && (
                  <Button type="button" variant="outline" onClick={handleReset}>
                    <RotateCcw className="h-4 w-4" />
                  </Button>
                )}
              </div>
            </form>
          </CardContent>
        </Card>

        {result && <MacroResultCard result={result} />}
      </main>
    </div>
  )
}

function ConfidenceBadge({ level }: { level: 'low' | 'medium' | 'high' }) {
  const variantMap = {
    low: 'destructive' as const,
    medium: 'warning' as const,
    high: 'success' as const,
  }
  return (
    <Badge variant={variantMap[level]} className="capitalize">
      {level}
    </Badge>
  )
}

function MacroResultCard({ result }: { result: MacroResult }) {
  return (
    <Card className="mt-6">
      <CardHeader className="pb-3">
        <div className="flex items-start justify-between gap-3">
          <div>
            <CardTitle className="text-base">{result.name}</CardTitle>
            <p className="mt-0.5 text-xs text-muted-foreground">
              {new Date(result.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </div>
          <ConfidenceBadge level={result.confidence} />
        </div>
      </CardHeader>
      <CardContent className="space-y-4">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <MacroCell label="Calories" value={result.calories} unit="kcal" highlight />
          <MacroCell label="Protein" value={result.protein_g} unit="g" />
          <MacroCell label="Carbs" value={result.carbs_g} unit="g" />
          <MacroCell label="Fat" value={result.fat_g} unit="g" />
        </div>

        {result.portion_notes && (
          <div className="rounded-lg bg-muted px-4 py-3">
            <p className="mb-1 text-[11px] font-medium uppercase tracking-wider text-muted-foreground">
              Portion notes
            </p>
            <p className="text-sm leading-relaxed">{result.portion_notes}</p>
          </div>
        )}
      </CardContent>
    </Card>
  )
}

function MacroCell({
  label,
  value,
  unit,
  highlight,
}: {
  label: string
  value: number
  unit: string
  highlight?: boolean
}) {
  return (
    <div className="rounded-lg bg-muted/60 px-3 py-3 text-center">
      <div
        className={`text-lg font-bold tabular-nums ${highlight ? 'text-primary' : 'text-foreground'}`}
      >
        {Math.round(value)}
        <span className="text-xs font-medium text-foreground/40 ml-0.5">{unit}</span>
      </div>
      <div className="mt-0.5 text-xs font-medium text-foreground/50">
        {label}
      </div>
    </div>
  )
}

function TodayTotals({
  totals,
  burns,
}: {
  totals: DayTotals
  burns: BurnTotals
}) {
  const hasBurns = burns.burnCount > 0
  const remaining = burns.calories - totals.calories

  return (
    <Card className="mb-6">
      <CardContent className="p-5">
        {hasBurns ? (
          <div className="flex flex-col items-center text-center">
            <div
              className={`text-5xl font-bold tabular-nums tracking-tight ${
                remaining > 0 ? 'text-success' : remaining < 0 ? 'text-destructive' : 'text-foreground'
              }`}
            >
              {Math.round(Math.abs(remaining)).toLocaleString()}
            </div>
            <p className="mt-1.5 text-sm font-medium text-foreground/60">
              {remaining > 0
                ? 'calories remaining'
                : remaining < 0
                  ? 'calories over budget'
                  : 'right on target'}
            </p>
            <div className="mt-3 flex items-center gap-6 text-sm">
              <span className="text-foreground/50"><span className="font-semibold tabular-nums text-foreground">{Math.round(totals.calories).toLocaleString()}</span> eaten</span>
              <span className="text-foreground/30">·</span>
              <span className="text-foreground/50"><span className="font-semibold tabular-nums text-foreground">{Math.round(burns.calories).toLocaleString()}</span> budget</span>
            </div>
          </div>
        ) : (
          <div className="flex flex-col items-center text-center py-2">
            <p className="text-sm text-foreground/50">No calorie budget set</p>
            <Link to="/connect" className="mt-1 text-sm font-medium text-primary hover:underline">
              Set up budget →
            </Link>
          </div>
        )}

        {totals.mealCount > 0 && (
          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
            <MacroCell label="Calories" value={totals.calories} unit="kcal" highlight />
            <MacroCell label="Protein" value={totals.proteinG} unit="g" />
            <MacroCell label="Carbs" value={totals.carbsG} unit="g" />
            <MacroCell label="Fat" value={totals.fatG} unit="g" />
          </div>
        )}
      </CardContent>
    </Card>
  )
}
