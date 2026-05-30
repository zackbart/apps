import { createFileRoute } from '@tanstack/react-router'

// The user-facing web app has been retired — Eater is now a native iOS app.
// This route exists so the domain root returns a real 200 (Railway healthcheck
// hits `/`) and so visitors who land here understand what this surface is for:
// it now only hosts the OAuth consent screen for the Claude.ai MCP connector.
export const Route = createFileRoute('/')({
  component: Home,
})

function Home() {
  return (
    <div className="flex min-h-full items-center justify-center px-6 py-16">
      <div className="max-w-md text-center">
        <p className="text-2xl font-extrabold tracking-tight text-primary">🥗 Eater</p>
        <h1 className="mt-4 text-xl font-bold">Eater is now a native iOS app</h1>
        <p className="mt-3 text-sm leading-relaxed text-muted-foreground">
          The Eater web app has been retired. Track your meals and macros in the
          iOS app. This domain now only handles sign-in for the Eater connector
          on Claude.
        </p>
      </div>
    </div>
  )
}
