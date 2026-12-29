import type { HTMLAttributes, ReactNode } from 'react'
import { cn } from '../../lib/utils'

export function Dialog({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <div
      className={cn(
        'fixed inset-x-0 bottom-0 top-9 z-[120] grid place-items-center bg-sky-overlay/70 p-4',
        className,
      )}
      {...props}
    />
  )
}

export function DialogSurface({ className, ...props }: HTMLAttributes<HTMLElement>) {
  return (
    <section
      className={cn(
        'flex max-h-[calc(100vh-56px)] w-full flex-col overflow-hidden rounded-xl border border-sky-hairline bg-sky-surface-1',
        className,
      )}
      {...props}
    />
  )
}

interface DialogHeaderProps extends Omit<HTMLAttributes<HTMLDivElement>, 'title'> {
  title: ReactNode
  meta?: ReactNode
  actions?: ReactNode
}

export function DialogHeader({ title, meta, actions, className, ...props }: DialogHeaderProps) {
  return (
    <header
      className={cn(
        'flex min-h-14 shrink-0 items-center justify-between gap-4 border-b border-sky-hairline px-5 py-3',
        className,
      )}
      {...props}
    >
      <div className="min-w-0">
        <h2 className="truncate text-heading text-sky-ink">{title}</h2>
        {meta && <div className="mt-0.5 truncate text-label text-sky-ink-subtle">{meta}</div>}
      </div>
      {actions && <div className="flex shrink-0 items-center gap-1">{actions}</div>}
    </header>
  )
}

export function DialogBody({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return <div className={cn('min-h-0 flex-1 overflow-auto px-5 py-5', className)} {...props} />
}

export function DialogFooter({ className, ...props }: HTMLAttributes<HTMLDivElement>) {
  return (
    <footer
      className={cn(
        'flex shrink-0 items-center justify-between gap-4 border-t border-sky-hairline bg-sky-surface-1 px-5 py-3',
        className,
      )}
      {...props}
    />
  )
}
