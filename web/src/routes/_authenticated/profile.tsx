import { createFileRoute, useNavigate } from '@tanstack/react-router'
import { useState, useEffect } from 'react'
import { signOut, getAuth } from 'firebase/auth'
import { api } from '#/lib/api'
import { Nav } from '#/components/Nav'
import { Button } from '#/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '#/components/ui/card'
import { Input } from '#/components/ui/input'
import { Avatar, AvatarImage, AvatarFallback } from '#/components/ui/avatar'
import { Loader2, LogOut, Check } from 'lucide-react'

type ProfileData = {
  displayName: string | null
  budgetSource: string
}

export const Route = createFileRoute('/_authenticated/profile')({
  component: ProfilePage,
})

function ProfilePage() {
  const navigate = useNavigate()
  const user = getAuth().currentUser

  const [profile, setProfile] = useState<ProfileData | null>(null)
  const [name, setName] = useState('')
  const [loading, setLoading] = useState(true)
  const [isSaving, setIsSaving] = useState(false)
  const [saved, setSaved] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    async function load() {
      try {
        const p = await api.get<ProfileData>('/profile')
        setProfile(p)
        setName(p?.displayName ?? user?.displayName ?? '')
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

  async function handleSignOut() {
    await signOut(getAuth())
    navigate({ to: '/login' })
  }

  if (loading) {
    return (
      <div className="min-h-full">
        <Nav currentPage="profile" />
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
      <Nav currentPage="profile" />

      <main className="mx-auto max-w-2xl px-4 py-8">
        <div className="mb-6">
          <h1 className="text-xl font-semibold">Profile</h1>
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

        {/* Budget source info */}
        <Card className="mb-6">
          <CardContent className="p-5">
            <div className="flex items-center justify-between">
              <span className="text-sm text-muted-foreground">Budget source</span>
              <span className="text-sm font-medium">
                {profile?.budgetSource === 'healthkit' ? 'Apple Health' : 'Manual steps'}
              </span>
            </div>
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
      </main>
    </div>
  )
}
