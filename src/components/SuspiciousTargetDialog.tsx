import { useEffect, useRef, useState } from 'react'
import type { TargetMeasurement } from '../lib/tauri'
import { validateTrackletDesignation } from '../lib/mpcDesignation'
import { Button } from './ui/button'
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogSurface } from './ui/dialog'

interface Props {
  measurement: TargetMeasurement
  pixels?: Float32Array
  width: number
  height: number
  busy: boolean
  onConfirm: (designation: string) => void
  onCancel: () => void
}

function TargetCutout({
  measurement,
  pixels,
  width,
  height,
}: Pick<Props, 'measurement' | 'pixels' | 'width' | 'height'>) {
  const canvasRef = useRef<HTMLCanvasElement>(null)
  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !pixels || width <= 0 || height <= 0) return
    const context = canvas.getContext('2d')
    if (!context) return
    const size = 64
    const startX = Math.round(measurement.x) - size / 2
    const startY = Math.round(measurement.y) - size / 2
    const samples: number[] = []
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1) {
        const imageX = startX + x
        const imageY = startY + y
        if (imageX >= 0 && imageY >= 0 && imageX < width && imageY < height) {
          const value = pixels[imageY * width + imageX]
          if (Number.isFinite(value)) samples.push(value)
        }
      }
    samples.sort((a, b) => a - b)
    const low = samples[Math.floor(samples.length * 0.05)] ?? 0
    const high = samples[Math.floor(samples.length * 0.995)] ?? low + 1
    const span = Math.max(high - low, Number.EPSILON)
    const image = context.createImageData(size, size)
    for (let y = 0; y < size; y += 1)
      for (let x = 0; x < size; x += 1) {
        const imageX = startX + x
        const imageY = startY + y
        const raw =
          imageX >= 0 && imageY >= 0 && imageX < width && imageY < height
            ? pixels[imageY * width + imageX]
            : low
        const value = Number.isFinite(raw)
          ? Math.max(0, Math.min(255, Math.round(((raw - low) / span) * 255)))
          : 0
        const offset = (y * size + x) * 4
        image.data[offset] = value
        image.data[offset + 1] = value
        image.data[offset + 2] = value
        image.data[offset + 3] = 255
      }
    context.putImageData(image, 0, 0)
  }, [height, measurement, pixels, width])

  return (
    <div className="relative aspect-square overflow-hidden rounded-lg border border-sky-hairline-strong bg-sky-viewer">
      <canvas
        ref={canvasRef}
        width={64}
        height={64}
        className="h-full w-full [image-rendering:pixelated]"
        aria-label="可疑目标局部放大图"
      />
      <div
        className="pointer-events-none absolute left-1/2 top-1/2 aspect-square -translate-x-1/2 -translate-y-1/2 rounded-full border border-sky-accent-yellow"
        style={{
          width: `${Math.min(50, Math.max(6, (measurement.aperture_radius_px / 32) * 100))}%`,
        }}
      />
      <span className="absolute bottom-2 left-2 rounded bg-sky-overlay/70 px-1.5 py-1 text-caption-mono text-sky-ink-muted">
        64 × 64 px
      </span>
    </div>
  )
}

function Metric({ label, value }: { label: string; value: string }) {
  return (
    <div className="flex items-baseline justify-between gap-4 border-b border-sky-hairline py-1.5 last:border-0">
      <span className="text-label text-sky-ink-subtle">{label}</span>
      <span className="text-caption-mono text-sky-ink">{value}</span>
    </div>
  )
}

export function SuspiciousTargetDialog({
  measurement,
  pixels,
  width,
  height,
  busy,
  onConfirm,
  onCancel,
}: Props) {
  const [designation, setDesignation] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)
  const error = designation.length > 0 ? validateTrackletDesignation(designation) : null
  useEffect(() => {
    inputRef.current?.focus()
  }, [])

  const submit = () => {
    const validationError = validateTrackletDesignation(designation)
    if (!validationError && !busy) onConfirm(designation.trim())
  }

  return (
    <Dialog className="z-[130]" aria-modal="true" aria-labelledby="suspicious-target-title">
      <DialogSurface className="w-[min(720px,calc(100vw-32px))]">
        <DialogHeader
          title={<span id="suspicious-target-title">可疑目标确认</span>}
          meta={`第 ${measurement.frame_index + 1} 帧`}
        />

        <DialogBody className="grid gap-6 md:grid-cols-[minmax(0,1.1fr)_minmax(240px,.9fr)]">
          <TargetCutout measurement={measurement} pixels={pixels} width={width} height={height} />
          <div className="flex min-w-0 flex-col gap-4">
            <section className="flex min-w-0 flex-col">
              <Metric
                label="X / Y"
                value={`${measurement.x.toFixed(2)} / ${measurement.y.toFixed(2)}`}
              />
              <Metric label="SNR" value={measurement.snr?.toFixed(2) ?? '—'} />
              <Metric label="Flux" value={measurement.flux.toFixed(0)} />
              <Metric
                label="FWHM"
                value={measurement.fwhm_px == null ? '—' : `${measurement.fwhm_px.toFixed(2)} px`}
              />
              <Metric label="Ellipticity" value={measurement.ellipticity?.toFixed(3) ?? '—'} />
            </section>
            <section className="flex min-w-0 flex-col">
              <Metric label="RA" value={measurement.ra_deg?.toFixed(7) ?? '不可用'} />
              <Metric label="Dec" value={measurement.dec_deg?.toFixed(7) ?? '不可用'} />
              <Metric
                label="UTC midpoint"
                value={measurement.midpoint_utc?.replace('T', ' ') ?? '不可用'}
              />
            </section>
            {measurement.flags.length > 0 && (
              <div className="text-label leading-4 text-sky-accent-yellow">
                质量标志：{measurement.flags.join(', ')}
              </div>
            )}
          </div>
        </DialogBody>

        <div className="shrink-0 border-t border-sky-hairline px-5 py-4">
          <label
            htmlFor="suspicious-target-designation"
            className="mb-1.5 block text-label text-sky-ink-subtle"
          >
            临时编号 / trkSub
          </label>
          <input
            ref={inputRef}
            id="suspicious-target-designation"
            value={designation}
            maxLength={7}
            autoComplete="off"
            spellCheck={false}
            onChange={(event) => setDesignation(event.target.value)}
            onKeyDown={(event) => {
              if (event.key === 'Enter') submit()
              if (event.key === 'Escape' && !busy) onCancel()
            }}
            aria-invalid={Boolean(error)}
            aria-describedby={error ? 'suspicious-target-error' : undefined}
            placeholder="SKY001"
            className={`h-8 w-full rounded-lg border bg-sky-surface-1 px-2.5 font-mono text-code text-sky-ink outline-none transition-colors placeholder:text-sky-ink-tertiary ${error ? 'border-sky-error focus:border-sky-error' : 'border-sky-hairline-strong focus:border-sky-primary'}`}
          />
          {error && (
            <div id="suspicious-target-error" className="mt-2 text-label leading-4 text-sky-error">
              {error}
            </div>
          )}
        </div>

        <DialogFooter className="justify-end">
          <Button variant="ghost" size="sm" onClick={onCancel} disabled={busy}>
            取消
          </Button>
          <Button
            variant="primary"
            size="sm"
            onClick={submit}
            disabled={busy || Boolean(validateTrackletDesignation(designation))}
          >
            {busy ? '正在加入…' : '加入队列'}
          </Button>
        </DialogFooter>
      </DialogSurface>
    </Dialog>
  )
}
