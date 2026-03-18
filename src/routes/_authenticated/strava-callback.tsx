import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import { handleStravaCallback } from '#/server-functions/handle-strava-callback'
import { Card, CardContent } from '#/components/ui/card'
import { Loader2 } from 'lucide-react'

export const Route = createFileRoute('/_authenticated/strava-callback')({
  component: StravaCallbackPage,
})

function StravaCallbackPage() {
  const navigate = useNavigate()
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('code')
    const state = params.get('state')
    const stravaError = params.get('error')

    if (stravaError) {
      setError('Strava authorization was denied.')
      return
    }

    if (!code || !state) {
      setError('Missing authorization code or state.')
      return
    }

    handleStravaCallback({ data: { code, state } })
      .then(() => {
        navigate({ to: '/connect', search: { connected: 'strava' } })
      })
      .catch((err) => {
        setError(err instanceof Error ? err.message : 'Failed to connect Strava.')
      })
  }, [navigate])

  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <Card className="w-full max-w-sm">
        <CardContent className="flex flex-col items-center py-8">
          {error ? (
            <>
              <p className="text-sm text-destructive">{error}</p>
              <button
                onClick={() => navigate({ to: '/connect' })}
                className="mt-4 text-sm font-medium text-primary hover:underline"
              >
                Back to Connections
              </button>
            </>
          ) : (
            <>
              <Loader2 className="mb-3 h-6 w-6 animate-spin text-primary" />
              <p className="text-sm text-muted-foreground">
                Connecting Strava...
              </p>
            </>
          )}
        </CardContent>
      </Card>
    </div>
  )
}
