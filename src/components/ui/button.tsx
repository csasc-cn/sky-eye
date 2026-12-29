import * as React from 'react'
import { cva, type VariantProps } from 'class-variance-authority'
import { cn } from '../../lib/utils'

const buttonVariants = cva(
  'inline-flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-medium transition-colors duration-150 disabled:pointer-events-none disabled:opacity-45',
  {
    variants: {
      variant: {
        primary:
          'bg-sky-primary text-sky-on-primary hover:bg-sky-primary-hover disabled:bg-sky-surface-3 disabled:text-sky-ink-tertiary disabled:opacity-100',
        secondary:
          'border border-sky-hairline bg-sky-surface-1 text-sky-ink hover:bg-sky-surface-2',
        ghost: 'text-sky-ink-subtle hover:bg-sky-surface-2 hover:text-sky-ink',
        tool: 'bg-sky-surface-2 text-sky-ink',
        active: 'border border-sky-hairline-strong bg-sky-surface-3 text-sky-ink',
      },
      size: {
        sm: 'h-7 px-2.5 text-button',
        md: 'h-8 px-3 text-button',
        lg: 'h-9 px-3.5 text-button',
        icon: 'h-7 w-7',
      },
    },
    defaultVariants: {
      variant: 'secondary',
      size: 'md',
    },
  },
)

interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>, VariantProps<typeof buttonVariants> {}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, ...props }, ref) => {
    return (
      <button className={cn(buttonVariants({ variant, size, className }))} ref={ref} {...props} />
    )
  },
)
Button.displayName = 'Button'

export { Button, buttonVariants }
