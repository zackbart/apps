import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { signOut, getAuth } from 'firebase/auth'
import { api } from '#/lib/api'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Avatar, AvatarImage, AvatarFallback } from '#/components/ui/avatar'
import { Loader2, LogOut, Check, Footprints, Heart, Target } from 'lucide-react'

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

type ProfileData = {
  displayName: string | null
  budgetSource: string
  macroGoals: MacroGoals
}

type StepsInfo = {
  steps: number
  calories: number
  budgetSource: 'manual' | 'healthkit'
  todayBudget: number | null
} | null

export const Route = createFileRoute('/_authenticated/profile')({
  component: SettingsPage,
})

function SettingsPage() {
  const navigate = useNavigate()
  const user = getAuth().currentUser

  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Budget/steps state
  const [stepsSettings, setStepsSettings] = useState<StepsInfo>(null)
  const [steps, setSteps] = useState('')
  const [isSavingSteps, setIsSavingSteps] = useState(false)
  const [stepsResult, setStepsResult] = useState<string | null>(null)
  const [stepsError, setStepsError] = useState<string | null>(null)

  // Macro goals state
  const [goalMode, setGoalMode] = useState<MacroGoalMode>('none')
  const [proteinGoal, setProteinGoal] = useState('')
  const [carbsGoal, setCarbsGoal] = useState('')
  const [fatGoal, setFatGoal] = useState('')
  const [proteinRatio, setProteinRatio] = useState('')
  const [carbsRatio, setCarbsRatio] = useState('')
  const [fatRatio, setFatRatio] = useState('')
  const [isSavingMacros, setIsSavingMacros] = useState(false)
  const [macrosSaved, setMacrosSaved] = useState(false)
  const [macrosError, setMacrosError] = useState<string | null>(null)

  const isHealthKit = stepsSettings?.budgetSource === 'healthkit'

  useEffect(() => {
    async function load() {
      try {
        const [p, s] = await Promise.all([
          api.get<ProfileData>('/profile').catch(() => null),
          api.get<StepsInfo>('/settings/steps').catch(() => null),
        ])
        setName(p?.displayName ?? user?.displayName ?? '')
        setStepsSettings(s)
        if (s?.steps) setSteps(s.steps.toString())
        if (p?.macroGoals) {
          setGoalMode(p.macroGoals.mode ?? 'none')
          if (p.macroGoals.proteinG != null) setProteinGoal(p.macroGoals.proteinG.toString())
          if (p.macroGoals.carbsG != null) setCarbsGoal(p.macroGoals.carbsG.toString())
          if (p.macroGoals.fatG != null) setFatGoal(p.macroGoals.fatG.toString())
          if (p.macroGoals.proteinRatio != null) setProteinRatio(p.macroGoals.proteinRatio.toString())
          if (p.macroGoals.carbsRatio != null) setCarbsRatio(p.macroGoals.carbsRatio.toString())
          if (p.macroGoals.fatRatio != null) setFatRatio(p.macroGoals.fatRatio.toString())
        }
      } catch {
        setName(user?.displayName ?? '')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  async function handleSaveName(e: React.FormEvent) {
    e.preventDefault()
    if (!name.trim()) return

    setIsSaving(true)
    setError(null)
    setSaved(false)
    try {
      await api.post('/profile', { displayName: name.trim() })
      setSaved(true)
      setTimeout(() => setSaved(false), 2000)
    } catch (err) {
      console.error('Profile save error:', err)
      setError('Unable to save your profile. Please try again.')
    } finally {
      setIsSaving(false)
    }
  }

  async function handleSaveSteps(e: React.FormEvent) {
    e.preventDefault()
    const count = parseInt(steps)
    if (isNaN(count) || count < 0) return

    setIsSavingSteps(true)
    setStepsError(null)
    setStepsResult(null)
    try {
      const result = await api.post<{ steps: number; calories: number }>('/settings/steps', { steps: count })
      setStepsResult(`Saved: ${count.toLocaleString()} steps/day → ${result.calories.toLocaleString()} kcal/day budget`)
    } catch (err) {
      console.error('Steps save error:', err)
      setStepsError('Unable to save your step goal. Please try again.')
    } finally {
      setIsSavingSteps(false)
    }
  }

  async function handleSaveMacros(e: React.FormEvent) {
    e.preventDefault()
    setIsSavingMacros(true)
    setMacrosError(null)
    setMacrosSaved(false)
    try {
      const goals: MacroGoals = {
        mode: goalMode,
        proteinG: goalMode === 'grams' && proteinGoal.trim() !== '' ? parseInt(proteinGoal) : null,
        carbsG: goalMode === 'grams' && carbsGoal.trim() !== '' ? parseInt(carbsGoal) : null,
        fatG: goalMode === 'grams' && fatGoal.trim() !== '' ? parseInt(fatGoal) : null,
        proteinRatio: goalMode === 'ratios' && proteinRatio.trim() !== '' ? parseInt(proteinRatio) : null,
        carbsRatio: goalMode === 'ratios' && carbsRatio.trim() !== '' ? parseInt(carbsRatio) : null,
        fatRatio: goalMode === 'ratios' && fatRatio.trim() !== '' ? parseInt(fatRatio) : null,
      }
      await api.post('/profile', { macroGoals: goals })
      setMacrosSaved(true)
      setTimeout(() => setMacrosSaved(false), 2000)
    } catch (err) {
      console.error('Macro goals save error:', err)
      setMacrosError('Unable to save your macro goals. Please try again.')
    } finally {
      setIsSavingMacros(false)
    }
  }

  async function handleSignOut() {
    await signOut(getAuth())
    navigate({ to: '/login' })
  }

  const ratioTotal =
    (proteinRatio.trim() !== '' ? parseInt(proteinRatio) : 0) +
    (carbsRatio.trim() !== '' ? parseInt(carbsRatio) : 0) +
    (fatRatio.trim() !== '' ? parseInt(fatRatio) : 0)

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
        <h1 className="text-xl font-semibold">Settings</h1>
      </div>

      {error && (
        <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      )}

      {/* User info */}
      <Card className="mb-4">
        <CardContent className="p-5">
          <div className="flex items-center gap-4">
            <Avatar className="h-14 w-14">
              {user?.photoURL && (
                <AvatarImage
                  src={user.photoURL}
                  alt={user.displayName ?? 'User'}
                  referrerPolicy="no-referrer"
                />
              )}
              <AvatarFallback className="text-lg">
                {user?.displayName?.[0]?.toUpperCase() ?? 'U'}
              </AvatarFallback>
            </Avatar>
            <div>
              <p className="font-semibold">{name || user?.displayName || 'User'}</p>
              <p className="text-sm text-muted-foreground">{user?.email}</p>
            </div>
          </div>
        </CardContent>
      </Card>

      {/* Display name */}
      <Card className="mb-4">
        <CardHeader className="pb-3">
          <CardTitle className="text-sm">Display Name</CardTitle>
        </CardHeader>
        <CardContent className="pt-0">
          <form onSubmit={handleSaveName} className="flex gap-2">
            <Input
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="Your name"
              className="flex-1"
            />
            <Button type="submit" size="sm" disabled={isSaving || !name.trim()}>
              {isSaving ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : saved ? (
                <Check className="h-3.5 w-3.5" />
              ) : (
                'Save'
              )}
            </Button>
          </form>
        </CardContent>
      </Card>

      {/* Calorie Budget */}
      {stepsError && (
        <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {stepsError}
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
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[oklch(0.6_0.18_25)]/10">
                <Heart className="h-5 w-5 text-[oklch(0.6_0.18_25)]" />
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
            {stepsSettings?.todayBudget ? (
              <div className="flex items-baseline gap-2">
                <span className="text-2xl font-bold tabular-nums text-primary">
                  {stepsSettings.todayBudget.toLocaleString()}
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
                placeholder={stepsSettings ? `${stepsSettings.steps.toLocaleString()} steps/day` : "Average steps per day"}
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
            {stepsSettings && !stepsResult && stepsSettings.steps > 0 && (
              <p className="mt-2 text-xs text-muted-foreground">
                Current: {stepsSettings.steps.toLocaleString()} steps/day → {stepsSettings.calories.toLocaleString()} kcal/day budget
              </p>
            )}
            <p className="text-xs text-muted-foreground/70">
              Connect Apple Health on the iOS app for automatic budget tracking.
            </p>
          </CardContent>
        </Card>
      )}

      {/* Macro Goals */}
      <Card className="mb-4">
        <CardHeader className="pb-3">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[var(--color-protein)]/10">
              <Target className="h-5 w-5 text-[var(--color-protein)]" />
            </div>
            <div>
              <CardTitle className="text-sm">Macro Goals</CardTitle>
              <p className="text-xs text-muted-foreground">
                Set daily targets for protein, carbs, and fat
              </p>
            </div>
          </div>
        </CardHeader>
        <CardContent className="pt-0 space-y-3">
          {macrosError && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-xs text-destructive">
              {macrosError}
            </div>
          )}

          {/* Mode selector */}
          <div className="flex rounded-lg overflow-hidden border border-border">
            {(['none', 'ratios', 'grams'] as MacroGoalMode[]).map((mode) => (
              <button
                key={mode}
                type="button"
                onClick={() => setGoalMode(mode)}
                className={`flex-1 py-2 text-xs font-semibold capitalize transition ${
                  goalMode === mode
                    ? 'bg-primary text-primary-foreground'
                    : 'bg-muted text-foreground hover:bg-muted/80'
                }`}
              >
                {mode}
              </button>
            ))}
          </div>

          {goalMode === 'none' && (
            <p className="text-sm text-muted-foreground text-center py-2">
              Macro goal tracking is off
            </p>
          )}

          {goalMode === 'ratios' && (
            <form onSubmit={handleSaveMacros} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--color-protein)]">
                    Protein %
                  </label>
                  <div className="relative">
                    <Input
                      type="number"
                      placeholder="—"
                      value={proteinRatio}
                      onChange={(e) => setProteinRatio(e.target.value)}
                      min="0"
                      max="100"
                      className="text-center tabular-nums pr-6"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">%</span>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--color-carbs)]">
                    Carbs %
                  </label>
                  <div className="relative">
                    <Input
                      type="number"
                      placeholder="—"
                      value={carbsRatio}
                      onChange={(e) => setCarbsRatio(e.target.value)}
                      min="0"
                      max="100"
                      className="text-center tabular-nums pr-6"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">%</span>
                  </div>
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--color-fat)]">
                    Fat %
                  </label>
                  <div className="relative">
                    <Input
                      type="number"
                      placeholder="—"
                      value={fatRatio}
                      onChange={(e) => setFatRatio(e.target.value)}
                      min="0"
                      max="100"
                      className="text-center tabular-nums pr-6"
                    />
                    <span className="absolute right-2 top-1/2 -translate-y-1/2 text-xs text-muted-foreground pointer-events-none">%</span>
                  </div>
                </div>
              </div>
              <p className={`text-xs text-center tabular-nums ${ratioTotal === 100 ? 'text-primary font-semibold' : 'text-muted-foreground'}`}>
                Total: {ratioTotal}%
              </p>
              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={isSavingMacros}
              >
                {isSavingMacros ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : macrosSaved ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Saved
                  </>
                ) : (
                  'Save Goals'
                )}
              </Button>
              <p className="text-xs text-muted-foreground/70">
                Set the percentage of your calorie budget for each macro. Goals are computed from your daily budget.
              </p>
            </form>
          )}

          {goalMode === 'grams' && (
            <form onSubmit={handleSaveMacros} className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--color-protein)]">
                    Protein (g)
                  </label>
                  <Input
                    type="number"
                    placeholder="—"
                    value={proteinGoal}
                    onChange={(e) => setProteinGoal(e.target.value)}
                    min="0"
                    max="1000"
                    className="text-center tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--color-carbs)]">
                    Carbs (g)
                  </label>
                  <Input
                    type="number"
                    placeholder="—"
                    value={carbsGoal}
                    onChange={(e) => setCarbsGoal(e.target.value)}
                    min="0"
                    max="2000"
                    className="text-center tabular-nums"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-[11px] font-semibold text-[var(--color-fat)]">
                    Fat (g)
                  </label>
                  <Input
                    type="number"
                    placeholder="—"
                    value={fatGoal}
                    onChange={(e) => setFatGoal(e.target.value)}
                    min="0"
                    max="1000"
                    className="text-center tabular-nums"
                  />
                </div>
              </div>
              <Button
                type="submit"
                size="sm"
                className="w-full"
                disabled={isSavingMacros}
              >
                {isSavingMacros ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin" />
                ) : macrosSaved ? (
                  <>
                    <Check className="h-3.5 w-3.5" />
                    Saved
                  </>
                ) : (
                  'Save Goals'
                )}
              </Button>
              <p className="text-xs text-muted-foreground/70">
                Leave a field empty to skip tracking that macro. Goals are shown on the home page.
              </p>
            </form>
          )}
        </CardContent>
      </Card>

      {/* Sign out */}
      <Button
        variant="outline"
        className="w-full text-destructive hover:text-destructive hover:bg-destructive/5"
        onClick={handleSignOut}
      >
        <LogOut className="mr-2 h-4 w-4" />
        Sign Out
      </Button>
    </div>
  )
}
