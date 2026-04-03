import { createFileRoute, Link } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { api } from '#/lib/api'
import type { Challenge } from '#/db/schema'
import { Card, CardContent } from '#/components/ui/card'
import { Badge } from '#/components/ui/badge'
import { Loader2, Trophy, Target, Flame, ChevronRight } from 'lucide-react'

type ChallengeListItem = Challenge & {
  joined: boolean
  completed: boolean
}

export const Route = createFileRoute('/_authenticated/challenges')({
  component: ChallengesPage,
})

function ChallengesPage() {
  const [challenges, setChallenges] = useState<ChallengeListItem[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const data = await api.get<ChallengeListItem[]>('/challenges')
        setChallenges(data)
      } catch (err) {
        console.error('Challenges load error:', err)
        setError('Unable to load challenges. Please try again.')
      } finally {
        setLoading(false)
      }
    }
    load()
  }, [])

  const today = new Date().toLocaleDateString('en-CA')
  const active = challenges.filter(
    (c) => c.startDate <= today && c.endDate >= today,
  )
  const upcoming = challenges.filter(
    (c) => c.startDate > today,
  )

  if (loading) {
    return (
      <div className="flex flex-1 items-center justify-center py-20">
        <Loader2 className="h-6 w-6 animate-spin text-primary" />
      </div>
    )
  }

  if (error) {
    return (
      <div className="px-4 py-6">
        <h1 className="text-xl font-semibold mb-6">Challenges</h1>
        <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-4 py-3 text-sm text-destructive">
          {error}
        </div>
      </div>
    )
  }

  if (challenges.length === 0) {
    return (
      <div className="px-4 py-6">
        <h1 className="text-xl font-semibold mb-6">Challenges</h1>
        <div className="flex flex-col items-center justify-center py-16 text-center">
          <Trophy className="h-10 w-10 text-muted-foreground/40 mb-3" />
          <p className="text-sm font-medium text-muted-foreground">
            No challenges available yet
          </p>
          <p className="text-xs text-muted-foreground/60 mt-1">
            Check back soon!
          </p>
        </div>
      </div>
    )
  }

  return (
    <div className="px-4 py-6">
      <h1 className="text-xl font-semibold mb-6">Challenges</h1>

      {active.length > 0 && (
        <section className="mb-6">
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
            Active
          </h2>
          <div className="space-y-3">
            {active.map((c) => (
              <ChallengeCard key={c.id} challenge={c} />
            ))}
          </div>
        </section>
      )}

      {upcoming.length > 0 && (
        <section>
          <h2 className="text-xs font-semibold uppercase tracking-wider text-muted-foreground mb-3">
            Upcoming
          </h2>
          <div className="space-y-3">
            {upcoming.map((c) => (
              <ChallengeCard key={c.id} challenge={c} />
            ))}
          </div>
        </section>
      )}
    </div>
  )
}

const typeIcons: Record<string, typeof Trophy> = {
  logging_streak: Flame,
  protein_target: Target,
}

function ChallengeCard({ challenge }: { challenge: ChallengeListItem }) {
  const Icon = typeIcons[challenge.criteria.type] ?? Trophy
  const startDate = new Date(challenge.startDate + 'T12:00:00Z')
  const endDate = new Date(challenge.endDate + 'T12:00:00Z')
  const dateRange = `${startDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })} – ${endDate.toLocaleDateString('en-US', { month: 'short', day: 'numeric' })}`

  return (
    <Link to="/challenges/$id" params={{ id: challenge.id }}>
      <Card className="transition hover:shadow-md">
        <CardContent className="flex items-center gap-4 p-4">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary/10">
            <Icon className="h-5 w-5 text-primary" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold truncate">{challenge.name}</p>
              {challenge.completed && (
                <Badge variant="success" className="text-[10px] shrink-0">
                  Done
                </Badge>
              )}
              {challenge.joined && !challenge.completed && (
                <Badge variant="secondary" className="text-[10px] shrink-0">
                  Joined
                </Badge>
              )}
            </div>
            <p className="text-xs text-muted-foreground mt-0.5">{dateRange}</p>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-muted-foreground/40" />
        </CardContent>
      </Card>
    </Link>
  )
}
