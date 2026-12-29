import * as SelectPrimitive from '@radix-ui/react-select'
import { Check, ChevronDown } from 'lucide-react'
import { cn } from '../../lib/utils'
import { controlClassName } from './form'

export interface SelectOption {
  value: string
  label: string
  disabled?: boolean
}

interface SelectProps {
  id?: string
  value: string
  onValueChange: (value: string) => void
  options: SelectOption[]
  disabled?: boolean
  className?: string
  title?: string
  'aria-label'?: string
}

export function Select({
  id,
  value,
  onValueChange,
  options,
  disabled,
  className,
  title,
  'aria-label': ariaLabel,
}: SelectProps) {
  const selected = options.find((option) => option.value === value)

  return (
    <SelectPrimitive.Root value={value} onValueChange={onValueChange} disabled={disabled}>
      <SelectPrimitive.Trigger
        id={id}
        title={title}
        aria-label={ariaLabel}
        className={cn(
          controlClassName,
          'flex items-center justify-between gap-2 pr-2.5 text-left data-[state=open]:border-sky-hairline-strong data-[state=open]:ring-2 data-[state=open]:ring-sky-primary-focus/50',
          className,
        )}
      >
        <span className="min-w-0 flex-1 truncate">{selected?.label ?? value}</span>
        <SelectPrimitive.Icon asChild>
          <ChevronDown size={14} aria-hidden="true" className="shrink-0 text-sky-ink-tertiary" />
        </SelectPrimitive.Icon>
      </SelectPrimitive.Trigger>
      <SelectPrimitive.Portal>
        <SelectPrimitive.Content
          position="popper"
          sideOffset={4}
          className="z-[200] min-w-[var(--radix-select-trigger-width)] overflow-hidden rounded-md border border-sky-hairline-strong bg-sky-surface-2 p-1"
        >
          <SelectPrimitive.Viewport>
            {options.map((option) => (
              <SelectPrimitive.Item
                key={option.value}
                value={option.value}
                disabled={option.disabled}
                className="relative flex h-7 cursor-default select-none items-center rounded px-2 pr-7 text-body-sm text-sky-ink-muted outline-none data-[disabled]:pointer-events-none data-[disabled]:text-sky-ink-tertiary data-[highlighted]:bg-sky-surface-3 data-[highlighted]:text-sky-ink data-[state=checked]:text-sky-ink"
              >
                <SelectPrimitive.ItemText>{option.label}</SelectPrimitive.ItemText>
                <SelectPrimitive.ItemIndicator className="absolute right-2 inline-flex items-center">
                  <Check size={13} aria-hidden="true" className="text-sky-primary" />
                </SelectPrimitive.ItemIndicator>
              </SelectPrimitive.Item>
            ))}
          </SelectPrimitive.Viewport>
        </SelectPrimitive.Content>
      </SelectPrimitive.Portal>
    </SelectPrimitive.Root>
  )
}
