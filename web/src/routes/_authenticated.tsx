import { createFileRoute, Outlet, useNavigate } from '@tanstack/react-router'
import { getAuth, onAuthStateChanged } from 'firebase/auth'
import { useEffect, useState } from 'react'

function AuthGuard() {
  const navigate = useNavigate()
  const [ready, setReady] = useState(false)

  useEffect(() => {
    const unsubscribe = onAuthStateChanged(getAuth(), (user) => {
      if (!user) {
        navigate({ to: '/login' })
      } else {
        setReady(true)
      }
    })
    return unsubscribe
  }, [navigate])

  if (!ready) {
    return (
      <div className="flex min-h-screen items-center justify-center">
        <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
      </div>
    )
  }

  return <Outlet />
}

export const Route = createFileRoute('/_authenticated')({
  component: AuthGuard,
})
