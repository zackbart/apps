import { createFileRoute } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { api } from '#/lib/api'
import { Nav } from '#/components/Nav'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Loader2, Footprints, Heart } from 'lucide-react'

type StepsInfo = {
  steps: number
  calories: number
  budgetSource: 'manual' | 'healthkit'
  todayBudget: number | null
} | null

export const Route = createFileRoute('/_authenticated/connect')({
  component: ConnectPage,
})

function ConnectPage() {
  const [settings, setSettings] = useState<StepsInfo>(null)
  const [loading, setLoading] = useState(true)

  const [error, setError] = useState<string | null>(null)

  // Steps
  const [steps, setSteps] = useState('')
  const [isSavingSteps, setIsSavingSteps] = useState(false)
  const [stepsResult, setStepsResult] = useState<string | null>(null)

  const isHealthKit = settings?.budgetSource === 'healthkit'

  useEffect(() => {
    async function load() {
      try {
        const s = await api.get<StepsInfo>('/settings/steps')
        setSettings(s)
        if (s?.steps) setSteps(s.steps.toString())
      } catch {
        // Show empty state
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  async function handleSaveSteps(e: React.FormEvent) {
    e.preventDefault()
    const count = parseInt(steps)
    if (isNaN(count) || count < 0) return

    setIsSavingSteps(true)
    setError(null)
    setStepsResult(null)
    try {
      const result = await api.post<{ steps: number; calories: number }>('/settings/steps', { steps: count })
      setStepsResult(`Saved: ${count.toLocaleString()} steps/day → ${result.calories.toLocaleString()} kcal/day budget`)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to save steps.')
    } finally {
      setIsSavingSteps(false)
    }
  }

  if (loading) {
    return (
      <div className="min-h-full">
        <Nav currentPage="connect" />
        <main className="mx-auto max-w-2xl px-4 py-8">
          <div className="flex justify-center py-12">
            <div className="h-6 w-6 animate-spin rounded-full border-2 border-primary border-t-transparent" />
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="min-h-full">
      <Nav currentPage="connect" />

      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-xl font-semibold">Activity</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Manage your calorie budget.
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {stepsResult && (
          <div className="mb-4 rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
            {stepsResult}
          </div>
        )}

        {isHealthKit ? (
          <Card className="mb-4">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-red-500/10">
                  <Heart className="h-5 w-5 text-red-500" />
                </div>
                <div>
                  <CardTitle className="text-sm">Calorie Budget</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Powered by Apple Health
                  </p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-0 space-y-3">
              {settings?.todayBudget ? (
                <div className="flex items-baseline gap-2">
                  <span className="text-2xl font-bold tabular-nums text-primary">
                    {settings.todayBudget.toLocaleString()}
                  </span>
                  <span className="text-sm text-muted-foreground">kcal budget today</span>
                </div>
              ) : (
                <p className="text-sm text-muted-foreground">
                  Open the Eater iOS app to sync today's budget from Apple Health.
                </p>
              )}
              <p className="text-xs text-muted-foreground/70">
                Your budget is calculated automatically from real activity data on your iPhone or Apple Watch.
              </p>
            </CardContent>
          </Card>
        ) : (
          <Card className="mb-4">
            <CardHeader className="pb-3">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
                  <Footprints className="h-5 w-5 text-primary" />
                </div>
                <div>
                  <CardTitle className="text-sm">Calorie Budget</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Enter your average daily steps to estimate your total daily burn
                  </p>
                </div>
              </div>
            </CardHeader>
            <CardContent className="pt-0 space-y-3">
              <form onSubmit={handleSaveSteps} className="flex gap-2">
                <Input
                  type="number"
                  placeholder={settings ? `${settings.steps.toLocaleString()} steps/day` : "Average steps per day"}
                  value={steps}
                  onChange={(e) => setSteps(e.target.value)}
                  min="0"
                  max="200000"
                  className="flex-1"
                />
                <Button type="submit" size="sm" disabled={isSavingSteps || !steps}>
                  {isSavingSteps ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Save
                </Button>
              </form>
              {settings && !stepsResult && settings.steps > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Current: {settings.steps.toLocaleString()} steps/day → {settings.calories.toLocaleString()} kcal/day budget
                </p>
              )}
              <p className="text-xs text-muted-foreground/70">
                Connect Apple Health on the iOS app for automatic budget tracking.
              </p>
            </CardContent>
          </Card>
        )}
      </main>
    </div>
  )
}
