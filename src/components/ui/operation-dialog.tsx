import { LoaderCircle } from 'lucide-react'
import { Dialog, DialogSurface } from './dialog'

interface OperationDialogProps {
  title: string
  message: string
}

export function OperationDialog({ title, message }: OperationDialogProps) {
  return (
    <Dialog
      className="z-[100]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="operation-dialog-title"
      aria-describedby="operation-dialog-message"
    >
      <DialogSurface className="w-[min(380px,calc(100vw-32px))]">
        <div className="flex items-center gap-3.5 px-5 py-4">
          <LoaderCircle
            size={18}
            aria-hidden="true"
            className="shrink-0 animate-spin text-sky-primary"
          />
          <div className="min-w-0 flex-1">
            <h2 id="operation-dialog-title" className="text-body-sm font-semibold text-sky-ink">
              {title}
            </h2>
            <p
              id="operation-dialog-message"
              className="mt-0.5 truncate text-label text-sky-ink-subtle"
            >
              {message}
            </p>
            <div className="mt-3 h-1 overflow-hidden rounded-full bg-sky-hairline">
              <div className="h-full w-1/3 animate-pulse rounded-full bg-sky-primary" />
            </div>
          </div>
        </div>
      </DialogSurface>
    </Dialog>
  )
}
