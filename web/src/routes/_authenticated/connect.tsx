import { createFileRoute } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { api } from '#/lib/api'
import { Nav } from '#/components/Nav'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Badge } from '#/components/ui/badge'
import { Loader2, RefreshCw, Unplug, Footprints } from 'lucide-react'
import type { Burn } from '#/db/schema'

type ConnectionInfo = {
  id: string
  provider: string
  athleteId: string
  lastSyncedAt: string | null
}

type DailyStepsInfo = { steps: number; calories: number } | null

export const Route = createFileRoute('/_authenticated/connect')({
  component: ConnectPage,
})

function ConnectPage() {
  const [connections, setConnections] = useState<ConnectionInfo[]>([])
  const [burns, setBurns] = useState<Burn[]>([])
  const [dailySteps, setDailySteps] = useState<DailyStepsInfo>(null)
  const [loading, setLoading] = useState(true)

  const stravaConnection = connections.find((c) => c.provider === 'strava')

  const [isSyncing, setIsSyncing] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [syncResult, setSyncResult] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)

  // Steps
  const [steps, setSteps] = useState('')
  const [isSavingSteps, setIsSavingSteps] = useState(false)
  const [stepsResult, setStepsResult] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const [c, b, s] = await Promise.all([
          api.get<ConnectionInfo[]>('/connections'),
          api.get<Burn[]>('/burns'),
          api.get<DailyStepsInfo>('/settings/steps'),
        ])
        setConnections(c)
        setBurns(b)
        setDailySteps(s)
        if (s?.steps) setSteps(s.steps.toString())
      } catch {
        // Show empty state
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  async function handleConnectStrava() {
    setIsConnecting(true)
    setError(null)
    try {
      const redirectUri = `${window.location.origin}/strava-callback`
      const result = await api.post<{ url: string }>('/strava/auth-url', { redirectUri })
      window.location.href = result.url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Strava connection.')
      setIsConnecting(false)
    }
  }

  async function handleDisconnect() {
    setIsDisconnecting(true)
    setError(null)
    try {
      await api.post('/connections/strava/disconnect')
      window.location.reload()
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to disconnect.')
      setIsDisconnecting(false)
    }
  }

  async function handleSync() {
    setIsSyncing(true)
    setError(null)
    setSyncResult(null)
    try {
      const result = await api.post<{ synced: number }>('/strava/sync')
      setSyncResult(`Synced ${result.synced} new ${result.synced === 1 ? 'activity' : 'activities'}`)
      const updated = await api.get<Burn[]>('/burns')
      setBurns(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.')
    } finally {
      setIsSyncing(false)
    }
  }

  async function handleSaveSteps(e: React.FormEvent) {
    e.preventDefault()
    const count = parseInt(steps)
    if (isNaN(count) || count < 0) return

    setIsSavingSteps(true)
    setError(null)
    setStepsResult(null)
    try {
      const result = await api.post<{ steps: number; calories: number }>('/settings/steps', { steps: count })
      setStepsResult(`Saved: ${count.toLocaleString()} steps/day → ${result.calories.toLocaleString()} kcal/day baseline`)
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
            Track calorie burn from steps or Strava.
          </p>
        </div>

        {error && (
          <div className="mb-4 rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        )}

        {syncResult && (
          <div className="mb-4 rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
            {syncResult}
          </div>
        )}

        {stepsResult && (
          <div className="mb-4 rounded-lg border border-success/20 bg-success/10 px-4 py-3 text-sm text-success">
            {stepsResult}
          </div>
        )}

        {/* Daily Steps */}
        <Card className="mb-4">
          <CardHeader className="pb-3">
            <div className="flex items-center gap-3">
              <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-primary/10">
                <Footprints className="h-5 w-5 text-primary" />
              </div>
              <div>
                <CardTitle className="text-sm">Daily Steps</CardTitle>
                <p className="text-xs text-muted-foreground">
                  Estimates total daily burn (BMR + activity) · applies to all days
                </p>
              </div>
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            <form onSubmit={handleSaveSteps} className="flex gap-2">
              <Input
                type="number"
                placeholder={dailySteps ? `${dailySteps.steps.toLocaleString()} steps today` : "Enter today's steps"}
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
            {dailySteps && !stepsResult && (
              <p className="mt-2 text-xs text-muted-foreground">
                Current: {dailySteps.steps.toLocaleString()} steps/day → {dailySteps.calories.toLocaleString()} kcal/day
              </p>
            )}
          </CardContent>
        </Card>

        {/* Strava Connection */}
        <Card className="mb-6">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-[#FC4C02]/10">
                  <span className="text-lg font-bold text-[#FC4C02]">S</span>
                </div>
                <div>
                  <CardTitle className="text-sm">Strava</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Sync activities and calorie burns
                  </p>
                </div>
              </div>
              {stravaConnection ? (
                <Badge variant="success">Connected</Badge>
              ) : (
                <Badge variant="secondary">Not connected</Badge>
              )}
            </div>
          </CardHeader>
          <CardContent className="pt-0">
            {stravaConnection ? (
              <div className="flex items-center gap-2">
                <Button size="sm" onClick={handleSync} disabled={isSyncing}>
                  {isSyncing ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <RefreshCw className="mr-1.5 h-3.5 w-3.5" />
                  )}
                  {isSyncing ? 'Syncing...' : 'Sync Now'}
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={handleDisconnect}
                  disabled={isDisconnecting}
                  className="text-destructive hover:text-destructive"
                >
                  <Unplug className="mr-1.5 h-3.5 w-3.5" />
                  Disconnect
                </Button>
                {stravaConnection.lastSyncedAt && (
                  <span className="text-xs text-muted-foreground">
                    Last synced {new Date(stravaConnection.lastSyncedAt).toLocaleString([], {
                      month: 'short',
                      day: 'numeric',
                      hour: '2-digit',
                      minute: '2-digit',
                    })}
                  </span>
                )}
              </div>
            ) : (
              <Button size="sm" onClick={handleConnectStrava} disabled={isConnecting}>
                {isConnecting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : null}
                Connect Strava
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Burns History */}
        {burns.length > 0 && (
          <>
            <h2 className="mb-3 text-sm font-medium">Recent Burns</h2>
            <Card>
              <CardContent className="divide-y divide-border p-0">
                {burns.map((burn) => (
                  <div
                    key={burn.id}
                    className="flex items-center justify-between px-4 py-3"
                  >
                    <div>
                      <p className="text-sm font-medium">{burn.activityName}</p>
                      <div className="flex items-center gap-2 text-xs text-muted-foreground">
                        <Badge
                          variant={burn.source === 'strava' ? 'default' : 'secondary'}
                          className="text-[10px]"
                        >
                          {burn.source}
                        </Badge>
                        {burn.durationMinutes && (
                          <span>{burn.durationMinutes} min</span>
                        )}
                        <span>
                          {new Date(burn.createdAt).toLocaleDateString([], {
                            month: 'short',
                            day: 'numeric',
                          })}
                        </span>
                      </div>
                    </div>
                    <span className="text-sm font-semibold tabular-nums text-warning">
                      -{Math.round(burn.calories)} kcal
                    </span>
                  </div>
                ))}
              </CardContent>
            </Card>
          </>
        )}
      </main>
    </div>
  )
}
