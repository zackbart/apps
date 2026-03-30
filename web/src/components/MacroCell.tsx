import { Flame, Fish, Leaf, Droplet } from 'lucide-react'

const macroIcons = {
  calories: Flame,
  protein: Fish,
  carbs: Leaf,
  fat: Droplet,
} as const

export const macroColors = {
  calories: 'bg-primary/10 text-primary border-primary/10',
  protein: 'bg-[var(--color-protein)]/10 text-[var(--color-protein)] border-[var(--color-protein)]/10',
  carbs: 'bg-[var(--color-carbs)]/10 text-[var(--color-carbs)] border-[var(--color-carbs)]/10',
  fat: 'bg-[var(--color-fat)]/10 text-[var(--color-fat)] border-[var(--color-fat)]/10',
} as const

export function MacroCell({
  label,
  value,
  unit,
  macro = 'calories',
}: {
  label: string
  value: number
  unit?: string
  macro?: keyof typeof macroColors
}) {
  const Icon = macroIcons[macro]
  return (
    <div className={`flex items-center justify-center gap-1.5 rounded-lg border px-2 py-2.5 ${macroColors[macro]}`}>
      <Icon className="h-3 w-3 opacity-50" />
      <span className="text-sm font-bold tabular-nums">
        {Math.round(value)}
        {unit && <span className="text-[10px] font-medium opacity-50 ml-0.5">{unit}</span>}
      </span>
      <span className="text-[9px] font-semibold uppercase tracking-wide opacity-50">
        {label}
      </span>
    </div>
  )
}
