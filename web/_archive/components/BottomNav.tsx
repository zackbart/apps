import { Link } from '@tanstack/react-router'
import { UtensilsCrossed, Clock, Trophy, Settings } from 'lucide-react'

const tabs = [
  { to: '/' as const, label: 'Today', icon: UtensilsCrossed, exact: true },
  { to: '/history' as const, label: 'History', icon: Clock, exact: false },
  { to: '/challenges' as const, label: 'Challenges', icon: Trophy, exact: false },
  { to: '/profile' as const, label: 'Settings', icon: Settings, exact: false },
]

export function BottomNav() {
  return (
    <nav className="flex shrink-0 border-t border-border/30 bg-card/60 backdrop-blur-xl shadow-[0_-1px_20px_rgba(0,0,0,0.06)] pb-[env(safe-area-inset-bottom)]">
      {tabs.map((tab) => (
        <Link
          key={tab.to}
          to={tab.to}
          activeOptions={{ exact: tab.exact }}
          className="flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-muted-foreground/70 transition-all duration-200"
          activeProps={{
            className:
              'flex min-h-[52px] flex-1 flex-col items-center justify-center gap-0.5 text-[11px] font-semibold text-primary transition-all duration-200',
          }}
        >
          <tab.icon className="h-5 w-5" />
          {tab.label}
        </Link>
      ))}
    </nav>
  )
}
