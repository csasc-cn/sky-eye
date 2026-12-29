import { useEffect, useState } from 'react'
import { Trash2, X } from 'lucide-react'
import { openUrl } from '@tauri-apps/plugin-opener'
import type { TargetMeasurement } from '../lib/tauri'
import { validateTrackletDesignation } from '../lib/mpcDesignation'
import { cn } from '../lib/utils'
import { Button } from './ui/button'
import { Dialog, DialogBody, DialogFooter, DialogHeader, DialogSurface } from './ui/dialog'
import { Input } from './ui/form'
import { Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

interface Props {
  measurements: TargetMeasurement[]
  canMatch: boolean
  busy: boolean
  onClose: () => void
  onMatch: () => void
  onDelete: (id: string) => void
  onRename: (id: string, name: string) => void
}

export function SciencePanel(p: Props) {
  const [names, setNames] = useState<Record<string, string>>({})

  useEffect(() => {
    setNames((current) =>
      Object.fromEntries(
        p.measurements.map((measurement) => [
          measurement.id,
          current[measurement.id] ?? measurement.designation,
        ]),
      ),
    )
  }, [p.measurements])

  return (
    <Dialog className="z-[60]" aria-modal="true" aria-labelledby="science-panel-title">
      <DialogSurface className="h-[min(680px,calc(100vh-56px))] w-[min(940px,calc(100vw-32px))]">
        <DialogHeader
          title={<span id="science-panel-title">可疑目标</span>}
          meta={`${p.measurements.length} 个测量`}
          actions={
            <Button
              size="icon"
              variant="ghost"
              onClick={p.onClose}
              onMouseDown={(event) => event.preventDefault()}
              aria-label="关闭可疑目标列表"
            >
              <X size={16} />
            </Button>
          }
        />

        <DialogBody className="p-0">
          {p.measurements.length === 0 ? (
            <div className="grid h-full place-items-center text-body-sm text-sky-ink-subtle">
              没有可疑目标
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[760px] table-fixed border-collapse">
                <colgroup>
                  <col className="w-[168px]" />
                  <col className="w-[118px]" />
                  <col className="w-[220px]" />
                  <col />
                  <col className="w-11" />
                </colgroup>
                <thead>
                  <tr className="border-b border-sky-hairline bg-sky-surface-1 text-left text-caption-mono text-sky-ink-subtle">
                    <th className="px-3 py-2 font-normal">目标名称</th>
                    <th className="px-3 py-2 font-normal">测量</th>
                    <th className="px-3 py-2 font-normal">天球坐标</th>
                    <th className="px-3 py-2 font-normal">质量标记</th>
                    <th className="px-3 py-2">
                      <span className="sr-only">操作</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {p.measurements.map((measurement) => {
                    const name = names[measurement.id] ?? measurement.designation
                    const nameError = validateTrackletDesignation(name)
                    return (
                      <tr
                        key={measurement.id}
                        className="border-b border-sky-hairline last:border-b-0 hover:bg-sky-surface-2/60"
                      >
                        <td className="px-3 py-2.5 align-top">
                          <Input
                            required
                            maxLength={7}
                            value={name}
                            onChange={(event) =>
                              setNames((current) => ({
                                ...current,
                                [measurement.id]: event.target.value,
                              }))
                            }
                            onBlur={(event) => {
                              const value = event.target.value.trim()
                              if (
                                !validateTrackletDesignation(value) &&
                                value !== measurement.designation
                              )
                                p.onRename(measurement.id, value)
                            }}
                            onKeyDown={(event) => {
                              if (event.key === 'Enter') event.currentTarget.blur()
                            }}
                            aria-invalid={Boolean(nameError)}
                            aria-label={`帧 ${measurement.frame_index + 1} 可疑目标名称`}
                            className={cn(
                              'font-mono text-caption-mono',
                              nameError &&
                                'border-sky-error hover:border-sky-error focus:border-sky-error focus:ring-sky-error/40',
                            )}
                          />
                          {nameError && (
                            <div className="mt-1 text-label leading-4 text-sky-error">
                              {nameError}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2.5 align-top text-body-sm leading-5 text-sky-ink-muted">
                          <div className="text-sky-ink">帧 {measurement.frame_index + 1}</div>
                          <div className="text-label text-sky-ink-subtle">
                            SNR {measurement.snr?.toFixed(1) ?? '—'}
                          </div>
                          <div className="text-label text-sky-ink-subtle">
                            {measurement.magnitude != null
                              ? `${measurement.magnitude.toFixed(2)} ${measurement.band ?? ''}`
                              : '仅 flux'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 align-top font-mono text-caption-mono leading-5 text-sky-ink-muted">
                          <div>RA&nbsp; {measurement.ra_deg?.toFixed(7) ?? '—'}</div>
                          <div>Dec {measurement.dec_deg?.toFixed(7) ?? '—'}</div>
                        </td>
                        <td className="break-words px-3 py-2.5 align-top font-mono text-caption-mono leading-5 text-sky-ink-subtle">
                          {measurement.flags.join(', ') || 'clean'}
                        </td>
                        <td className="px-3 py-2 align-top">
                          <Button
                            size="icon"
                            variant="ghost"
                            onClick={() => p.onDelete(measurement.id)}
                            onMouseDown={(event) => event.preventDefault()}
                            disabled={p.busy}
                            aria-label="删除可疑目标"
                            title="删除可疑目标"
                          >
                            <Trash2 size={13} />
                          </Button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="justify-end">
          <Button
            size="sm"
            variant="ghost"
            onClick={() => void openUrl('https://minorplanetcenter.net/cgi-bin/checkmp.cgi')}
            onMouseDown={(event) => event.preventDefault()}
            disabled={p.busy || p.measurements.length === 0}
          >
            MPC MPChecker
          </Button>
          <Tooltip>
            <TooltipTrigger asChild>
              <span tabIndex={-1} className="inline-flex">
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={p.onMatch}
                  onMouseDown={(event) => event.preventDefault()}
                  disabled={p.busy || !p.canMatch || p.measurements.length < 2}
                >
                  匹配 tracklet
                </Button>
              </span>
            </TooltipTrigger>
            <TooltipContent>
              {!p.canMatch
                ? '先在“设置 > 数据与更新”下载 MPCORB'
                : p.measurements.length < 2
                  ? '至少需要两个测量'
                  : '正在处理…'}
            </TooltipContent>
          </Tooltip>
          <Button size="sm" onClick={p.onClose} onMouseDown={(event) => event.preventDefault()}>
            完成
          </Button>
        </DialogFooter>
      </DialogSurface>
    </Dialog>
  )
}
