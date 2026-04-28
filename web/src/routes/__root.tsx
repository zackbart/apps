// build:rebuild-2026-04-28T02:20

import {
  createRootRoute,
  HeadContent,
  Link,
  Outlet,
  Scripts,
} from '@tanstack/react-router'

import appCss from '../styles.css?url'
// Initialize Firebase before any route renders
import '#/db'

export const Route = createRootRoute({
  head: () => ({
    meta: [
      { charSet: 'utf-8' },
      { name: 'viewport', content: 'width=device-width, initial-scale=1, viewport-fit=cover' },
      { title: 'Eater – AI Food Macro Tracker' },
      { name: 'description', content: 'Snap a photo of your meal and instantly get calorie and macro estimates powered by AI.' },
      { name: 'theme-color', content: '#3d6b3d' },
      // Open Graph
      { property: 'og:type', content: 'website' },
      { property: 'og:title', content: 'Eater – AI Food Macro Tracker' },
      { property: 'og:description', content: 'Snap a photo of your meal and instantly get calorie and macro estimates powered by AI.' },
      { property: 'og:image', content: '/og.svg' },
      { property: 'og:image:width', content: '1200' },
      { property: 'og:image:height', content: '630' },
      { property: 'og:image:alt', content: 'Eater – AI Food Macro Tracker' },
      // Twitter / X
      { name: 'twitter:card', content: 'summary_large_image' },
      { name: 'twitter:title', content: 'Eater – AI Food Macro Tracker' },
      { name: 'twitter:description', content: 'Snap a photo of your meal and instantly get calorie and macro estimates powered by AI.' },
      { name: 'twitter:image', content: '/og.svg' },
    ],
    links: [
      { rel: 'icon', href: '/favicon.svg', type: 'image/svg+xml' },
      { rel: 'apple-touch-icon', href: '/logo192.png' },
      { rel: 'manifest', href: '/manifest.json' },
      { rel: 'stylesheet', href: appCss },
      { rel: 'preconnect', href: 'https://fonts.googleapis.com' },
      {
        rel: 'preconnect',
        href: 'https://fonts.gstatic.com',
        crossOrigin: 'anonymous',
      },
      {
        rel: 'stylesheet',
        href: 'https://fonts.googleapis.com/css2?family=Nunito:wght@400;500;600;700;800&display=swap',
      },
    ],
  }),
  component: RootComponent,
  notFoundComponent: NotFound,
})

function NotFound() {
  return (
    <div className="flex min-h-full items-center justify-center px-4">
      <div className="text-center">
        <p className="text-6xl font-bold text-primary">404</p>
        <p className="mt-2 text-lg text-muted-foreground">Page not found</p>
        <Link to="/" className="mt-4 inline-block text-sm font-medium text-primary hover:underline">
          Go home
        </Link>
      </div>
    </div>
  )
}

function RootComponent() {
  return (
    <html lang="en" className="h-full">
      <head>
        <HeadContent />
      </head>
      <body className="h-full antialiased" suppressHydrationWarning>
        <Outlet />
        <Scripts />
      </body>
    </html>
  )
}
