import { createFileRoute } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { getConnections } from '#/server-functions/get-connections'
import { getStravaAuthUrl } from '#/server-functions/get-strava-auth-url'
import { disconnectProvider } from '#/server-functions/disconnect-provider'
import { syncStrava } from '#/server-functions/sync-strava'
import { addBurn } from '#/server-functions/add-burn'
import { getBurns } from '#/server-functions/get-burns'
import { generateApiToken, getApiTokens, revokeApiToken } from '#/server-functions/api-tokens'
import { Nav } from '#/components/Nav'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Badge } from '#/components/ui/badge'
import { Loader2, RefreshCw, Unplug, Flame, Plus, Key, Trash2, Copy, Check, ChevronDown, Smartphone } from 'lucide-react'
import type { Burn } from '#/db/schema'

export const Route = createFileRoute('/_authenticated/connect')({
  loader: async () => {
    const [connections, burns, apiTokens] = await Promise.all([
      getConnections(),
      getBurns(),
      getApiTokens(),
    ])
    return { connections, burns, apiTokens }
  },
  component: ConnectPage,
})

function ConnectPage() {
  const { connections, burns: initialBurns, apiTokens: initialTokens } = Route.useLoaderData()
  const { user } = Route.useRouteContext()
  const stravaConnection = connections.find((c) => c.provider === 'strava')

  const [isSyncing, setIsSyncing] = useState(false)
  const [isConnecting, setIsConnecting] = useState(false)
  const [isDisconnecting, setIsDisconnecting] = useState(false)
  const [syncResult, setSyncResult] = useState<string | null>(null)
  const [burns, setBurns] = useState<Burn[]>(initialBurns)
  const [error, setError] = useState<string | null>(null)

  // Manual burn form
  const [showBurnForm, setShowBurnForm] = useState(false)
  const [burnName, setBurnName] = useState('')
  const [burnCalories, setBurnCalories] = useState('')
  const [burnDuration, setBurnDuration] = useState('')
  const [isAddingBurn, setIsAddingBurn] = useState(false)

  // API tokens
  const [tokens, setTokens] = useState(initialTokens)
  const [newToken, setNewToken] = useState<string | null>(null)
  const [tokenLabel, setTokenLabel] = useState('')
  const [isGenerating, setIsGenerating] = useState(false)
  const [copiedToken, setCopiedToken] = useState(false)
  const [showGuide, setShowGuide] = useState(false)
  const [origin, setOrigin] = useState('')
  useEffect(() => setOrigin(window.location.origin), [])

  async function handleConnectStrava() {
    setIsConnecting(true)
    setError(null)
    try {
      const redirectUri = `${window.location.origin}/strava-callback`
      const url = await getStravaAuthUrl({ data: { redirectUri } })
      window.location.href = url
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to start Strava connection.')
      setIsConnecting(false)
    }
  }

  async function handleDisconnect() {
    setIsDisconnecting(true)
    setError(null)
    try {
      await disconnectProvider({ data: { provider: 'strava' } })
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
      const result = await syncStrava()
      setSyncResult(`Synced ${result.synced} new ${result.synced === 1 ? 'activity' : 'activities'}`)
      const updated = await getBurns()
      setBurns(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sync failed.')
    } finally {
      setIsSyncing(false)
    }
  }

  async function handleAddBurn(e: React.FormEvent) {
    e.preventDefault()
    const calories = parseInt(burnCalories)
    if (!burnName.trim() || isNaN(calories) || calories <= 0) return

    setIsAddingBurn(true)
    setError(null)
    try {
      const duration = burnDuration ? parseInt(burnDuration) : undefined
      const burn = await addBurn({
        data: {
          activityName: burnName,
          calories,
          durationMinutes: duration,
        },
      })
      setBurns((prev) => [burn, ...prev])
      setBurnName('')
      setBurnCalories('')
      setBurnDuration('')
      setShowBurnForm(false)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to add burn.')
    } finally {
      setIsAddingBurn(false)
    }
  }

  async function handleGenerateToken(e: React.FormEvent) {
    e.preventDefault()
    setIsGenerating(true)
    setError(null)
    try {
      const result = await generateApiToken({ data: { label: tokenLabel || 'Apple Shortcuts' } })
      setNewToken(result.token)
      setTokenLabel('')
      const updated = await getApiTokens()
      setTokens(updated)
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate token.')
    } finally {
      setIsGenerating(false)
    }
  }

  async function handleRevokeToken(tokenId: string) {
    setError(null)
    try {
      await revokeApiToken({ data: { tokenId } })
      setTokens((prev) => prev.filter((t) => t.id !== tokenId))
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to revoke token.')
    }
  }

  async function handleCopyToken() {
    if (!newToken) return
    await navigator.clipboard.writeText(newToken)
    setCopiedToken(true)
    setTimeout(() => setCopiedToken(false), 2000)
  }

  return (
    <div className="min-h-full">
      <Nav user={user} currentPage="connect" />

      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-xl font-semibold">Connections</h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Connect fitness trackers or log burns manually.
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

        {/* Strava Connection */}
        <Card className="mb-4">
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
                <Button
                  size="sm"
                  onClick={handleSync}
                  disabled={isSyncing}
                >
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
              <Button
                size="sm"
                onClick={handleConnectStrava}
                disabled={isConnecting}
              >
                {isConnecting ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : null}
                Connect Strava
              </Button>
            )}
          </CardContent>
        </Card>

        {/* Manual Burn Entry */}
        <Card className="mb-6">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-warning/10">
                  <Flame className="h-5 w-5 text-warning" />
                </div>
                <div>
                  <CardTitle className="text-sm">Manual Entry</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Log burns from any source
                  </p>
                </div>
              </div>
              <Button
                size="sm"
                variant="outline"
                onClick={() => setShowBurnForm(!showBurnForm)}
              >
                <Plus className="mr-1.5 h-3.5 w-3.5" />
                Add Burn
              </Button>
            </div>
          </CardHeader>
          {showBurnForm && (
            <CardContent className="pt-0">
              <form onSubmit={handleAddBurn} className="space-y-3">
                <Input
                  placeholder="Activity name (e.g. Morning Run)"
                  value={burnName}
                  onChange={(e) => setBurnName(e.target.value)}
                />
                <div className="flex gap-3">
                  <Input
                    type="number"
                    placeholder="Calories burned"
                    value={burnCalories}
                    onChange={(e) => setBurnCalories(e.target.value)}
                    min="1"
                  />
                  <Input
                    type="number"
                    placeholder="Duration (min, optional)"
                    value={burnDuration}
                    onChange={(e) => setBurnDuration(e.target.value)}
                    min="1"
                  />
                </div>
                <Button
                  type="submit"
                  size="sm"
                  disabled={isAddingBurn || !burnName.trim() || !burnCalories}
                >
                  {isAddingBurn ? (
                    <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                  ) : null}
                  Log Burn
                </Button>
              </form>
            </CardContent>
          )}
        </Card>

        {/* API Token (Apple Shortcuts / Webhooks) */}
        <Card className="mb-6">
          <CardHeader className="pb-3">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-3">
                <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-info/10">
                  <Key className="h-5 w-5 text-info" />
                </div>
                <div>
                  <CardTitle className="text-sm">API Token</CardTitle>
                  <p className="text-xs text-muted-foreground">
                    Use with Apple Shortcuts, Coros, or any HTTP client
                  </p>
                </div>
              </div>
            </div>
          </CardHeader>
          <CardContent className="space-y-4 pt-0">
            {newToken && (
              <div className="rounded-lg border border-warning/30 bg-warning/5 p-3">
                <p className="mb-2 text-xs font-medium text-warning">
                  Copy this token now — it won't be shown again
                </p>
                <div className="flex items-center gap-2">
                  <code className="flex-1 overflow-x-auto rounded bg-muted px-2 py-1.5 text-xs break-all">
                    {newToken}
                  </code>
                  <Button size="sm" variant="outline" onClick={handleCopyToken}>
                    {copiedToken ? (
                      <Check className="h-3.5 w-3.5 text-success" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </Button>
                </div>
              </div>
            )}

            <form onSubmit={handleGenerateToken} className="flex gap-2">
              <Input
                placeholder="Label (e.g. Apple Shortcuts)"
                value={tokenLabel}
                onChange={(e) => setTokenLabel(e.target.value)}
                className="flex-1"
              />
              <Button type="submit" size="sm" disabled={isGenerating}>
                {isGenerating ? (
                  <Loader2 className="mr-1.5 h-3.5 w-3.5 animate-spin" />
                ) : (
                  <Plus className="mr-1.5 h-3.5 w-3.5" />
                )}
                Generate
              </Button>
            </form>

            {tokens.length > 0 && (
              <div className="divide-y divide-border rounded-lg border">
                {tokens.map((t) => (
                  <div key={t.id} className="flex items-center justify-between px-3 py-2">
                    <div>
                      <p className="text-sm font-medium">{t.label}</p>
                      <p className="text-xs text-muted-foreground">
                        Created {new Date(t.createdAt).toLocaleDateString([], {
                          month: 'short',
                          day: 'numeric',
                        })}
                      </p>
                    </div>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => handleRevokeToken(t.id)}
                      className="h-7 w-7 p-0 text-destructive hover:text-destructive"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </Button>
                  </div>
                ))}
              </div>
            )}

            {/* Apple Shortcuts Guide */}
            <button
              type="button"
              onClick={() => setShowGuide(!showGuide)}
              className="flex w-full items-center gap-2 rounded-lg border border-border px-3 py-2.5 text-left transition-colors hover:bg-muted/50"
            >
              <Smartphone className="h-4 w-4 text-muted-foreground" />
              <span className="flex-1 text-sm font-medium">
                How to set up Apple Shortcuts
              </span>
              <ChevronDown
                className={`h-4 w-4 text-muted-foreground transition-transform ${showGuide ? 'rotate-180' : ''}`}
              />
            </button>

            {showGuide && (
              <div className="space-y-3 rounded-lg border border-border bg-muted/30 p-4 text-sm">
                <p className="text-xs font-medium uppercase tracking-wider text-muted-foreground">
                  Setup Guide
                </p>
                <ol className="list-inside space-y-3 text-muted-foreground">
                  <li>
                    <span className="font-semibold text-foreground">1. Generate a token</span>
                    <span className="ml-1">above and copy it.</span>
                  </li>
                  <li>
                    <span className="font-semibold text-foreground">2. Open Shortcuts</span>
                    <span className="ml-1">on your iPhone and create a new Shortcut.</span>
                  </li>
                  <li>
                    <span className="font-semibold text-foreground">3. Add "Get contents of URL"</span>
                    <span className="ml-1">action and configure:</span>
                    <div className="mt-2 space-y-1.5 rounded bg-card p-2.5 text-xs border border-border">
                      <div><span className="text-muted-foreground">URL:</span> <code className="text-foreground">{origin}/api/burns</code></div>
                      <div><span className="text-muted-foreground">Method:</span> <code className="text-foreground">POST</code></div>
                      <div><span className="text-muted-foreground">Headers:</span></div>
                      <div className="pl-3"><code className="text-foreground">Authorization</code> → <code className="text-foreground">Bearer &lt;your token&gt;</code></div>
                      <div className="pl-3"><code className="text-foreground">Content-Type</code> → <code className="text-foreground">application/json</code></div>
                      <div><span className="text-muted-foreground">Request Body (JSON):</span></div>
                      <div className="pl-3"><code className="text-foreground">activityName</code> → <code className="text-foreground">Apple Watch</code></div>
                      <div className="pl-3"><code className="text-foreground">calories</code> → <span className="italic text-muted-foreground">(see step 4)</span></div>
                    </div>
                  </li>
                  <li>
                    <span className="font-semibold text-foreground">4. For auto calories from Health</span>
                    <span className="ml-1">— add a "Find Health Samples" action BEFORE the URL action:</span>
                    <div className="mt-2 space-y-1.5 rounded bg-card p-2.5 text-xs border border-border">
                      <div><span className="text-muted-foreground">Type:</span> <code className="text-foreground">Active Energy</code></div>
                      <div><span className="text-muted-foreground">Start Date:</span> <code className="text-foreground">Start of Today</code></div>
                      <div><span className="text-muted-foreground">Group By:</span> <code className="text-foreground">Day</code></div>
                    </div>
                    <p className="mt-1.5">Then in the URL action, set <code className="rounded bg-card px-1 py-0.5 text-xs border border-border">calories</code> to the <code className="rounded bg-card px-1 py-0.5 text-xs border border-border">Sum</code> from the Health Samples.</p>
                  </li>
                  <li>
                    <span className="font-semibold text-foreground">5. Optional: automate it</span>
                    <span className="ml-1">— go to Automation tab → "Time of Day" → set to run nightly (e.g. 10 PM) → select your Shortcut.</span>
                  </li>
                </ol>
              </div>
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
