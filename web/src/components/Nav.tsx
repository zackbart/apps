import { Link } from '@tanstack/react-router'
import { getAuth } from 'firebase/auth'
import { Button } from '#/components/ui/button'
import { Avatar, AvatarImage, AvatarFallback } from '#/components/ui/avatar'

export function Nav({
  currentPage,
}: {
  currentPage: 'home' | 'history' | 'connect' | 'profile'
}) {
  const user = getAuth().currentUser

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
              <Link to="/connect">Activity</Link>
            </Button>
          </div>
        </div>

        <Link to="/profile">
          <Avatar className={`h-8 w-8 ring-2 transition ${currentPage === 'profile' ? 'ring-primary' : 'ring-transparent hover:ring-border'}`}>
            {user?.photoURL && (
              <AvatarImage
                src={user.photoURL}
                alt={user.displayName ?? 'User'}
                referrerPolicy="no-referrer"
              />
            )}
            <AvatarFallback className="text-[10px]">
              {user?.displayName?.[0]?.toUpperCase() ?? 'U'}
            </AvatarFallback>
          </Avatar>
        </Link>
      </div>
    </nav>
  )
}
