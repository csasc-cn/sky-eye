import { X } from 'lucide-react'
import type { ReportFormat } from '../lib/tauri'
import { Button } from './ui/button'
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogSurface } from './ui/dialog'

interface Props {
  format: ReportFormat
  preview: string
  warnings: string[]
  error: string | null
  busy: boolean
  onFormatChange: (format: ReportFormat) => void
  onExport: () => void
  onClose: () => void
}

const formats: Array<{ value: ReportFormat; label: string }> = [
  { value: 'ades2022_psv', label: 'ADES 2022 PSV' },
  { value: 'mpc1992_80_column', label: 'MPC 80-column' },
]

export function ReportExportDialog({
  format,
  preview,
  warnings,
  error,
  busy,
  onFormatChange,
  onExport,
  onClose,
}: Props) {
  return (
    <Dialog aria-modal="true" aria-labelledby="report-export-title">
      <DialogSurface className="h-[min(640px,calc(100vh-56px))] w-[min(800px,calc(100vw-32px))]">
        <DialogHeader
          title={<span id="report-export-title">导出报告</span>}
          actions={
            <Button variant="ghost" size="icon" onClick={onClose} disabled={busy} aria-label="关闭">
              <X size={15} />
            </Button>
          }
        />

        <div className="flex shrink-0 items-center border-b border-sky-hairline px-5 py-2.5">
          <div className="inline-flex rounded-lg border border-sky-hairline bg-sky-canvas p-0.5">
            {formats.map((item) => (
              <button
                key={item.value}
                type="button"
                onClick={() => onFormatChange(item.value)}
                disabled={busy}
                aria-pressed={format === item.value}
                className={`h-7 rounded-md px-3 text-body-sm transition-colors disabled:opacity-40 ${
                  format === item.value
                    ? 'bg-sky-surface-3 text-sky-ink'
                    : 'text-sky-ink-subtle hover:text-sky-ink'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>

        {!error && warnings.length > 0 && (
          <div
            role="status"
            className="max-h-32 shrink-0 overflow-auto border-b border-sky-hairline bg-sky-warning/5 px-5 py-2.5"
          >
            <ul className="space-y-0.5">
              {warnings.map((warning, index) => (
                <li key={index} className="text-label leading-5 text-sky-warning">
                  {warning}
                </li>
              ))}
            </ul>
          </div>
        )}

        <DialogBody className="p-4">
          {error ? (
            <div
              role="alert"
              className="h-full overflow-auto rounded-lg border border-sky-error/40 bg-sky-error/5 p-4"
            >
              <p className="whitespace-pre-wrap text-caption-mono leading-5 text-sky-error">
                {error}
              </p>
            </div>
          ) : (
            <pre className="h-full overflow-auto rounded-lg border border-sky-hairline bg-sky-canvas p-4 font-mono text-caption-mono leading-5 text-sky-ink-muted">
              {preview || (busy ? '生成中…' : '无预览')}
            </pre>
          )}
        </DialogBody>

        <DialogFooter className="justify-end">
          <Button variant="primary" size="sm" onClick={onExport} disabled={busy || error != null}>
            {busy ? '处理中…' : '导出'}
          </Button>
        </DialogFooter>
      </DialogSurface>
    </Dialog>
  )
}
