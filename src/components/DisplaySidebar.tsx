import { useCallback, useEffect } from 'react'
import { Check, ChevronLeft, ChevronRight, Contrast, Maximize2, Play, Square } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useSessionStore } from '../stores/sessionStore'
import { blinkNext, blinkPrev, blinkSetFrame, blinkSetSpeed } from '../lib/tauri'
import { Field } from './ui/form'
import { Select } from './ui/select'
import { Slider } from './ui/slider'
import { Panel } from './ui/surface'
import { IconButton, Tooltip, TooltipContent, TooltipTrigger } from './ui/tooltip'

interface DisplaySidebarProps {
  stretchMode: 'linear' | 'asinh'
  onStretchModeChange: (mode: 'linear' | 'asinh') => void
  inverted: boolean
  onInvertedChange: (inverted: boolean) => void
  onFitView: () => void
}

export function DisplaySidebar({
  stretchMode,
  onStretchModeChange,
  inverted,
  onInvertedChange,
  onFitView,
}: DisplaySidebarProps) {
  // 精确订阅:currentFrameIndex 每 tick 变化仅刷新本栏,不触发无关字段更新
  const {
    frames,
    currentFrameIndex,
    speedMs,
    isPlaying,
    blinkPrep,
    frameAnalyses,
    blinkAlignment,
  } = useSessionStore(
    useShallow((s) => ({
      frames: s.frames,
      currentFrameIndex: s.currentFrameIndex,
      speedMs: s.speedMs,
      isPlaying: s.isPlaying,
      blinkPrep: s.blinkPrep,
      frameAnalyses: s.frameAnalyses,
      blinkAlignment: s.blinkAlignment,
    })),
  )
  const canAlign =
    frames.length >= 2 &&
    frames.every((_, index) => frameAnalyses[index]?.solution?.status === 'accepted')

  const selectFrame = useCallback(async (index: number) => {
    if (useSessionStore.getState().isPlaying) return // 播放中忽略手动切帧
    try {
      useSessionStore.getState().setBlinkState(await blinkSetFrame(index))
    } catch {
      /* ignore transient native errors */
    }
  }, [])

  const changeFrame = useCallback(async (direction: 'previous' | 'next') => {
    if (useSessionStore.getState().isPlaying) return // 播放中忽略手动切帧
    try {
      const state = useSessionStore.getState()
      state.setBlinkState(direction === 'previous' ? await blinkPrev() : await blinkNext())
    } catch {
      /* ignore transient native errors */
    }
  }, [])

  // 播放/暂停完全由前端本地驱动(播放索引在 App 侧 rAF 循环),不再经过 blinkToggle IPC
  const toggleBlink = useCallback(() => {
    const state = useSessionStore.getState()
    state.setPlaying(!state.isPlaying)
  }, [])

  const setSpeed = useCallback((value: number) => {
    const bounded = Math.min(1000, Math.max(50, value))
    useSessionStore.getState().setSpeedMs(bounded)
    void blinkSetSpeed(bounded).catch(() => {
      /* ignore transient native errors */
    })
  }, [])

  useEffect(() => {
    if (frames.length < 2) return

    const handleKeyDown = (event: KeyboardEvent) => {
      const target = event.target
      // 模态弹窗打开或焦点在表单控件（输入/选择/滑杆/富文本）上时，按键交给控件自身处理
      if (
        document.querySelector('[aria-modal="true"]') ||
        (target instanceof HTMLElement &&
          target.closest(
            'input, select, textarea, [role="slider"], [role="combobox"], [contenteditable]:not([contenteditable="false"])',
          ))
      ) {
        return
      }

      // 焦点落在普通按钮上时：空格保留给按钮激活（键盘无障碍），仅方向键仍作为快捷键，
      // 防止按钮残留焦点时方向键触发浏览器原生焦点移动
      if (event.code === 'Space' && target instanceof HTMLElement && target.closest('button')) {
        return
      }

      if (event.code === 'Space') {
        if (event.repeat) return
        event.preventDefault()
        toggleBlink()
        return
      }

      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault()
        void changeFrame(event.key === 'ArrowLeft' ? 'previous' : 'next')
        return
      }

      if (event.key === 'ArrowUp' || event.key === 'ArrowDown') {
        event.preventDefault()
        const currentSpeed = useSessionStore.getState().speedMs
        setSpeed(currentSpeed + (event.key === 'ArrowUp' ? -50 : 50))
      }
    }

    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [changeFrame, frames.length, setSpeed, toggleBlink])

  return (
    <Panel className="w-60 shrink-0 border-l border-sky-hairline" aria-label="显示与帧控制">
      <section className="space-y-3 border-b border-sky-hairline px-3 py-3">
        <Field label="拉伸" htmlFor="display-stretch">
          <Select
            id="display-stretch"
            value={stretchMode}
            options={[
              { value: 'linear', label: '线性' },
              { value: 'asinh', label: 'Asinh' },
            ]}
            onValueChange={(value) => onStretchModeChange(value as 'linear' | 'asinh')}
            title="ZScale 自动拉伸"
          />
        </Field>
        <div className="grid grid-cols-2 gap-1.5">
          <IconButton
            variant="ghost"
            className="h-8 w-full"
            onClick={onFitView}
            label="适应窗口"
            tooltip="适应窗口"
          >
            <Maximize2 size={14} />
          </IconButton>
          <IconButton
            variant={inverted ? 'tool' : 'ghost'}
            className="h-8 w-full"
            onClick={() => onInvertedChange(!inverted)}
            aria-pressed={inverted}
            label="反色"
            tooltip={inverted ? '亮星暗背景' : '暗星亮背景'}
          >
            <Contrast size={14} />
          </IconButton>
        </div>
      </section>

      <section className="flex min-h-0 flex-1 flex-col">
        <div className="flex h-8 shrink-0 items-center justify-between border-b border-sky-hairline px-3">
          <span className="text-label text-sky-ink-subtle">帧</span>
          <span className="text-caption-mono text-sky-ink-tertiary">{frames.length}</span>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto">
          {frames.map((frame, index) => (
            <button
              key={frame.path || index}
              onClick={() => selectFrame(index)}
              aria-current={index === currentFrameIndex ? 'true' : undefined}
              className={`w-full border-b border-sky-hairline px-3 py-1.5 text-left transition-colors ${
                index === currentFrameIndex
                  ? 'bg-sky-selection text-sky-ink'
                  : 'text-sky-ink-muted hover:bg-sky-surface-2 hover:text-sky-ink'
              }`}
            >
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-body-sm">{frame.label}</span>
                {frame.solved && (
                  <Tooltip>
                    <TooltipTrigger asChild>
                      <span
                        role="img"
                        className="inline-flex shrink-0 text-sky-success"
                        aria-label="已归算"
                      >
                        <Check size={13} />
                      </span>
                    </TooltipTrigger>
                    <TooltipContent side="left">已归算</TooltipContent>
                  </Tooltip>
                )}
              </div>
              <div className="mt-0.5 text-caption-mono text-sky-ink-tertiary">
                {frame.width}×{frame.height}
              </div>
            </button>
          ))}
        </div>
      </section>

      {frames.length >= 2 && (
        <section className="shrink-0 border-t border-sky-hairline px-3 py-3">
          <div className="mb-2 flex items-center justify-between">
            <Tooltip>
              <TooltipTrigger asChild>
                <span className="text-label text-sky-ink-subtle">闪烁</span>
              </TooltipTrigger>
              <TooltipContent side="left">Space 播放/暂停 · ← → 切帧 · ↑ ↓ 速度</TooltipContent>
            </Tooltip>
            <span className="text-caption-mono text-sky-ink-muted">
              {currentFrameIndex + 1}/{frames.length}
            </span>
          </div>

          <div className="grid grid-cols-3 gap-1.5">
            <IconButton
              variant="ghost"
              className="h-8 w-full"
              onClick={() => changeFrame('previous')}
              disabled={isPlaying}
              label="上一帧"
              tooltip={isPlaying ? '播放中无法切帧' : '上一帧（←）'}
            >
              <ChevronLeft size={15} />
            </IconButton>
            <IconButton
              variant={isPlaying ? 'tool' : 'ghost'}
              className="h-8 w-full"
              onClick={toggleBlink}
              disabled={blinkPrep != null}
              label={isPlaying ? '停止闪烁' : '开始闪烁'}
              tooltip={
                blinkPrep != null
                  ? `闪图准备中 ${blinkPrep.loaded}/${blinkPrep.total}`
                  : isPlaying
                    ? '停止（Space）'
                    : '播放（Space）'
              }
            >
              {blinkPrep != null ? (
                <span className="text-caption-mono">
                  {blinkPrep.loaded}/{blinkPrep.total}
                </span>
              ) : isPlaying ? (
                <Square size={13} />
              ) : (
                <Play size={14} />
              )}
            </IconButton>
            <IconButton
              variant="ghost"
              className="h-8 w-full"
              onClick={() => changeFrame('next')}
              disabled={isPlaying}
              label="下一帧"
              tooltip={isPlaying ? '播放中无法切帧' : '下一帧（→）'}
            >
              <ChevronRight size={15} />
            </IconButton>
          </div>

          <div className="mt-3 flex items-center gap-2">
            <Slider
              aria-label="闪烁速度（↑ ↓）"
              value={[speedMs]}
              min={50}
              max={1000}
              step={50}
              onValueChange={([value]) => setSpeed(value)}
            />
            <span className="w-12 shrink-0 text-right text-caption-mono text-sky-ink-subtle">
              {speedMs} ms
            </span>
          </div>

          <div className="mt-3">
            <Field label="对齐" htmlFor="blink-alignment">
              <Select
                id="blink-alignment"
                value={blinkAlignment}
                options={[
                  { value: 'raw', label: '原始像素' },
                  { value: 'wcs', label: 'WCS 对齐', disabled: !canAlign },
                ]}
                onValueChange={(value) => {
                  const mode = value as 'raw' | 'wcs'
                  if (mode === 'wcs' && !canAlign) return
                  useSessionStore.getState().setBlinkAlignment(mode, currentFrameIndex)
                }}
                disabled={isPlaying}
                title={!canAlign ? '需要整组 WCS' : '对齐到参考帧'}
              />
            </Field>
          </div>
        </section>
      )}
    </Panel>
  )
}
