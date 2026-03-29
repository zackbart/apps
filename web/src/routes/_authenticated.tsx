import { createFileRoute, Outlet, useNavigate } from '@tanstack/react-router'
import { getAuth, onAuthStateChanged } from 'firebase/auth'
import { useEffect, useState } from 'react'
import { BottomNav } from '#/components/BottomNav'

function AuthGuard() {
  const navigate = useNavigate()
  const [ready, setReady] = useState(false)
  const [mounted, setMounted] = useState(false)

  useEffect(() => {
    setMounted(true)
  }, [])

  useEffect(() => {
    if (!mounted) return
    const unsubscribe = onAuthStateChanged(getAuth(), (user) => {
      if (!user) {
        navigate({ to: '/login' })
      } else {
        setReady(true)
      }
    })
    return unsubscribe
  }, [mounted, navigate])

  // SSR and initial client render both produce the spinner — no hydration mismatch
  return (
    <div className="mx-auto flex h-full w-full max-w-[430px] flex-col border-x border-border/50 bg-background shadow-sm">
      {!ready ? (
        <div className="flex flex-1 items-center justify-center">
          <div className="h-8 w-8 animate-spin rounded-full border-4 border-primary border-t-transparent" />
        </div>
      ) : (
        <div className="flex flex-1 flex-col overflow-hidden">
          <main className="flex-1 overflow-y-auto">
            <Outlet />
          </main>
          <BottomNav />
        </div>
      )}
    </div>
  )
}

export const Route = createFileRoute('/_authenticated')({
  component: AuthGuard,
})
