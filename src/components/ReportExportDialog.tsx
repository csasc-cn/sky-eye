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
          title={<span id="report-export-title">导出观测报告</span>}
          actions={
            <Button variant="ghost" size="sm" onClick={onClose} disabled={busy}>
              关闭
            </Button>
          }
        />

        <div className="flex shrink-0 items-center gap-3 border-b border-sky-hairline px-5 py-2.5">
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
          <span className="ml-auto text-caption-mono text-sky-ink-tertiary">
            {format === 'ades2022_psv' ? '.psv' : '.txt'}
          </span>
        </div>

        {!error && warnings.length > 0 && (
          <div
            role="status"
            className="max-h-32 shrink-0 overflow-auto border-b border-sky-hairline bg-sky-warning/5 px-5 py-2.5"
          >
            <p className="text-label font-medium text-sky-warning">{warnings.length} 条提示</p>
            <ul className="mt-1 space-y-0.5">
              {warnings.map((warning, index) => (
                <li key={index} className="text-caption-mono leading-5 text-sky-ink-subtle">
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
              <p className="text-body-sm font-medium text-sky-error">校验未通过</p>
              <p className="mt-2 whitespace-pre-wrap text-caption-mono leading-5 text-sky-ink-muted">
                {error}
              </p>
            </div>
          ) : (
            <pre className="h-full overflow-auto rounded-lg border border-sky-hairline bg-sky-canvas p-4 font-mono text-caption-mono leading-5 text-sky-ink-muted">
              {preview || (busy ? '正在生成预览…' : '当前测量无法生成预览。')}
            </pre>
          )}
        </DialogBody>

        <DialogFooter>
          <span className="text-label text-sky-ink-tertiary">
            {busy
              ? '正在校验…'
              : error
                ? '校验未通过'
                : warnings.length
                  ? `${warnings.length} 条提示`
                  : '校验通过'}
          </span>
          <Button variant="primary" size="sm" onClick={onExport} disabled={busy || error != null}>
            {busy ? '处理中…' : '导出文件'}
          </Button>
        </DialogFooter>
      </DialogSurface>
    </Dialog>
  )
}
