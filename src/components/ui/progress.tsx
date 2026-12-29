import { cn } from '../../lib/utils'

interface ProgressProps {
  value?: number | null
  className?: string
}

export function Progress({ value, className }: ProgressProps) {
  const indeterminate = value == null
  const fraction = indeterminate ? 0 : Math.min(1, Math.max(0, value))

  return (
    <div
      role="progressbar"
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={indeterminate ? undefined : Math.round(fraction * 100)}
      className={cn('h-1 w-full overflow-hidden rounded-full bg-sky-surface-3', className)}
    >
      {indeterminate ? (
        <div className="h-full w-1/3 rounded-full bg-sky-ink-subtle motion-safe:animate-[progress-indeterminate_1.4s_ease-in-out_infinite]" />
      ) : (
        <div
          className="h-full rounded-full bg-sky-ink-muted transition-[width] duration-300 ease-out"
          style={{ width: `${fraction * 100}%` }}
        />
      )}
    </div>
  )
}
