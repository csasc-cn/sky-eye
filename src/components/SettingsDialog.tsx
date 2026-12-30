import { useCallback, useEffect, useRef, useState } from 'react'
import { getVersion } from '@tauri-apps/api/app'
import { open, save as saveDialog } from '@tauri-apps/plugin-dialog'
import { openUrl } from '@tauri-apps/plugin-opener'
import { relaunch } from '@tauri-apps/plugin-process'
import { check } from '@tauri-apps/plugin-updater'
import { Copy, Download, ExternalLink, RefreshCw, Trash2, Upload, X } from 'lucide-react'
import {
  cancelGaiaDownload,
  downloadGaiaOffline,
  importGaiaLocalCatalog,
  listGaiaLocalCatalogs,
  loadAppConfigFile,
  removeGaiaLocalCatalog,
  saveAppConfigFile,
  getStorageLayout,
  type AppConfig,
  type GaiaDownloadProgress,
  type GaiaLocalCatalog,
  type MpcorbManifest,
} from '../lib/tauri'
import { Button } from './ui/button'
import { Dialog, DialogSurface } from './ui/dialog'
import { Checkbox, Field, Input } from './ui/form'
import { Progress } from './ui/progress'
import { Select } from './ui/select'

interface Props {
  config: AppConfig | null
  mpcorb: MpcorbManifest | null
  mpcorbBusy: boolean
  onClose: () => void
  onSave: (config: AppConfig) => Promise<void>
  onUpdateMpcorb: () => Promise<void>
  onImportMpcorb: (sourcePath: string) => Promise<void>
}

type Tab = 'station' | 'instrument' | 'reduction' | 'photometry' | 'data' | 'about'

const tabs: Array<{ id: Tab; label: string }> = [
  { id: 'station', label: '台站' },
  { id: 'instrument', label: '仪器' },
  { id: 'reduction', label: '归算' },
  { id: 'photometry', label: '光度与报告' },
  { id: 'data', label: '数据与更新' },
  { id: 'about', label: '关于' },
]

const dateObsOptions = [
  { value: 'start', label: '曝光开始' },
  { value: 'midpoint', label: '曝光中点' },
  { value: 'end', label: '曝光结束' },
]

const exposureUnitOptions = [
  { value: 'seconds', label: '秒' },
  { value: 'milliseconds', label: '毫秒' },
  { value: 'minutes', label: '分钟' },
]

const plateModelOptions = [
  { value: 'linear', label: '线性' },
  { value: 'quadratic', label: '二次' },
  { value: 'cubic', label: '三次' },
]

const apertureModeOptions = [
  { value: 'adaptive', label: '自适应 FWHM' },
  { value: 'fixed', label: '固定像素' },
]

const reportFormatOptions = [
  { value: 'ades2022_psv', label: 'ADES 2022 PSV' },
  { value: 'mpc1992_80_column', label: 'MPC 80-column' },
]

const jplModeOptions = [
  { value: 'auto', label: '自动' },
  { value: 'offline', label: '离线' },
]

const gaiaModeOptions = [
  { value: 'auto', label: '自动' },
  { value: 'offline', label: '离线' },
  { value: 'online', label: '在线' },
]

const gaiaProviderOptions = [
  { value: 'vizier_france', label: '法国 VizieR' },
  { value: 'vizier_japan', label: '日本 VizieR' },
  { value: 'vizier_india', label: '印度 VizieR' },
  { value: 'vizier_russia', label: '俄罗斯 VizieR' },
  { value: 'vizier_china', label: '中国 VizieR' },
  { value: 'vizier_usa', label: '美国 VizieR' },
  { value: 'vizier_south_africa', label: '南非 VizieR' },
  { value: 'esa', label: 'ESA Gaia Archive' },
]

const GAIA_ARCHIVE_URL = 'https://gea.esac.esa.int/archive/'

function gaiaOfflineQuery(ra: number, dec: number, radius: number, maxRows: number) {
  return `SELECT TOP ${maxRows}
  source_id, ra, dec, ra_error, dec_error,
  pmra, pmdec, pmra_error, pmdec_error,
  ra_dec_corr, parallax, parallax_error,
  ruwe, duplicated_source, astrometric_params_solved,
  phot_g_mean_mag
FROM gaiadr3.gaia_source
WHERE phot_g_mean_mag IS NOT NULL
  AND 1=CONTAINS(
    POINT('ICRS', ra, dec),
    CIRCLE('ICRS', ${ra.toFixed(6)}, ${dec.toFixed(6)}, ${radius.toFixed(4)})
  )
ORDER BY phot_g_mean_mag ASC`
}

function formatDownloadBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KiB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MiB`
}

const referenceBandOptions: Array<{
  value: AppConfig['photometry']['reference_band']
  label: string
  column: string
}> = [
  { value: 'G', label: 'G (Gaia)', column: 'Gmag' },
  { value: 'g', label: 'g (Pan-STARRS)', column: 'gmag' },
  { value: 'r', label: 'r (Pan-STARRS)', column: 'rmag' },
  { value: 'i', label: 'i (Pan-STARRS)', column: 'imag' },
  { value: 'z', label: 'z (Pan-STARRS)', column: 'zmag' },
]

const reportBandOptions = [
  { value: 'C', label: 'Clear / None', system: 'MPC Clear' },
  { value: 'U', label: 'U (Johnson)', system: 'Johnson' },
  { value: 'B', label: 'B (Johnson)', system: 'Johnson' },
  { value: 'V', label: 'V (Johnson)', system: 'Johnson' },
  { value: 'R', label: 'R (Cousins)', system: 'Cousins' },
  { value: 'I', label: 'I (Cousins)', system: 'Cousins' },
  { value: 'u', label: 'u (Sloan)', system: 'Sloan' },
  { value: 'g', label: 'g (Sloan)', system: 'Sloan' },
  { value: 'r', label: 'r (Sloan)', system: 'Sloan' },
  { value: 'i', label: 'i (Sloan)', system: 'Sloan' },
  { value: 'z', label: 'z (Sloan)', system: 'Sloan' },
]

function optionalNumber(value: string): number | undefined {
  if (!value.trim()) return undefined
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : undefined
}

function listValue(value: string): string[] {
  return value
    .split(/[,，\n]/)
    .map((item) => item.trim())
    .filter(Boolean)
}

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean
  onChange: (value: boolean) => void
  label: string
}) {
  return (
    <label className="flex h-8 cursor-pointer items-center gap-2">
      <Checkbox checked={checked} onChange={(event) => onChange(event.target.checked)} />
      <span className="text-body-sm text-sky-ink-muted">{label}</span>
    </label>
  )
}

function updaterErrorMessage(reason: unknown) {
  const message = String(reason)
  const normalized = message.toLowerCase()
  if (
    normalized.includes('endpoint') ||
    normalized.includes('pubkey') ||
    normalized.includes('public key')
  ) {
    return '自动更新尚未配置：需要在发行版中嵌入更新地址和 updater 签名公钥。'
  }
  return `检查更新失败：${message}`
}

export function SettingsDialog({
  config,
  mpcorb,
  mpcorbBusy,
  onClose,
  onSave,
  onUpdateMpcorb,
  onImportMpcorb,
}: Props) {
  const [draft, setDraft] = useState<AppConfig | null>(null)
  const [tab, setTab] = useState<Tab>('station')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [appVersion, setAppVersion] = useState('读取中…')
  const [updateStatus, setUpdateStatus] = useState<
    'idle' | 'checking' | 'current' | 'available' | 'installing' | 'error'
  >('idle')
  const [availableUpdate, setAvailableUpdate] = useState<Awaited<ReturnType<typeof check>>>(null)
  const [updateMessage, setUpdateMessage] = useState('')
  const [updateProgress, setUpdateProgress] = useState<number | null>(null)
  const [mpcorbError, setMpcorbError] = useState<string | null>(null)
  const [gaiaCatalogs, setGaiaCatalogs] = useState<GaiaLocalCatalog[]>([])
  const [gaiaCatalogError, setGaiaCatalogError] = useState<string | null>(null)
  const [gaiaCatalogBusy, setGaiaCatalogBusy] = useState(false)
  const [gaiaCopyMessage, setGaiaCopyMessage] = useState('')
  const [downloadRa, setDownloadRa] = useState(0)
  const [downloadDec, setDownloadDec] = useState(0)
  const [downloadRadius, setDownloadRadius] = useState(0.5)
  const [downloadMaxRows, setDownloadMaxRows] = useState(20_000)
  const [downloadBusy, setDownloadBusy] = useState(false)
  const [downloadId, setDownloadId] = useState<string | null>(null)
  const [downloadProgress, setDownloadProgress] = useState<GaiaDownloadProgress | null>(null)
  const downloadCancelRequested = useRef(false)
  const checkedUpdate = useRef(false)
  const openConfigFile = async () => {
    try {
      const layout = await getStorageLayout()
      const selected = await open({
        multiple: false,
        defaultPath: layout.presets_dir,
        filters: [{ name: 'Sky Eye 配置', extensions: ['json'] }],
      })
      if (!selected || Array.isArray(selected)) return
      const next = await loadAppConfigFile(selected)
      setDraft(next)
      setError(null)
    } catch (reason) {
      setError(`无法导入配置：${String(reason)}`)
    }
  }

  const saveConfigFile = async () => {
    if (!draft) return
    const value = draft
    try {
      const layout = await getStorageLayout()
      const destination = await saveDialog({
        defaultPath: `${layout.presets_dir}/${value.station.mpc_code || 'SkyEye'}.json`,
        filters: [{ name: 'Sky Eye 配置', extensions: ['json'] }],
      })
      if (!destination) return
      await saveAppConfigFile(destination, value)
      setError(null)
    } catch (reason) {
      setError(`无法导出配置：${String(reason)}`)
    }
  }

  const checkSoftwareUpdate = useCallback(async () => {
    setUpdateStatus('checking')
    setUpdateMessage('正在连接更新服务…')
    setUpdateProgress(null)
    try {
      const update = await check({ timeout: 15_000 })
      setAvailableUpdate(update)
      if (update) {
        setUpdateStatus('available')
        setUpdateMessage(`发现 Sky Eye ${update.version}`)
      } else {
        setUpdateStatus('current')
        setUpdateMessage('当前已经是最新版本。')
      }
    } catch (reason) {
      setAvailableUpdate(null)
      setUpdateStatus('error')
      setUpdateMessage(updaterErrorMessage(reason))
    }
  }, [])

  const installSoftwareUpdate = useCallback(async () => {
    if (!availableUpdate) return
    setUpdateStatus('installing')
    setUpdateMessage(`正在下载 Sky Eye ${availableUpdate.version}…`)
    let downloaded = 0
    let total = 0
    try {
      await availableUpdate.downloadAndInstall((event) => {
        if (event.event === 'Started') {
          total = event.data.contentLength ?? 0
        } else if (event.event === 'Progress') {
          downloaded += event.data.chunkLength
          setUpdateProgress(total > 0 ? Math.min(100, (downloaded / total) * 100) : null)
        } else if (event.event === 'Finished') {
          setUpdateProgress(100)
        }
      })
      setUpdateMessage('更新已安装，正在重新启动…')
      await relaunch()
    } catch (reason) {
      setUpdateStatus('error')
      setUpdateMessage(`安装更新失败：${String(reason)}`)
    }
  }, [availableUpdate])

  const updateMpcorbDatabase = useCallback(async () => {
    setMpcorbError(null)
    try {
      await onUpdateMpcorb()
    } catch (reason) {
      setMpcorbError(String(reason))
    }
  }, [onUpdateMpcorb])

  const importMpcorbDatabase = useCallback(async () => {
    setMpcorbError(null)
    try {
      const selected = await open({
        title: '选择 MPCORB 压缩星表（MPCORB.DAT.gz）',
        multiple: false,
        filters: [{ name: 'Gzip 压缩星表', extensions: ['gz', 'GZ'] }],
      })
      if (typeof selected !== 'string') return
      await onImportMpcorb(selected)
    } catch (reason) {
      setMpcorbError(String(reason))
    }
  }, [onImportMpcorb])

  const refreshGaiaCatalogs = useCallback(async () => {
    try {
      setGaiaCatalogs(await listGaiaLocalCatalogs())
      setGaiaCatalogError(null)
    } catch (reason) {
      setGaiaCatalogError(`无法读取离线星表：${String(reason)}`)
    }
  }, [])

  const importGaiaCatalog = useCallback(async () => {
    setGaiaCatalogError(null)
    setGaiaCatalogBusy(true)
    try {
      const selected = await open({
        title: '选择 Gaia DR3 离线星表',
        multiple: false,
        filters: [
          {
            name: 'Gaia 星表（CSV / TSV / VOTable / JSON / gzip）',
            extensions: ['csv', 'tsv', 'txt', 'vot', 'xml', 'json', 'gz'],
          },
        ],
      })
      if (typeof selected !== 'string') return
      await importGaiaLocalCatalog(selected)
      await refreshGaiaCatalogs()
    } catch (reason) {
      setGaiaCatalogError(`导入失败：${String(reason)}`)
    } finally {
      setGaiaCatalogBusy(false)
    }
  }, [refreshGaiaCatalogs])

  const deleteGaiaCatalog = useCallback(
    async (id: string) => {
      setGaiaCatalogError(null)
      setGaiaCatalogBusy(true)
      try {
        await removeGaiaLocalCatalog(id)
        await refreshGaiaCatalogs()
      } catch (reason) {
        setGaiaCatalogError(`删除失败：${String(reason)}`)
      } finally {
        setGaiaCatalogBusy(false)
      }
    },
    [refreshGaiaCatalogs],
  )

  const copyGaiaDownloadQuery = useCallback(async () => {
    try {
      await navigator.clipboard.writeText(
        gaiaOfflineQuery(downloadRa, downloadDec, downloadRadius, downloadMaxRows),
      )
      setGaiaCopyMessage('已复制，可在 Gaia Archive 的 Query 页面粘贴运行。')
      setGaiaCatalogError(null)
    } catch (reason) {
      setGaiaCopyMessage('')
      setGaiaCatalogError(`复制失败：${String(reason)}`)
    }
  }, [downloadDec, downloadMaxRows, downloadRa, downloadRadius])

  const startGaiaDownload = useCallback(async () => {
    const id = `gaia-download-${Date.now()}-${Math.random().toString(36).slice(2)}`
    downloadCancelRequested.current = false
    setDownloadId(id)
    setDownloadBusy(true)
    setDownloadProgress(null)
    setGaiaCatalogError(null)
    setGaiaCopyMessage('')
    try {
      await downloadGaiaOffline(
        id,
        {
          ra_deg: downloadRa,
          dec_deg: downloadDec,
          radius_deg: downloadRadius,
          max_rows: downloadMaxRows,
        },
        setDownloadProgress,
      )
      await refreshGaiaCatalogs()
      setGaiaCopyMessage('Gaia 数据已下载并保存为本地星表。')
    } catch (reason) {
      if (downloadCancelRequested.current) {
        setGaiaCopyMessage('下载已取消，未保存不完整的数据。')
      } else {
        setGaiaCatalogError(`ESA 下载失败：${String(reason)}`)
      }
    } finally {
      setDownloadBusy(false)
      setDownloadId(null)
      setDownloadProgress(null)
      downloadCancelRequested.current = false
    }
  }, [downloadDec, downloadMaxRows, downloadRa, downloadRadius, refreshGaiaCatalogs])

  const cancelActiveGaiaDownload = useCallback(async () => {
    if (!downloadId) return
    downloadCancelRequested.current = true
    setDownloadProgress((current) => (current ? { ...current, message: '正在取消下载…' } : current))
    try {
      await cancelGaiaDownload(downloadId)
    } catch (reason) {
      setGaiaCatalogError(`取消失败：${String(reason)}`)
    }
  }, [downloadId])

  useEffect(() => {
    if (!config) return
    setDraft(structuredClone(config))
  }, [config])

  useEffect(() => {
    void refreshGaiaCatalogs()
  }, [refreshGaiaCatalogs])

  useEffect(() => {
    void getVersion()
      .then(setAppVersion)
      .catch(() => setAppVersion('未知'))
  }, [])

  useEffect(() => {
    if (tab !== 'about' || checkedUpdate.current) return
    checkedUpdate.current = true
    void checkSoftwareUpdate()
  }, [checkSoftwareUpdate, tab])

  if (!draft)
    return (
      <Dialog aria-modal="true" aria-labelledby="settings-loading-title">
        <DialogSurface className="w-[360px] p-5">
          <div className="flex items-center justify-between">
            <h2 id="settings-loading-title" className="text-heading text-sky-ink">
              软件设置
            </h2>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭设置">
              <X size={15} />
            </Button>
          </div>
          <p className="mt-3 text-body-sm text-sky-ink-subtle">配置尚未加载。</p>
        </DialogSurface>
      </Dialog>
    )

  const dirty = JSON.stringify(draft) !== JSON.stringify(config)

  const selectTab = (next: Tab) => {
    setError(null)
    setTab(next)
  }

  const save = async () => {
    setError(null)
    setSaving(true)
    try {
      await onSave(draft)
      onClose()
    } catch (reason) {
      setError(String(reason))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog aria-modal="true" aria-labelledby="settings-title">
      <DialogSurface className="h-[min(720px,calc(100vh-56px))] w-[min(920px,calc(100vw-32px))] flex-row">
        <aside className="flex w-52 shrink-0 flex-col border-r border-sky-hairline bg-sky-surface-1">
          <div className="flex h-14 items-center px-4">
            <h2 id="settings-title" className="text-heading text-sky-ink">
              软件设置
            </h2>
          </div>
          <nav className="flex-1 space-y-0.5 px-2 py-1" aria-label="设置分类">
            {tabs.map((item) => {
              return (
                <button
                  key={item.id}
                  onClick={() => selectTab(item.id)}
                  aria-current={tab === item.id ? 'page' : undefined}
                  className={`h-8 w-full rounded-lg px-3 text-left text-body-sm transition-colors ${
                    tab === item.id
                      ? 'bg-sky-surface-3 text-sky-ink'
                      : 'text-sky-ink-subtle hover:bg-sky-surface-2 hover:text-sky-ink'
                  }`}
                >
                  {item.label}
                </button>
              )
            })}
          </nav>
        </aside>

        <div className="flex min-w-0 flex-1 flex-col bg-sky-canvas">
          <header className="flex h-14 shrink-0 items-center justify-between border-b border-sky-hairline px-6">
            <div className="text-heading text-sky-ink">
              {tabs.find((item) => item.id === tab)?.label}
            </div>
            <Button variant="ghost" size="icon" onClick={onClose} aria-label="关闭设置">
              <X size={15} />
            </Button>
          </header>

          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-6">
            {tab === 'station' && (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-3 text-section text-sky-ink">观测地点</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="MPC 台站代码">
                      <Input
                        className="font-mono uppercase"
                        maxLength={3}
                        value={draft.station.mpc_code}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: { ...draft.station, mpc_code: e.target.value.toUpperCase() },
                          })
                        }
                        placeholder="F51"
                      />
                    </Field>
                    <Field label="台站名称" className="col-span-2">
                      <Input
                        value={draft.station.name}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: { ...draft.station, name: e.target.value },
                          })
                        }
                      />
                    </Field>
                    <Field label="经度 · 东经为正">
                      <Input
                        type="number"
                        step="0.0001"
                        value={draft.station.longitude_deg_east ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              longitude_deg_east: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="纬度 · 北纬为正">
                      <Input
                        type="number"
                        step="0.0001"
                        value={draft.station.latitude_deg ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              latitude_deg: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="海拔 · m">
                      <Input
                        type="number"
                        value={draft.station.altitude_m ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              altitude_m: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="DUT1 · s">
                      <Input
                        type="number"
                        min="-1"
                        max="1"
                        step="0.001"
                        value={draft.station.dut1_seconds ?? ''}
                        onChange={(e) => {
                          const dut1 = optionalNumber(e.target.value)
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              dut1_seconds: dut1,
                              eop_updated_unix:
                                dut1 == null ? undefined : Math.floor(Date.now() / 1000),
                            },
                          })
                        }}
                      />
                    </Field>
                  </div>
                </section>
                <section className="border-t border-sky-hairline pt-5">
                  <h3 className="mb-3 text-section text-sky-ink">署名与设备</h3>
                  <div className="grid grid-cols-2 gap-3">
                    <Field label="提交者">
                      <Input
                        value={draft.submitter}
                        onChange={(e) => setDraft({ ...draft, submitter: e.target.value })}
                      />
                    </Field>
                    <Field label="探测器">
                      <Input
                        value={draft.station.detector}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: { ...draft.station, detector: e.target.value },
                          })
                        }
                        placeholder="CCD / CMOS"
                      />
                    </Field>
                    <Field label="观测者">
                      <Input
                        title="多人使用逗号分隔"
                        value={draft.station.observer_names.join(', ')}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              observer_names: listValue(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="测量者">
                      <Input
                        title="多人使用逗号分隔"
                        value={draft.station.measurer_names.join(', ')}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              measurer_names: listValue(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="望远镜描述" className="col-span-2">
                      <Input
                        value={draft.station.telescope ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: { ...draft.station, telescope: e.target.value || undefined },
                          })
                        }
                        placeholder="1.8-m f/4.4 Ritchey-Chretien + CCD"
                      />
                    </Field>
                    <Field label="口径 · m">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.station.aperture_m ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              aperture_m: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="焦比">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.station.focal_ratio ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            station: {
                              ...draft.station,
                              focal_ratio: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                </section>
              </div>
            )}

            {tab === 'instrument' && (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-3 text-section text-sky-ink">比例与方向</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="焦距 · mm">
                      <Input
                        type="number"
                        value={draft.instrument.focal_length_mm ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              focal_length_mm: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="焦距容差 · %">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.instrument.focal_length_tolerance_percent}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              focal_length_tolerance_percent: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="指向容差 · arcmin">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.instrument.pointing_tolerance_arcmin}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              pointing_tolerance_arcmin: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="像元宽 · μm">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.instrument.pixel_width_um ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              pixel_width_um: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="像元高 · μm">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.instrument.pixel_height_um ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              pixel_height_um: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="饱和值 · ADU">
                      <Input
                        type="number"
                        value={draft.instrument.saturation_adu ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              saturation_adu: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="默认位置角 · deg">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.instrument.position_angle_deg ?? ''}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              position_angle_deg: optionalNumber(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="位置角容差 · deg">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.instrument.position_angle_tolerance_deg}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            instrument: {
                              ...draft.instrument,
                              position_angle_tolerance_deg: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                  <div className="mt-3 grid grid-cols-3 gap-3">
                    <Check
                      checked={draft.instrument.flip_horizontal}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          instrument: { ...draft.instrument, flip_horizontal: value },
                        })
                      }
                      label="水平翻转"
                    />
                    <Check
                      checked={draft.instrument.flip_vertical}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          instrument: { ...draft.instrument, flip_vertical: value },
                        })
                      }
                      label="垂直翻转"
                    />
                    <Check
                      checked={draft.instrument.auto_rotate_pierside}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          instrument: { ...draft.instrument, auto_rotate_pierside: value },
                        })
                      }
                      label="读取 PIERSIDE"
                    />
                  </div>
                </section>
                <section className="border-t border-sky-hairline pt-5">
                  <h3 className="mb-3 text-section text-sky-ink">FITS 时间</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="DATE-OBS 表示">
                      <Select
                        value={draft.time.date_obs_reference}
                        options={dateObsOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            time: {
                              ...draft.time,
                              date_obs_reference: value as AppConfig['time']['date_obs_reference'],
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="曝光时间单位">
                      <Select
                        value={draft.time.exposure_unit}
                        options={exposureUnitOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            time: {
                              ...draft.time,
                              exposure_unit: value as AppConfig['time']['exposure_unit'],
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="时间精度 · s">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.time.precision_seconds}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            time: { ...draft.time, precision_seconds: Number(e.target.value) },
                          })
                        }
                      />
                    </Field>
                    <Field label="加到 Header 的 UTC 修正 · h">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.time.utc_offset_hours}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            time: { ...draft.time, utc_offset_hours: Number(e.target.value) },
                          })
                        }
                      />
                    </Field>
                    <Field label="快门延迟 · s">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.time.shutter_delay_seconds}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            time: { ...draft.time, shutter_delay_seconds: Number(e.target.value) },
                          })
                        }
                      />
                    </Field>
                    <Check
                      checked={draft.time.check_after_loading}
                      onChange={(value) =>
                        setDraft({ ...draft, time: { ...draft.time, check_after_loading: value } })
                      }
                      label="加载后检查时间"
                    />
                  </div>
                </section>
              </div>
            )}

            {tab === 'reduction' && (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-3 text-section text-sky-ink">星点提取</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="检测阈值 · σ">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.reduction.detection_sigma}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              detection_sigma: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="最小 FWHM · px">
                      <Input
                        type="number"
                        step="0.05"
                        value={draft.reduction.minimum_fwhm_px}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              minimum_fwhm_px: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                </section>
                <section className="border-t border-sky-hairline pt-5">
                  <h3 className="mb-3 text-section text-sky-ink">Gaia DR3 匹配</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="亮端限制 · G">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.reduction.catalog_bright_limit_mag}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              catalog_bright_limit_mag: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="暗端限制 · G">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.reduction.catalog_faint_limit_mag}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              catalog_faint_limit_mag: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="最多参考星">
                      <Input
                        type="number"
                        value={draft.reduction.maximum_reference_stars}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              maximum_reference_stars: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="位置残差上限 · arcsec">
                      <Input
                        type="number"
                        step="0.05"
                        value={draft.reduction.astrometric_residual_limit_arcsec}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              astrometric_residual_limit_arcsec: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="WCS 模型">
                      <Select
                        value={draft.reduction.plate_model}
                        options={plateModelOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            reduction: {
                              ...draft.reduction,
                              plate_model: value as AppConfig['reduction']['plate_model'],
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                </section>
              </div>
            )}

            {tab === 'photometry' && (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-3 text-section text-sky-ink">REFCAT2 定标</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="参考星表波段">
                      <Select
                        value={draft.photometry.reference_band}
                        options={referenceBandOptions.map((option) => ({
                          value: option.value,
                          label: option.label,
                        }))}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              reference_band: value as AppConfig['photometry']['reference_band'],
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="孔径模式">
                      <Select
                        value={draft.photometry.aperture_mode}
                        options={apertureModeOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              aperture_mode: value as 'adaptive' | 'fixed',
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="孔径 · FWHM 倍数">
                      <Input
                        type="number"
                        step="0.1"
                        disabled={draft.photometry.aperture_mode !== 'adaptive'}
                        value={draft.photometry.aperture_fwhm_multiplier}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              aperture_fwhm_multiplier: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="固定孔径 · px">
                      <Input
                        type="number"
                        step="0.1"
                        disabled={draft.photometry.aperture_mode !== 'fixed'}
                        value={draft.photometry.fixed_aperture_radius_px}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              fixed_aperture_radius_px: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="固定孔径间隔 · px">
                      <Input
                        type="number"
                        step="0.1"
                        disabled={draft.photometry.aperture_mode !== 'fixed'}
                        value={draft.photometry.aperture_gap_px}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              aperture_gap_px: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="天光环内径 · FWHM">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.photometry.sky_annulus_inner_fwhm}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              sky_annulus_inner_fwhm: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="天光环外径 · FWHM">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.photometry.sky_annulus_outer_fwhm}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              sky_annulus_outer_fwhm: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="最少参考星">
                      <Input
                        type="number"
                        value={draft.photometry.minimum_reference_stars}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              minimum_reference_stars: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="目录误差上限 · mag">
                      <Input
                        type="number"
                        step="0.01"
                        value={draft.photometry.maximum_catalog_error_mag}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              maximum_catalog_error_mag: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="拟合残差上限 · mag">
                      <Input
                        type="number"
                        step="0.05"
                        value={draft.photometry.maximum_residual_mag}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            photometry: {
                              ...draft.photometry,
                              maximum_residual_mag: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Check
                      checked={draft.photometry.fit_color_term}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          photometry: { ...draft.photometry, fit_color_term: value },
                        })
                      }
                      label="拟合颜色项"
                    />
                  </div>
                </section>
                <section className="border-t border-sky-hairline pt-5">
                  <h3 className="mb-3 text-section text-sky-ink">报告输出</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="默认格式">
                      <Select
                        value={draft.report.default_format}
                        options={reportFormatOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            report: {
                              ...draft.report,
                              default_format: value as AppConfig['report']['default_format'],
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="观测滤镜 / fltr">
                      <Select
                        className="font-mono"
                        value={draft.report.band}
                        options={reportBandOptions.map((option) => ({
                          value: option.value,
                          label: `${option.value} · ${option.label}`,
                        }))}
                        onValueChange={(value) =>
                          setDraft({ ...draft, report: { ...draft.report, band: value } })
                        }
                      />
                    </Field>
                    <Check
                      checked={draft.report.include_magnitude}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          report: { ...draft.report, include_magnitude: value },
                        })
                      }
                      label="报告包含星等"
                    />
                    <Check
                      checked={draft.report.position_precision_1e6_deg}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          report: { ...draft.report, position_precision_1e6_deg: value },
                        })
                      }
                      label="位置到 1E-6 deg"
                    />
                    <Check
                      checked={draft.report.magnitude_precision_hundredth}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          report: { ...draft.report, magnitude_precision_hundredth: value },
                        })
                      }
                      label="星等到 0.01 mag"
                    />
                    <Check
                      checked={draft.report.allow_artificial_satellites}
                      onChange={(value) =>
                        setDraft({
                          ...draft,
                          report: { ...draft.report, allow_artificial_satellites: value },
                        })
                      }
                      label="允许人造卫星"
                    />
                  </div>
                </section>
              </div>
            )}

            {tab === 'data' && (
              <div className="space-y-6">
                <section>
                  <h3 className="mb-3 text-section text-sky-ink">Gaia 参考星表</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="查询方式">
                      <Select
                        value={draft.gaia_catalog.mode}
                        options={gaiaModeOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            gaia_catalog: {
                              ...draft.gaia_catalog,
                              mode: value as AppConfig['gaia_catalog']['mode'],
                            },
                          })
                        }
                        title={
                          draft.gaia_catalog.mode === 'auto'
                            ? '自动选择可用镜像'
                            : draft.gaia_catalog.mode === 'offline'
                              ? '仅使用本地数据'
                              : '使用指定来源'
                        }
                      />
                    </Field>
                    {draft.gaia_catalog.mode === 'online' && (
                      <Field label="在线来源">
                        <Select
                          value={draft.gaia_catalog.online_provider}
                          options={gaiaProviderOptions}
                          onValueChange={(value) =>
                            setDraft({
                              ...draft,
                              gaia_catalog: {
                                ...draft.gaia_catalog,
                                online_provider:
                                  value as AppConfig['gaia_catalog']['online_provider'],
                              },
                            })
                          }
                        />
                      </Field>
                    )}
                  </div>

                  <div className="mt-4 rounded-lg border border-sky-hairline p-3">
                    <div className="flex items-center justify-between gap-4">
                      <div className="text-body-sm text-sky-ink">离线 Gaia 数据</div>
                      <Button
                        size="sm"
                        onClick={() => void importGaiaCatalog()}
                        disabled={gaiaCatalogBusy}
                        title="支持 CSV、TSV、VOTable、JSON、gzip"
                      >
                        <Upload size={13} />
                        {gaiaCatalogBusy ? '处理中…' : '导入'}
                      </Button>
                    </div>
                    {gaiaCatalogs.length > 0 && (
                      <div className="mt-3 space-y-1.5 border-t border-sky-hairline pt-3">
                        {gaiaCatalogs.map((catalog) => (
                          <div key={catalog.id} className="flex items-center justify-between gap-3">
                            <div className="min-w-0">
                              <div className="truncate text-body-sm text-sky-ink">
                                {catalog.name}
                              </div>
                              <div className="text-label text-sky-ink-tertiary">
                                {catalog.source_count.toLocaleString()} 颗参考星 · Dec{' '}
                                {catalog.dec_min_deg.toFixed(2)}° 至{' '}
                                {catalog.dec_max_deg.toFixed(2)}° · 导入于{' '}
                                {new Date(catalog.imported_unix * 1000).toLocaleString()}
                                {catalog.skipped_count > 0
                                  ? ` · 跳过 ${catalog.skipped_count} 行`
                                  : ''}
                              </div>
                            </div>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => void deleteGaiaCatalog(catalog.id)}
                              disabled={gaiaCatalogBusy}
                              aria-label={`删除 ${catalog.name}`}
                            >
                              <Trash2 size={13} />
                            </Button>
                          </div>
                        ))}
                      </div>
                    )}
                    {gaiaCatalogError && (
                      <p className="mt-2 text-label leading-4 text-sky-error">{gaiaCatalogError}</p>
                    )}
                  </div>

                  {draft.gaia_catalog.mode === 'offline' && (
                    <div className="mt-4 rounded-lg border border-sky-hairline bg-sky-surface-1 p-3">
                      <div className="text-body-sm text-sky-ink">下载 Gaia 区域数据</div>
                      <div className="mt-3 grid grid-cols-4 gap-3">
                        <Field label="中心 RA · deg">
                          <Input
                            type="number"
                            step="0.0001"
                            value={downloadRa}
                            disabled={downloadBusy}
                            onChange={(event) =>
                              setDownloadRa(
                                Math.min(
                                  359.999999,
                                  Math.max(0, optionalNumber(event.target.value) ?? 0),
                                ),
                              )
                            }
                          />
                        </Field>
                        <Field label="中心 Dec · deg">
                          <Input
                            type="number"
                            step="0.0001"
                            value={downloadDec}
                            disabled={downloadBusy}
                            onChange={(event) =>
                              setDownloadDec(
                                Math.min(
                                  90,
                                  Math.max(-90, optionalNumber(event.target.value) ?? 0),
                                ),
                              )
                            }
                          />
                        </Field>
                        <Field label="搜索半径 · deg">
                          <Input
                            type="number"
                            min="0.01"
                            max="2"
                            step="0.05"
                            value={downloadRadius}
                            disabled={downloadBusy}
                            onChange={(event) =>
                              setDownloadRadius(
                                Math.min(
                                  2,
                                  Math.max(0.01, optionalNumber(event.target.value) ?? 0.5),
                                ),
                              )
                            }
                          />
                        </Field>
                        <Field label="最多行数">
                          <Input
                            type="number"
                            min="100"
                            max="50000"
                            step="1000"
                            value={downloadMaxRows}
                            disabled={downloadBusy}
                            onChange={(event) =>
                              setDownloadMaxRows(
                                Math.min(
                                  50_000,
                                  Math.max(100, optionalNumber(event.target.value) ?? 20_000),
                                ),
                              )
                            }
                          />
                        </Field>
                      </div>
                      <div className="mt-3 flex flex-wrap items-center gap-3">
                        <Button
                          size="sm"
                          onClick={() => void startGaiaDownload()}
                          disabled={downloadBusy || gaiaCatalogBusy}
                        >
                          {downloadBusy ? (
                            <RefreshCw size={13} className="animate-spin" />
                          ) : (
                            <Download size={13} />
                          )}
                          {downloadBusy ? '下载中…' : '从 ESA 下载'}
                        </Button>
                        {downloadBusy && (
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() => void cancelActiveGaiaDownload()}
                          >
                            取消下载
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void copyGaiaDownloadQuery()}
                          disabled={downloadBusy}
                        >
                          <Copy size={13} />
                          复制查询
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => void openUrl(GAIA_ARCHIVE_URL)}
                          disabled={downloadBusy}
                        >
                          <ExternalLink size={13} />
                          打开网页
                        </Button>
                        {gaiaCopyMessage && (
                          <span className="text-label text-sky-ink-tertiary">
                            {gaiaCopyMessage}
                          </span>
                        )}
                      </div>
                      {downloadBusy && downloadProgress && (
                        <div className="mt-3 rounded-md border border-sky-hairline bg-sky-surface-2 px-3 py-2">
                          <div className="text-label text-sky-ink-muted">
                            {downloadProgress.message}
                          </div>
                          {downloadProgress.downloaded_bytes != null && (
                            <div className="mt-1 text-label text-sky-ink-tertiary">
                              {formatDownloadBytes(downloadProgress.downloaded_bytes)}
                              {downloadProgress.total_bytes
                                ? ` / ${formatDownloadBytes(downloadProgress.total_bytes)}`
                                : ''}
                            </div>
                          )}
                        </div>
                      )}
                    </div>
                  )}
                </section>
                <section className="border-t border-sky-hairline pt-5">
                  <h3 className="mb-3 text-section text-sky-ink">MPCORB</h3>
                  <div className="mb-4 flex items-start justify-between gap-5">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 rounded-full ${mpcorb ? 'bg-sky-success' : 'bg-sky-ink-tertiary'}`}
                        />
                        <span className="text-body-sm text-sky-ink">
                          {mpcorb ? '本地轨道数据库可用' : '未安装轨道数据库'}
                        </span>
                      </div>
                      {mpcorb ? (
                        <div className="mt-1.5 space-y-0.5 text-caption-mono text-sky-ink-subtle">
                          <div>
                            {mpcorb.record_count.toLocaleString()} 条轨道 · 更新于{' '}
                            {new Date(mpcorb.downloaded_unix * 1000).toLocaleString()}
                          </div>
                          <div className="break-all text-sky-ink-tertiary">
                            SHA-256 {mpcorb.sha256} · v{mpcorb.parser_version}
                          </div>
                        </div>
                      ) : null}
                      {mpcorbError && (
                        <p className="mt-2 text-label leading-4 text-sky-error">{mpcorbError}</p>
                      )}
                    </div>
                    <div className="flex shrink-0 gap-2">
                      <Button
                        size="sm"
                        onClick={() => void importMpcorbDatabase()}
                        disabled={mpcorbBusy}
                      >
                        <Upload size={13} />
                        导入
                      </Button>
                      <Button
                        size="sm"
                        onClick={() => void updateMpcorbDatabase()}
                        disabled={mpcorbBusy}
                      >
                        <RefreshCw size={13} className={mpcorbBusy ? 'animate-spin' : ''} />
                        {mpcorbBusy ? '处理中…' : mpcorb ? '更新' : '下载'}
                      </Button>
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-3">
                    <Check
                      checked={draft.data.mpcorb_auto_update}
                      onChange={(value) =>
                        setDraft({ ...draft, data: { ...draft.data, mpcorb_auto_update: value } })
                      }
                      label="启动时检查更新"
                    />
                    <Field label="最大建议年龄 · h">
                      <Input
                        type="number"
                        value={draft.data.mpcorb_max_age_hours}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            data: { ...draft.data, mpcorb_max_age_hours: Number(e.target.value) },
                          })
                        }
                      />
                    </Field>
                    <Field label="JPL 在线复核">
                      <Select
                        value={draft.data.jpl_mode}
                        options={jplModeOptions}
                        onValueChange={(value) =>
                          setDraft({
                            ...draft,
                            data: { ...draft.data, jpl_mode: value as 'auto' | 'offline' },
                          })
                        }
                      />
                    </Field>
                    <Field label="JPL 超时 · s">
                      <Input
                        type="number"
                        min="1"
                        max="60"
                        value={draft.data.jpl_timeout_seconds}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            data: { ...draft.data, jpl_timeout_seconds: Number(e.target.value) },
                          })
                        }
                      />
                    </Field>
                  </div>
                </section>
                <section className="border-t border-sky-hairline pt-5">
                  <h3 className="mb-3 text-section text-sky-ink">已知目标覆盖层</h3>
                  <div className="grid grid-cols-3 gap-3">
                    <Field label="主带显示极限 · mag">
                      <Input
                        type="number"
                        step="0.5"
                        value={draft.data.known_object_mba_limit_mag}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            data: {
                              ...draft.data,
                              known_object_mba_limit_mag: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="TNO 显示极限 · mag">
                      <Input
                        type="number"
                        step="0.5"
                        value={draft.data.known_object_tno_limit_mag}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            data: {
                              ...draft.data,
                              known_object_tno_limit_mag: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                    <Field label="预测星等偏移">
                      <Input
                        type="number"
                        step="0.1"
                        value={draft.data.known_object_magnitude_offset}
                        onChange={(e) =>
                          setDraft({
                            ...draft,
                            data: {
                              ...draft.data,
                              known_object_magnitude_offset: Number(e.target.value),
                            },
                          })
                        }
                      />
                    </Field>
                  </div>
                </section>
              </div>
            )}

            {tab === 'about' && (
              <div className="space-y-6">
                <section>
                  <div className="text-title text-sky-ink">SkyEye</div>
                  <p className="mt-1 text-caption-mono text-sky-ink-subtle">{appVersion}</p>
                </section>

                <section className="border-t border-sky-hairline pt-5">
                  <div className="mb-3 flex items-center justify-between">
                    <h3 className="text-section text-sky-ink">软件更新</h3>
                    <Button
                      variant="ghost"
                      size="sm"
                      onClick={() => void checkSoftwareUpdate()}
                      disabled={updateStatus === 'checking' || updateStatus === 'installing'}
                    >
                      <RefreshCw
                        size={13}
                        className={updateStatus === 'checking' ? 'animate-spin' : ''}
                      />
                      检查更新
                    </Button>
                  </div>
                  <div className="flex items-start gap-3">
                    <div className="min-w-0 flex-1">
                      <div
                        className={`text-body-sm ${updateStatus === 'error' ? 'text-sky-error' : 'text-sky-ink-muted'}`}
                      >
                        {updateMessage || '未检查'}
                      </div>
                      {availableUpdate?.body && (
                        <div className="mt-2 max-h-36 overflow-y-auto whitespace-pre-wrap text-label leading-5 text-sky-ink-subtle">
                          {availableUpdate.body}
                        </div>
                      )}
                      {updateStatus === 'installing' && (
                        <Progress
                          className="mt-3"
                          value={updateProgress == null ? null : updateProgress / 100}
                        />
                      )}
                    </div>
                    {updateStatus === 'available' && (
                      <Button size="sm" onClick={() => void installSoftwareUpdate()}>
                        下载并安装
                      </Button>
                    )}
                  </div>
                </section>
              </div>
            )}
          </div>

          <footer className="shrink-0 border-t border-sky-hairline bg-sky-surface-1 px-6 py-3">
            {error && <p className="mb-2 text-label leading-4 text-sky-error">{error}</p>}
            <div className="flex items-center justify-between gap-4">
              <div className="flex items-center gap-1">
                <Button variant="ghost" size="sm" onClick={openConfigFile} disabled={saving}>
                  导入配置
                </Button>
                <Button variant="ghost" size="sm" onClick={saveConfigFile} disabled={saving}>
                  导出配置
                </Button>
              </div>
              <Button
                variant="primary"
                size="sm"
                onClick={save}
                disabled={!dirty || saving || !!error}
              >
                {saving ? '保存中…' : '保存'}
              </Button>
            </div>
          </footer>
        </div>
      </DialogSurface>
    </Dialog>
  )
}
