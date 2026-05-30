import { createFileRoute, Link } from '@tanstack/react-router'
import { useState, useEffect, useCallback } from 'react'
import { api } from '#/lib/api'
import type { ChallengeProgress } from '#/db/schema'
import { Card, CardContent } from '#/components/ui/card'
import { Button } from '#/components/ui/button'
import { Badge } from '#/components/ui/badge'
import { Loader2, ChevronLeft, Trophy, Target, Flame, Check } from 'lucide-react'

export const Route = createFileRoute('/_authenticated/challenges/$id')({
  component: ChallengeDetailPage,
})

function ChallengeDetailPage() {
  const { id } = Route.useParams()
  const [data, setData] = useState<ChallengeProgress | null>(null)
  const [loading, setLoading] = useState(true)
  const [joining, setJoining] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      setError(null)
      const result = await api.get<ChallengeProgress>(`/challenges/${id}/progress`)
      setData(result)
    } catch (err) {
      console.error('Challenge load error:', err)
      setError('Unable to load this challenge. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [id])

  useEffect(() => {
    load()
  }, [load])

  async function handleJoin() {
    setJoining(true)
    setError(null)
    try {
      await api.post(`/challenges/${id}/join`, {})
      await load()
    } catch (err) {
      console.error('Challenge join error:', err)
      setError('Unable to join this challenge. Please try again.')
    } finally {
      setJoining(false)
    }
  }

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    )
  }

  if (!data) {
    return (
      <div className="px-4 py-6">
        <Link to="/challenges" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition mb-4">
          <ChevronLeft className="h-4 w-4" />
          Back
        </Link>
        {error ? (
          <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
            {error}
          </div>
        ) : (
          <p className="text-sm text-muted-foreground">Challenge not found.</p>
        )}
      </div>
    )
  }

  const { challenge, joined, completed, progress } = data
  const Icon = challenge.criteria.type === 'logging_streak' ? Flame
    : challenge.criteria.type === 'protein_target' ? Target
    : Trophy

  const startDate = new Date(challenge.startDate + 'T12:00:00Z')
  const endDate = new Date(challenge.endDate + 'T12:00:00Z')
  const dateRange = `${startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' })}`

  const today = new Date().toLocaleDateString('en-CA')
  const hasEnded = challenge.endDate < today
  const hasStarted = challenge.startDate <= today

  return (
    <div className="px-4 py-6">
      <Link to="/challenges" className="inline-flex items-center gap-1 text-sm text-muted-foreground hover:text-foreground transition mb-4">
        <ChevronLeft className="h-4 w-4" />
        Back
      </Link>

      {/* Header */}
      <div className="flex items-start gap-4 mb-6">
        <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary/10">
          <Icon className="h-6 w-6 text-primary" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-semibold">{challenge.name}</h1>
            {completed && (
              <Badge variant="success" className="text-[10px]">
                <Check className="mr-0.5 h-3 w-3" />
                Complete
              </Badge>
            )}
          </div>
          <p className="text-xs text-muted-foreground mt-0.5">{dateRange}</p>
        </div>
      </div>

      <p className="text-sm text-muted-foreground mb-6">{challenge.description}</p>

      {error && (
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive mb-4">
          {error}
        </div>
      )}

      {/* Join / Status */}
      {!joined && !hasEnded && (
        <Button onClick={handleJoin} disabled={joining} className="w-full mb-6">
          {joining ? (
            <>
              <Loader2 className="h-4 w-4 animate-spin" />
              Joining...
            </>
          ) : (
            'Join Challenge'
          )}
        </Button>
      )}

      {!joined && hasEnded && (
        <Card className="mb-6">
          <CardContent className="p-4 text-center">
            <p className="text-sm text-muted-foreground">This challenge has ended</p>
          </CardContent>
        </Card>
      )}

      {/* Progress */}
      {joined && progress && (
        <>
          {/* Progress bar */}
          <Card className="mb-4">
            <CardContent className="p-4">
              <div className="flex items-baseline justify-between mb-2">
                <span className="text-sm font-semibold">Progress</span>
                <span className="text-xs tabular-nums text-muted-foreground">
                  <span className="font-bold text-primary">{progress.qualifyingDays}</span>
                  <span className="opacity-60"> / {progress.targetDays} days</span>
                </span>
              </div>
              <div className="h-2.5 overflow-hidden rounded-full bg-muted">
                <div
                  className="h-full rounded-full bg-primary transition-all duration-500 ease-out"
                  style={{
                    width: `${progress.targetDays > 0 ? Math.min((progress.qualifyingDays / progress.targetDays) * 100, 100) : 0}%`,
                  }}
                />
              </div>
              {!hasEnded && !completed && (
                <p className="text-[11px] text-muted-foreground mt-2">
                  {Math.max(0, progress.targetDays - progress.qualifyingDays)} more day{Math.max(0, progress.targetDays - progress.qualifyingDays) !== 1 ? 's' : ''} to go
                </p>
              )}
            </CardContent>
          </Card>

          {/* Day grid */}
          {hasStarted && (
            <Card>
              <CardContent className="p-4">
                <p className="text-sm font-semibold mb-3">Daily Progress</p>
                <div className="grid grid-cols-7 gap-1.5">
                  {progress.details.map((day) => (
                    <div
                      key={day.date}
                      title={`${day.date}: ${day.met ? 'Met' : 'Not met'}`}
                      className={`flex h-9 items-center justify-center rounded-lg text-[10px] font-semibold tabular-nums transition ${
                        day.met
                          ? 'bg-primary/15 text-primary'
                          : 'bg-muted text-muted-foreground/40'
                      }`}
                    >
                      {new Date(day.date + 'T12:00:00Z').getDate()}
                    </div>
                  ))}
                </div>
                <div className="flex items-center gap-4 mt-3">
                  <div className="flex items-center gap-1.5">
                    <div className="h-3 w-3 rounded bg-primary/15" />
                    <span className="text-[10px] text-muted-foreground">Met</span>
                  </div>
                  <div className="flex items-center gap-1.5">
                    <div className="h-3 w-3 rounded bg-muted" />
                    <span className="text-[10px] text-muted-foreground">Not met</span>
                  </div>
                </div>
              </CardContent>
            </Card>
          )}
        </>
      )}
    </div>
  )
}
