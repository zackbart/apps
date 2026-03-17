import { createFileRoute, Link } from '@tanstack/react-router'
import { useRef, useState } from 'react'
import { analyzeMeal, type MacroResult } from '../server-functions/analyze-meal'
import {
  getTodayTotals,
} from '../server-functions/get-today-totals'

export const Route = createFileRoute('/')({
  loader: () => getTodayTotals(),
  component: HomePage,
})

type MealResult = MacroResult & { id: number; createdAt: string }

function HomePage() {
  const totals = Route.useLoaderData()
  const [imagePreview, setImagePreview] = useState<string | null>(null)
  const [imageData, setImageData] = useState<{
    base64: string
    mimeType: string
  } | null>(null)
  const [description, setDescription] = useState('')
  const [result, setResult] = useState<MealResult | null>(null)
  const [isLoading, setIsLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fileInputRef = useRef<HTMLInputElement>(null)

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
      const data = await analyzeMeal({
        data: {
          imageBase64: imageData?.base64,
          mimeType: imageData?.mimeType,
          description,
        },
      })
      setResult(data as MealResult)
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
      <nav className="border-b border-gray-200 bg-white px-4 py-3 shadow-sm">
        <div className="mx-auto flex max-w-3xl items-center justify-between">
          <h1 className="text-xl font-bold tracking-tight text-emerald-700">
            🥗 Eater
          </h1>
          <Link
            to="/history"
            className="rounded-lg px-3 py-1.5 text-sm font-medium text-gray-600 transition hover:bg-gray-100 hover:text-gray-900"
          >
            History →
          </Link>
        </div>
      </nav>

      <main className="mx-auto max-w-3xl px-4 py-8">
        <div className="mb-6">
          <h2 className="text-2xl font-bold text-gray-900">Analyze a Meal</h2>
          <p className="mt-1 text-sm text-gray-500">
            Upload a food photo, enter a description, or both to get AI-powered
            macro estimates.
          </p>
        </div>

        {totals.mealCount > 0 && <TodayTotals totals={totals} />}

        <form onSubmit={handleSubmit} className="space-y-5">
          {/* Image upload */}
          <div>
            <label className="mb-1.5 block text-sm font-medium text-gray-700">
              Food Photo{' '}
              <span className="font-normal text-gray-400">(optional)</span>
            </label>
            <div
              className="relative cursor-pointer rounded-xl border-2 border-dashed border-gray-300 bg-white transition hover:border-emerald-400 hover:bg-emerald-50/50"
              onClick={() => fileInputRef.current?.click()}
            >
              {imagePreview ? (
                <div className="relative overflow-hidden rounded-xl">
                  <img
                    src={imagePreview}
                    alt="Food preview"
                    className="max-h-64 w-full object-cover"
                  />
                  <div className="absolute inset-0 flex items-center justify-center bg-black/30 opacity-0 transition hover:opacity-100">
                    <span className="rounded-lg bg-white/90 px-3 py-1.5 text-sm font-medium text-gray-800">
                      Click to change
                    </span>
                  </div>
                </div>
              ) : (
                <div className="flex flex-col items-center justify-center py-14 text-gray-400">
                  <svg
                    className="mb-3 h-12 w-12"
                    fill="none"
                    viewBox="0 0 24 24"
                    stroke="currentColor"
                  >
                    <path
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      strokeWidth={1.5}
                      d="M4 16l4.586-4.586a2 2 0 012.828 0L16 16m-2-2l1.586-1.586a2 2 0 012.828 0L20 14m-6-6h.01M6 20h12a2 2 0 002-2V6a2 2 0 00-2-2H6a2 2 0 00-2 2v12a2 2 0 002 2z"
                    />
                  </svg>
                  <p className="text-sm font-medium">
                    Click to upload a food photo
                  </p>
                  <p className="mt-0.5 text-xs">JPEG, PNG, WebP, GIF</p>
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
              className="mb-1.5 block text-sm font-medium text-gray-700"
            >
              Description{' '}
              <span className="font-normal text-gray-400">
                (required if no photo)
              </span>
            </label>
            <textarea
              id="description"
              rows={2}
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="e.g. grilled chicken breast with steamed broccoli and brown rice"
              className="w-full rounded-lg border border-gray-300 px-3 py-2 text-sm shadow-sm placeholder:text-gray-400 focus:border-emerald-500 focus:outline-none focus:ring-1 focus:ring-emerald-500"
            />
          </div>

          {error && (
            <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
              {error}
            </div>
          )}

          <div className="flex gap-3">
            <button
              type="submit"
              disabled={isLoading || (!imageData && !description.trim())}
              className="flex-1 rounded-lg bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white shadow-sm transition hover:bg-emerald-700 disabled:cursor-not-allowed disabled:opacity-50"
            >
              {isLoading ? (
                <span className="flex items-center justify-center gap-2">
                  <svg
                    className="h-4 w-4 animate-spin"
                    fill="none"
                    viewBox="0 0 24 24"
                  >
                    <circle
                      className="opacity-25"
                      cx="12"
                      cy="12"
                      r="10"
                      stroke="currentColor"
                      strokeWidth="4"
                    />
                    <path
                      className="opacity-75"
                      fill="currentColor"
                      d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
                    />
                  </svg>
                  Analyzing…
                </span>
              ) : (
                'Analyze Meal'
              )}
            </button>
            {(imagePreview || description || result) && (
              <button
                type="button"
                onClick={handleReset}
                className="rounded-lg border border-gray-300 px-4 py-2.5 text-sm font-medium text-gray-600 transition hover:bg-gray-50"
              >
                Reset
              </button>
            )}
          </div>
        </form>

        {result && <MacroResultCard result={result} />}
      </main>
    </div>
  )
}

function ConfidenceBadge({ level }: { level: 'low' | 'medium' | 'high' }) {
  const styles = {
    low: 'bg-red-100 text-red-700',
    medium: 'bg-yellow-100 text-yellow-700',
    high: 'bg-green-100 text-green-700',
  }
  return (
    <span
      className={`rounded-full px-2.5 py-0.5 text-xs font-semibold capitalize ${styles[level]}`}
    >
      {level} confidence
    </span>
  )
}

function MacroResultCard({ result }: { result: MealResult }) {
  return (
    <div className="mt-8 overflow-hidden rounded-2xl border border-emerald-100 bg-white shadow-sm">
      <div className="border-b border-gray-100 px-6 py-4">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h3 className="text-lg font-semibold text-gray-900">
              {result.name}
            </h3>
            <p className="mt-0.5 text-sm text-gray-500">
              Logged at{' '}
              {new Date(result.createdAt).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </p>
          </div>
          <ConfidenceBadge level={result.confidence} />
        </div>
      </div>

      <div className="grid grid-cols-2 gap-px bg-gray-100 sm:grid-cols-4">
        <MacroCell
          label="Calories"
          value={result.calories}
          unit="kcal"
          highlight
        />
        <MacroCell label="Protein" value={result.protein_g} unit="g" />
        <MacroCell label="Carbs" value={result.carbs_g} unit="g" />
        <MacroCell label="Fat" value={result.fat_g} unit="g" />
      </div>

      {result.portion_notes && (
        <div className="bg-gray-50 px-6 py-4">
          <p className="text-xs font-semibold uppercase tracking-wide text-gray-400">
            Portion reasoning
          </p>
          <p className="mt-1 text-sm text-gray-600">{result.portion_notes}</p>
        </div>
      )}
    </div>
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
    <div className="bg-white px-4 py-5 text-center">
      <div
        className={`text-2xl font-bold tabular-nums ${highlight ? 'text-emerald-600' : 'text-gray-900'}`}
      >
        {Math.round(value)}
      </div>
      <div className="mt-0.5 text-xs text-gray-500">
        {label} ({unit})
      </div>
    </div>
  )
}

function TodayTotals({
  totals,
}: {
  totals: Awaited<ReturnType<typeof getTodayTotals>>
}) {
  return (
    <div className="mb-6 overflow-hidden rounded-2xl border border-gray-200 bg-white shadow-sm">
      <div className="border-b border-gray-100 px-6 py-3">
        <h3 className="text-sm font-semibold text-gray-700">
          Today&apos;s Totals
          <span className="ml-2 text-xs font-normal text-gray-400">
            {totals.mealCount} {totals.mealCount === 1 ? 'meal' : 'meals'}
          </span>
        </h3>
      </div>
      <div className="grid grid-cols-2 gap-px bg-gray-100 sm:grid-cols-4">
        <MacroCell
          label="Calories"
          value={totals.calories}
          unit="kcal"
          highlight
        />
        <MacroCell label="Protein" value={totals.proteinG} unit="g" />
        <MacroCell label="Carbs" value={totals.carbsG} unit="g" />
        <MacroCell label="Fat" value={totals.fatG} unit="g" />
      </div>
    </div>
  )
}
