export const macroColors = {
  calories: 'bg-primary/10 text-primary',
  protein: 'bg-[var(--color-protein)]/10 text-[var(--color-protein)]',
  carbs: 'bg-[var(--color-carbs)]/10 text-[var(--color-carbs)]',
  fat: 'bg-[var(--color-fat)]/10 text-[var(--color-fat)]',
} as const

export function MacroCell({
  label,
  value,
  unit,
  macro = 'calories',
  compact = false,
}: {
  label: string
  value: number
  unit?: string
  macro?: keyof typeof macroColors
  compact?: boolean
}) {
  return (
    <div className={`rounded-xl px-${compact ? '2' : '3'} py-${compact ? '2' : '3'} text-center ${macroColors[macro]}`}>
      <div className={`${compact ? 'text-sm' : 'text-lg'} font-bold`}>
        {Math.round(value)}
        {unit && <span className="text-xs font-medium opacity-50 ml-0.5">{unit}</span>}
      </div>
      <div className={`mt-0.5 ${compact ? 'text-[10px]' : 'text-xs'} font-semibold opacity-70`}>
        {label}
      </div>
    </div>
  )
}
