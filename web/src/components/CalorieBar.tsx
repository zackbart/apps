import { useEffect, useRef, useState } from 'react'

function useCountUp(target: number, duration = 700) {
  const [value, setValue] = useState(0)
  const rafRef = useRef<number>(0)

  useEffect(() => {
    const start = performance.now()
    const from = 0

    function tick(now: number) {
      const elapsed = now - start
      const progress = Math.min(elapsed / duration, 1)
      // Ease-out cubic
      const eased = 1 - Math.pow(1 - progress, 3)
      setValue(Math.round(from + (target - from) * eased))

      if (progress < 1) {
        rafRef.current = requestAnimationFrame(tick)
      }
    }

    rafRef.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(rafRef.current)
  }, [target, duration])

  return value
}

type CalorieBarProps = {
  eaten: number
  budget: number
}

export function CalorieBar({ eaten, budget }: CalorieBarProps) {
  const [mounted, setMounted] = useState(false)
  const remaining = budget - eaten
  const isOver = remaining < 0
  const displayValue = useCountUp(Math.abs(remaining))

  // Segment widths
  const eatenPct = budget > 0 ? Math.min((eaten / budget) * 100, 100) : 0
  const remainingPct = budget > 0 ? Math.max(100 - eatenPct, 0) : 0

  useEffect(() => {
    const timer = setTimeout(() => setMounted(true), 50)
    return () => clearTimeout(timer)
  }, [])

  return (
    <div className="space-y-3">
      {/* Hero number */}
      <div className="text-center">
        <div
          className={`text-4xl font-extrabold tracking-tight ${
            isOver ? 'text-destructive' : remaining === 0 ? 'text-foreground' : 'text-primary'
          }`}
        >
          {displayValue.toLocaleString()}
        </div>
        <p className="mt-0.5 text-sm font-medium text-muted-foreground">
          {isOver
            ? 'calories over budget'
            : remaining === 0
              ? 'right on target'
              : 'calories remaining'}
        </p>
      </div>

      {/* Stacked bar */}
      <div className="h-3 overflow-hidden rounded-full bg-muted">
        {isOver ? (
          <div
            className="h-full rounded-full bg-destructive transition-all duration-700 ease-out"
            style={{ width: mounted ? '100%' : '0%' }}
          />
        ) : (
          <div className="flex h-full">
            <div
              className="h-full rounded-l-full bg-primary transition-all duration-700 ease-out"
              style={{ width: mounted ? `${eatenPct}%` : '0%' }}
            />
            {remainingPct > 0 && (
              <div
                className="h-full bg-primary/15 transition-all duration-700 ease-out"
                style={{ width: mounted ? `${remainingPct}%` : '0%' }}
              />
            )}
          </div>
        )}
      </div>

      {/* Labels */}
      <div className="flex items-center justify-center gap-5 text-sm">
        <span className="text-muted-foreground">
          <span className="font-bold text-foreground">{Math.round(eaten).toLocaleString()}</span> eaten
        </span>
        <span className="text-muted-foreground/40">·</span>
        <span className="text-muted-foreground">
          <span className="font-bold text-foreground">{Math.round(budget).toLocaleString()}</span> budget
        </span>
      </div>
    </div>
  )
}
