import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { signOut, getAuth } from 'firebase/auth'
import { api } from '#/lib/api'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Avatar, AvatarImage, AvatarFallback } from '#/components/ui/avatar'
import { Loader2, LogOut, Check, Footprints, Heart } from 'lucide-react'

type ProfileData = {
  displayName: string | null
  budgetSource: string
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
      setError(err instanceof Error ? err.message : 'Failed to save.')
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
      setStepsError(err instanceof Error ? err.message : 'Failed to save steps.')
    } finally {
      setIsSavingSteps(false)
    }
  }

  async function handleSignOut() {
    await signOut(getAuth())
    navigate({ to: '/login' })
  }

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
