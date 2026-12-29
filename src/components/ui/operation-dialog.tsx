import { LoaderCircle } from 'lucide-react'
import { Dialog, DialogSurface } from './dialog'
import { Progress } from './progress'

interface OperationDialogProps {
  title: string
  message: string
  progress?: number | null
}

export function OperationDialog({ title, message, progress }: OperationDialogProps) {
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
            className="shrink-0 animate-spin text-sky-ink-subtle"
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
            {progress != null && <Progress value={progress} className="mt-3" />}
          </div>
        </div>
      </DialogSurface>
    </Dialog>
  )
}
