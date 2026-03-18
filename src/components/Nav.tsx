import { Link, useNavigate } from '@tanstack/react-router'
import { signOut } from 'firebase/auth'
import { auth } from '#/db'
import { destroySession } from '#/server-functions/auth'
import { Button } from '#/components/ui/button'
import { Avatar, AvatarImage, AvatarFallback } from '#/components/ui/avatar'
import { LogOut } from 'lucide-react'

export function Nav({
  user,
  currentPage,
}: {
  user: { displayName: string; photoURL: string | null }
  currentPage: 'home' | 'history' | 'connect'
}) {
  const navigate = useNavigate()

  async function handleSignOut() {
    await signOut(auth)
    await destroySession()
    navigate({ to: '/login' })
  }

  return (
    <nav className="border-b border-border bg-card">
      <div className="mx-auto flex h-14 max-w-3xl items-center justify-between px-4">
        <div className="flex items-center gap-6">
          <Link to="/" className="text-base font-semibold tracking-tight">
            Eater
          </Link>
          <div className="flex items-center gap-1">
            <Button
              variant={currentPage === 'home' ? 'secondary' : 'ghost'}
              size="sm"
              asChild
            >
              <Link to="/">Log Meal</Link>
            </Button>
            <Button
              variant={currentPage === 'history' ? 'secondary' : 'ghost'}
              size="sm"
              asChild
            >
              <Link to="/history">History</Link>
            </Button>
            <Button
              variant={currentPage === 'connect' ? 'secondary' : 'ghost'}
              size="sm"
              asChild
            >
              <Link to="/connect">Connect</Link>
            </Button>
          </div>
        </div>

        <div className="flex items-center gap-3">
          <Avatar className="h-7 w-7">
            {user.photoURL && (
              <AvatarImage
                src={user.photoURL}
                alt={user.displayName}
                referrerPolicy="no-referrer"
              />
            )}
            <AvatarFallback className="text-[10px]">
              {user.displayName[0]?.toUpperCase()}
            </AvatarFallback>
          </Avatar>
          <Button
            variant="ghost"
            size="icon"
            onClick={handleSignOut}
            className="h-7 w-7 text-muted-foreground"
          >
            <LogOut className="h-3.5 w-3.5" />
          </Button>
        </div>
      </div>
    </nav>
  )
}
