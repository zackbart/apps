import { createFileRoute, useSearch } from '@tanstack/react-router'
import { useEffect, useState } from 'react'
import {
  GoogleAuthProvider,
  getAuth,
  onAuthStateChanged,
  signInWithPopup,
  type User,
} from 'firebase/auth'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Loader2 } from 'lucide-react'

type AuthRequestInfo = {
  id: string
  clientId: string
  clientName: string
  scopes: string[]
  redirectUri: string
}

function safeRedirectHost(uri: string | undefined): string | null {
  if (!uri) return null
  try {
    // new URL(...).host normalises IDNs to Punycode, so claude.аі (Cyrillic)
    // renders as claude.xn--... — the user can spot the homograph spoof.
    return new URL(uri).host
  } catch {
    return null
  }
}

type ConsentSearch = {
  req?: string
  client_name?: string
}

export const Route = createFileRoute('/oauth/consent')({
  validateSearch: (search: Record<string, unknown>): ConsentSearch => ({
    req: typeof search.req === 'string' ? search.req : undefined,
    client_name: typeof search.client_name === 'string' ? search.client_name : undefined,
  }),
  component: ConsentPage,
})

const MCP_BASE = (import.meta.env.VITE_MCP_BASE_URL ?? 'http://localhost:3002').replace(/\/$/, '')

function scopeLabel(scope: string): string {
  if (scope === 'read') return 'Read your meals, calories, macros, and goals'
  if (scope === 'write') return 'Create and manage your planned workouts'
  return scope
}

function ConsentPage() {
  const { req, client_name } = useSearch({ from: '/oauth/consent' })
  const [loading, setLoading] = useState(true)
  const [info, setInfo] = useState<AuthRequestInfo | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [user, setUser] = useState<User | null>(null)
  const [submitting, setSubmitting] = useState<'allow' | 'deny' | null>(null)

  useEffect(() => {
    return onAuthStateChanged(getAuth(), (u) => setUser(u))
  }, [])

  useEffect(() => {
    if (!req) {
      setError('Missing authorization request id.')
      setLoading(false)
      return
    }
    fetch(`${MCP_BASE}/oauth/auth-request/${encodeURIComponent(req)}`)
      .then(async (res) => {
        if (!res.ok) {
          const body = await res.json().catch(() => ({}))
          throw new Error(
            body?.error === 'invalid_or_expired_request'
              ? 'This authorization request has expired or is invalid. Start again from Claude.'
              : `Could not load request (${res.status})`,
          )
        }
        return res.json() as Promise<AuthRequestInfo>
      })
      .then(setInfo)
      .catch((err) => setError(err instanceof Error ? err.message : 'Failed to load request'))
      .finally(() => setLoading(false))
  }, [req])

  async function signIn() {
    try {
      await signInWithPopup(getAuth(), new GoogleAuthProvider())
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Sign-in failed')
    }
  }

  async function decide(action: 'allow' | 'deny') {
    if (!req) return
    setSubmitting(action)
    setError(null)
    try {
      const idToken = action === 'allow' ? await getAuth().currentUser?.getIdToken() : null
      const res = await fetch(
        `${MCP_BASE}/oauth/${action === 'allow' ? 'approve' : 'deny'}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ req, ...(idToken ? { idToken } : {}) }),
        },
      )
      if (!res.ok) {
        const body = (await res.json().catch(() => ({}))) as { error?: string; error_description?: string }
        throw new Error(body.error_description ?? body.error ?? `Request failed (${res.status})`)
      }
      const body = (await res.json()) as { redirectUrl: string }
      window.location.href = body.redirectUrl
    } catch (err) {
      setSubmitting(null)
      setError(err instanceof Error ? err.message : 'Something went wrong')
    }
  }

  const clientName = info?.clientName ?? client_name ?? 'a Claude app'

  return (
    <div className="mx-auto max-w-md px-4 py-10">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Connect Eater to {clientName}</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {error && (
            <div className="rounded-lg border border-destructive/20 bg-destructive/10 px-3 py-2 text-sm text-destructive">
              {error}
            </div>
          )}

          {loading ? (
            <div className="flex justify-center py-6">
              <Loader2 className="h-5 w-5 animate-spin text-muted-foreground" />
            </div>
          ) : info ? (
            <>
              <p className="text-sm text-muted-foreground">
                <span className="font-medium text-foreground">{info.clientName}</span> wants to access
                your Eater data:
              </p>
              <ul className="space-y-1 rounded-lg border border-border bg-muted/40 px-3 py-2 text-sm">
                {info.scopes.map((s) => (
                  <li key={s} className="flex items-start gap-2">
                    <span className="text-primary">•</span>
                    <span>{scopeLabel(s)}</span>
                  </li>
                ))}
              </ul>

              {safeRedirectHost(info.redirectUri) && (
                <p className="text-xs text-muted-foreground">
                  After approval you'll be sent to{' '}
                  <span className="font-medium text-foreground">
                    {safeRedirectHost(info.redirectUri)}
                  </span>
                  . Make sure this is a domain you trust.
                </p>
              )}

              {!user ? (
                <>
                  <p className="text-sm text-muted-foreground">
                    Sign in with the Eater account whose data you want to share.
                  </p>
                  <Button onClick={signIn} className="w-full">
                    Sign in with Google
                  </Button>
                </>
              ) : (
                <>
                  <p className="text-xs text-muted-foreground">
                    Signed in as <span className="font-medium">{user.email}</span>
                  </p>
                  <div className="flex gap-2">
                    <Button
                      onClick={() => decide('deny')}
                      variant="outline"
                      className="flex-1"
                      disabled={submitting !== null}
                    >
                      {submitting === 'deny' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Deny'}
                    </Button>
                    <Button
                      onClick={() => decide('allow')}
                      className="flex-1"
                      disabled={submitting !== null}
                    >
                      {submitting === 'allow' ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Allow'}
                    </Button>
                  </div>
                </>
              )}
            </>
          ) : null}
        </CardContent>
      </Card>
    </div>
  )
}
