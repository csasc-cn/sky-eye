import { AlertCircle, CheckCircle2 } from 'lucide-react'
import { Button } from './button'
import { Dialog, DialogSurface } from './dialog'

interface MessageDialogProps {
  tone: 'success' | 'error'
  title: string
  message: string
  onClose: () => void
}

export function MessageDialog({ tone, title, message, onClose }: MessageDialogProps) {
  const isSuccess = tone === 'success'
  const Icon = isSuccess ? CheckCircle2 : AlertCircle

  return (
    <Dialog
      className="z-[110]"
      role={isSuccess ? 'dialog' : 'alertdialog'}
      aria-modal="true"
      aria-labelledby="message-dialog-title"
      aria-describedby="message-dialog-message"
      onMouseDown={(event) => {
        if (event.target === event.currentTarget) onClose()
      }}
    >
      <DialogSurface className="w-[min(400px,calc(100vw-32px))]">
        <div className="p-5">
          <div className="flex items-start gap-3.5">
            <Icon
              size={18}
              aria-hidden="true"
              className={
                isSuccess ? 'mt-0.5 shrink-0 text-sky-success' : 'mt-0.5 shrink-0 text-sky-error'
              }
            />
            <div className="min-w-0 flex-1">
              <h2 id="message-dialog-title" className="text-body-sm font-semibold text-sky-ink">
                {title}
              </h2>
              <p
                id="message-dialog-message"
                className="mt-1 text-label leading-5 text-sky-ink-subtle"
              >
                {message}
              </p>
            </div>
          </div>
          <div className="mt-5 flex justify-end">
            <Button variant="primary" size="sm" autoFocus onClick={onClose}>
              确定
            </Button>
          </div>
        </div>
      </DialogSurface>
    </Dialog>
  )
}
