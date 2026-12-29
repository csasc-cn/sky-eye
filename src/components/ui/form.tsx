import * as React from 'react'
import { cn } from '../../lib/utils'

export const controlClassName =
  'h-8 w-full rounded-lg border border-sky-hairline bg-sky-surface-1 px-3 text-body-sm text-sky-ink outline-none transition-[border-color,box-shadow] duration-150 placeholder:text-sky-ink-tertiary hover:border-sky-hairline-strong focus:border-sky-hairline-strong focus:outline-none focus:ring-2 focus:ring-sky-primary-focus/50 disabled:cursor-not-allowed disabled:opacity-45'

interface FieldProps {
  label: string
  htmlFor?: string
  hint?: string
  className?: string
  children: React.ReactNode
}

export function Field({ label, htmlFor, hint, className, children }: FieldProps) {
  return (
    <div className={cn('grid gap-1.5', className)}>
      <label htmlFor={htmlFor} className="text-label text-sky-ink-subtle">
        {label}
      </label>
      {children}
      {hint && <p className="text-label leading-4 text-sky-ink-tertiary">{hint}</p>}
    </div>
  )
}

export const Input = React.forwardRef<
  HTMLInputElement,
  React.InputHTMLAttributes<HTMLInputElement>
>(({ className, ...props }, ref) => (
  <input ref={ref} className={cn(controlClassName, className)} {...props} />
))
Input.displayName = 'Input'

interface CheckboxProps extends Omit<React.InputHTMLAttributes<HTMLInputElement>, 'type'> {
  label?: string
}

export const Checkbox = React.forwardRef<HTMLInputElement, CheckboxProps>(
  ({ className, label, disabled, ...props }, ref) => {
    const control = (
      <span className="relative flex h-4 w-4 shrink-0 items-center justify-center">
        <input
          ref={ref}
          type="checkbox"
          disabled={disabled}
          className={cn(
            'peer h-4 w-4 cursor-pointer appearance-none rounded border border-sky-hairline-strong bg-sky-surface-1 transition-colors checked:border-sky-primary checked:bg-sky-primary focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-primary/30 disabled:cursor-not-allowed disabled:opacity-45',
            className,
          )}
          {...props}
        />
        <svg
          viewBox="0 0 12 12"
          aria-hidden="true"
          className="pointer-events-none absolute h-3 w-3 text-sky-on-primary opacity-0 transition-opacity peer-checked:opacity-100"
        >
          <path
            d="M2.5 6.2 4.8 8.5 9.5 3.6"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
        </svg>
      </span>
    )

    if (!label) return control

    return (
      <label className="inline-flex cursor-pointer items-center gap-2">
        {control}
        <span className="text-body-sm text-sky-ink-muted">{label}</span>
      </label>
    )
  },
)
Checkbox.displayName = 'Checkbox'
