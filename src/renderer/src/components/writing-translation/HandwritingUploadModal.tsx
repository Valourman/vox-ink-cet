import { useCallback, useEffect, useMemo, useRef, useState, type DragEvent } from 'react'
import type { WtLanUploadSession, WtOcrImageResult, WtTaskType } from '@shared/types/domain'
import { swallow } from '@shared/swallow'
import { call } from '../../lib/ipc'
import { nextAiRequestId } from '../../lib/ai-request-id'
import { cn } from '../../lib/cn'
import { generateQrMatrix } from '../../lib/qrcode'
import {
  Badge,
  Button,
  Dialog,
  InlineAlert,
  Kbd,
  MarkdownView,
  RotateCcwIcon,
  RotateCwIcon,
  SparklesIcon,
  Textarea,
  toast
} from '../ui'

interface HandwritingUploadModalProps {
  open: boolean
  onClose: () => void
  taskType: WtTaskType
  setKey?: string
  hasExistingDraft?: boolean
  onApplyTranscript: (text: string, mode: 'replace' | 'append', diagnosis?: string) => void
  onOpenSettings?: () => void
}

const MAX_EDGE = 1600
const JPEG_QUALITY = 0.82
const MAX_SOURCE_BYTES = 20 * 1024 * 1024

function loadImageElement(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image()
    img.onload = () => resolve(img)
    img.onerror = () => reject(new Error('图片加载或解码失败'))
    img.src = src
  })
}

async function compressFileOrDataUrl(
  source: Blob | string,
  rotateDeg = 0
): Promise<{ dataUrl: string; byteSize: number; width: number; height: number }> {
  if (source instanceof Blob && source.size > MAX_SOURCE_BYTES) {
    throw new Error('原始图片超过 20 MB 上限，请先裁剪或压缩后再上传')
  }
  if (typeof source === 'string' && source.length > Math.ceil((MAX_SOURCE_BYTES * 4) / 3) + 128) {
    throw new Error('原始图片超过 20 MB 上限，请重新拍摄或压缩后再试')
  }

  let objectUrl: string | null = null
  const srcUrl = typeof source === 'string' ? source : (objectUrl = URL.createObjectURL(source))

  try {
    const img = await loadImageElement(srcUrl)
    const rawW = img.naturalWidth || img.width
    const rawH = img.naturalHeight || img.height
    const normDeg = ((rotateDeg % 360) + 360) % 360
    const swapped = normDeg === 90 || normDeg === 270

    let targetW = rawW
    let targetH = rawH
    if (targetW > MAX_EDGE || targetH > MAX_EDGE) {
      if (targetW >= targetH) {
        targetH = Math.round((targetH * MAX_EDGE) / targetW)
        targetW = MAX_EDGE
      } else {
        targetW = Math.round((targetW * MAX_EDGE) / targetH)
        targetH = MAX_EDGE
      }
    }

    const canvasW = swapped ? targetH : targetW
    const canvasH = swapped ? targetW : targetH
    const canvas = document.createElement('canvas')
    canvas.width = canvasW
    canvas.height = canvasH
    const ctx = canvas.getContext('2d')
    if (!ctx) throw new Error('浏览器 Canvas 初始化失败')

    ctx.fillStyle = '#ffffff'
    ctx.fillRect(0, 0, canvasW, canvasH)
    ctx.translate(canvasW / 2, canvasH / 2)
    ctx.rotate((normDeg * Math.PI) / 180)
    ctx.drawImage(img, -targetW / 2, -targetH / 2, targetW, targetH)

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY)
    const base64Len = dataUrl.split(',')[1]?.length ?? 0
    const byteSize = Math.round((base64Len * 3) / 4)
    return { dataUrl, byteSize, width: canvasW, height: canvasH }
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl)
    }
  }
}

function QrCodeSvg({ value, size = 176 }: { value: string; size?: number }): React.JSX.Element {
  const matrix = useMemo(() => {
    try {
      return generateQrMatrix(value)
    } catch {
      return null
    }
  }, [value])

  if (!matrix) {
    return (
      <div className="flex h-44 w-44 items-center justify-center rounded-ctl border border-line bg-surface-sunken text-caption text-ink-3">
        二维码生成失败
      </div>
    )
  }

  const n = matrix.length
  const quiet = 3
  const viewSize = n + quiet * 2
  const paths: string[] = []
  for (let r = 0; r < n; r++) {
    for (let c = 0; c < n; c++) {
      if (matrix[r]![c]) {
        paths.push(`M${c + quiet},${r + quiet}h1v1h-1z`)
      }
    }
  }

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${viewSize} ${viewSize}`}
      shapeRendering="crispEdges"
      role="img"
      aria-label="手机扫码拍摄答题纸二维码"
      className="rounded-ctl border border-line bg-white shadow-xs"
    >
      <rect x={0} y={0} width={viewSize} height={viewSize} fill="#ffffff" />
      <path d={paths.join('')} fill="#111111" />
    </svg>
  )
}

export default function HandwritingUploadModal({
  open,
  onClose,
  taskType,
  setKey,
  hasExistingDraft = false,
  onApplyTranscript,
  onOpenSettings
}: HandwritingUploadModalProps): React.JSX.Element {
  const [imageDataUrl, setImageDataUrl] = useState<string | null>(null)
  const [imageInfo, setImageInfo] = useState<{ byteSize: number; width: number; height: number } | null>(
    null
  )
  const [rotating, setRotating] = useState(false)
  const [dragActive, setDragActive] = useState(false)

  const [lanSession, setLanSession] = useState<WtLanUploadSession | null>(null)
  const [selectedUrlIdx, setSelectedUrlIdx] = useState(0)
  const [lanLoading, setLanLoading] = useState(false)
  const [lanError, setLanError] = useState<string | null>(null)

  const [ocrLoading, setOcrLoading] = useState(false)
  const [ocrError, setOcrError] = useState<string | null>(null)
  const [ocrResult, setOcrResult] = useState<WtOcrImageResult | null>(null)
  const [editableTranscript, setEditableTranscript] = useState('')

  const fileInputRef = useRef<HTMLInputElement | null>(null)
  const dragDepthRef = useRef(0)
  const activeSessionIdRef = useRef<string | null>(null)
  const activeOcrReqIdRef = useRef<string | null>(null)
  const originalSourceRef = useRef<Blob | string | null>(null)
  const rotationDegRef = useRef(0)
  const imageOpSeqRef = useRef(0)
  const rotatingRef = useRef(false)
  const openRef = useRef(open)
  openRef.current = open

  const abortActiveOcr = useCallback(() => {
    const reqId = activeOcrReqIdRef.current
    if (!reqId) return
    activeOcrReqIdRef.current = null
    setOcrLoading(false)
    void window.api.ai.abort(reqId).catch(swallow('handwritingUpload.abortOcr'))
  }, [])

  const resetImageAndOcr = useCallback(() => {
    imageOpSeqRef.current += 1
    rotatingRef.current = false
    setRotating(false)
    originalSourceRef.current = null
    rotationDegRef.current = 0
    abortActiveOcr()
    setImageDataUrl(null)
    setImageInfo(null)
    setOcrError(null)
    setOcrResult(null)
    setEditableTranscript('')
  }, [abortActiveOcr])

  const stopLanIfActive = useCallback(() => {
    const sid = activeSessionIdRef.current
    activeSessionIdRef.current = null
    setLanSession(null)
    if (!sid) return
    void window.api.writingTranslation.stopLanUpload(sid).catch(swallow('handwritingUpload.stopLan'))
  }, [])

  // 切换套卷或题型时彻底清空旧图与 OCR 结果，防止跨题误填入
  useEffect(() => {
    resetImageAndOcr()
  }, [setKey, taskType, resetImageAndOcr])

  useEffect(() => {
    if (!open) {
      stopLanIfActive()
      abortActiveOcr()
      dragDepthRef.current = 0
      setDragActive(false)
      return
    }
    return () => {
      stopLanIfActive()
      abortActiveOcr()
    }
  }, [open, stopLanIfActive, abortActiveOcr])

  const loadProcessedImage = useCallback(
    async (source: Blob | string) => {
      if (source instanceof Blob && source.size > MAX_SOURCE_BYTES) {
        toast.error('原始图片超过 20 MB 上限，请先裁剪或压缩后再上传')
        return
      }
      const seq = ++imageOpSeqRef.current
      rotatingRef.current = false
      setRotating(false)
      abortActiveOcr()
      try {
        setOcrError(null)
        setOcrResult(null)
        setEditableTranscript('')
        const processed = await compressFileOrDataUrl(source, 0)
        if (!openRef.current || imageOpSeqRef.current !== seq) return
        originalSourceRef.current = source
        rotationDegRef.current = 0
        setImageDataUrl(processed.dataUrl)
        setImageInfo({
          byteSize: processed.byteSize,
          width: processed.width,
          height: processed.height
        })
      } catch (e) {
        if (!openRef.current || imageOpSeqRef.current !== seq) return
        toast.error(`图片处理失败：${e instanceof Error ? e.message : String(e)}`)
      }
    },
    [abortActiveOcr]
  )

  // 监听局域网手机端推送图片
  useEffect(() => {
    if (!open) return
    const off = window.api.writingTranslation.onLanImageReceived((payload) => {
      if (activeSessionIdRef.current && payload.sessionId !== activeSessionIdRef.current) return
      activeSessionIdRef.current = null
      setLanSession(null)
      void loadProcessedImage(payload.imageDataUrl)
      toast.success('已收到手机拍摄的手写答题纸照片')
    })
    return off
  }, [open, loadProcessedImage])

  // 监听 Ctrl+V 粘贴图片
  useEffect(() => {
    if (!open) return
    const onPaste = (e: ClipboardEvent): void => {
      const items = e.clipboardData?.items
      if (!items) return
      for (const item of Array.from(items)) {
        if (item.type.startsWith('image/')) {
          const blob = item.getAsFile()
          if (blob) {
            e.preventDefault()
            void loadProcessedImage(blob)
            return
          }
        }
      }
    }
    window.addEventListener('paste', onPaste)
    return () => window.removeEventListener('paste', onPaste)
  }, [open, loadProcessedImage])

  const handleRotate = async (deltaDeg: number): Promise<void> => {
    const source = originalSourceRef.current
    if (!source || ocrLoading || rotatingRef.current) return
    rotatingRef.current = true
    setRotating(true)
    const seq = ++imageOpSeqRef.current
    const nextDeg = ((rotationDegRef.current + deltaDeg) % 360 + 360) % 360
    try {
      const processed = await compressFileOrDataUrl(source, nextDeg)
      if (!openRef.current || imageOpSeqRef.current !== seq) return
      rotationDegRef.current = nextDeg
      setImageDataUrl(processed.dataUrl)
      setImageInfo({
        byteSize: processed.byteSize,
        width: processed.width,
        height: processed.height
      })
      setOcrResult(null)
      setOcrError(null)
      setEditableTranscript('')
    } catch (e) {
      if (openRef.current && imageOpSeqRef.current === seq) {
        toast.error(`旋转失败：${e instanceof Error ? e.message : String(e)}`)
      }
    } finally {
      if (imageOpSeqRef.current === seq) {
        rotatingRef.current = false
        setRotating(false)
      }
    }
  }

  const handleStartLan = async (): Promise<void> => {
    stopLanIfActive()
    setLanLoading(true)
    setLanError(null)
    try {
      const session = await call(() => window.api.writingTranslation.startLanUpload())
      if (!openRef.current) {
        void window.api.writingTranslation.stopLanUpload(session.sessionId).catch(swallow('handwritingUpload.stopLan'))
        return
      }
      activeSessionIdRef.current = session.sessionId
      setLanSession(session)
      setSelectedUrlIdx(0)
    } catch (e) {
      if (openRef.current) {
        setLanError(e instanceof Error ? e.message : String(e))
      }
    } finally {
      setLanLoading(false)
    }
  }

  const handleRunOcr = async (): Promise<void> => {
    if (!imageDataUrl || ocrLoading || rotatingRef.current) return
    const ocrReqId = nextAiRequestId('ocr')
    activeOcrReqIdRef.current = ocrReqId
    setOcrLoading(true)
    setOcrError(null)
    try {
      const res = await call(() =>
        window.api.writingTranslation.ocrImage({
          imageDataUrl,
          taskType,
          setKey,
          requestId: ocrReqId
        })
      )
      if (!openRef.current || activeOcrReqIdRef.current !== ocrReqId) return
      setOcrResult(res)
      setEditableTranscript(res.transcript)
    } catch (e) {
      if (!openRef.current || activeOcrReqIdRef.current !== ocrReqId) return
      setOcrError(e instanceof Error ? e.message : String(e))
    } finally {
      if (activeOcrReqIdRef.current === ocrReqId) {
        activeOcrReqIdRef.current = null
        setOcrLoading(false)
      }
    }
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>): void => {
    e.preventDefault()
    dragDepthRef.current = 0
    setDragActive(false)
    const file = e.dataTransfer.files?.[0]
    if (!file) return
    if (file.type.startsWith('image/')) {
      void loadProcessedImage(file)
    } else {
      toast.warn('仅支持拖拽图片文件（JPG、PNG、WebP）')
    }
  }

  const questionMarkCount = useMemo(
    () => (editableTranscript.match(/\[\?\]/g) ?? []).length,
    [editableTranscript]
  )

  const currentLanUrl = lanSession?.urls[selectedUrlIdx] ?? lanSession?.url ?? ''

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="手写答题纸拍照导入与卷面诊断"
      description="支持 Ctrl+V 粘贴微信传图、拖拽本地照片或手机局域网扫码秒拍；AI 严格忠实转录原文（绝不替你改错），方便后续精准红笔批改。"
      size="xl"
      bodyClassName="max-h-[78vh] space-y-4 overflow-y-auto py-4"
      footer={
        <div className="flex w-full flex-wrap items-center justify-between gap-2">
          <span className="text-caption text-ink-3">
            本地预处理压缩至长边 ≤1600px，仅发送给您配置的视觉模型
          </span>
          <div className="flex items-center gap-2">
            <Button variant="subtle" size="sm" onClick={onClose}>
              关闭
            </Button>
            {editableTranscript.trim() && (
              <>
                {hasExistingDraft && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() => {
                      const text = editableTranscript.trim()
                      const diagnosis = ocrResult?.diagnosis
                      onApplyTranscript(text, 'append', diagnosis)
                      resetImageAndOcr()
                      onClose()
                    }}
                  >
                    追加到草稿
                  </Button>
                )}
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => {
                    const text = editableTranscript.trim()
                    const diagnosis = ocrResult?.diagnosis
                    onApplyTranscript(text, 'replace', diagnosis)
                    resetImageAndOcr()
                    onClose()
                  }}
                >
                  {hasExistingDraft ? '覆盖填入编辑器' : '填入编辑器'}
                </Button>
              </>
            )}
          </div>
        </div>
      }
    >
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        {/* 左半区：三通道图片导入与旋转预览 */}
        <div className="space-y-3 lg:col-span-6">
          <div
            onDragEnter={(e) => {
              e.preventDefault()
              dragDepthRef.current += 1
              setDragActive(true)
            }}
            onDragOver={(e) => {
              e.preventDefault()
            }}
            onDragLeave={(e) => {
              e.preventDefault()
              dragDepthRef.current = Math.max(0, dragDepthRef.current - 1)
              if (dragDepthRef.current === 0) {
                setDragActive(false)
              }
            }}
            onDrop={handleDrop}
            className={cn(
              'rounded-ctl border-2 border-dashed p-4 transition-colors',
              dragActive
                ? 'border-accent bg-accent-soft/50'
                : 'border-line-strong bg-surface-sunken/50'
            )}
          >
            {imageDataUrl ? (
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-caption text-ink-2">
                    <Badge tone="ok">图片已就绪</Badge>
                    {imageInfo && (
                      <span className="tnum font-mono">
                        {imageInfo.width}×{imageInfo.height} ·{' '}
                        {Math.max(1, Math.round(imageInfo.byteSize / 1024))} KB
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-1">
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={rotating || ocrLoading}
                      leftIcon={<RotateCcwIcon size="xs" />}
                      onClick={() => void handleRotate(-90)}
                    >
                      左转 90°
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={rotating || ocrLoading}
                      leftIcon={<RotateCwIcon size="xs" />}
                      onClick={() => void handleRotate(90)}
                    >
                      右转 90°
                    </Button>
                    <Button
                      size="xs"
                      variant="ghost"
                      disabled={rotating}
                      onClick={() => fileInputRef.current?.click()}
                    >
                      换图
                    </Button>
                  </div>
                </div>

                <div className="max-h-72 overflow-hidden rounded-ctl border border-line bg-canvas">
                  <img
                    src={imageDataUrl}
                    alt="待转录的手写答题纸"
                    className="mx-auto max-h-72 w-full object-contain"
                  />
                </div>

                <div className="flex items-center gap-2">
                  <Button
                    variant="primary"
                    size="md"
                    className="flex-1"
                    disabled={rotating}
                    loading={ocrLoading}
                    leftIcon={<SparklesIcon size="sm" />}
                    onClick={() => void handleRunOcr()}
                  >
                    {ocrLoading ? '正在逐字母忠实识别并评估卷面…' : '开始忠实转录 (OCR) + 卷面诊断'}
                  </Button>
                  {ocrLoading && (
                    <Button variant="subtle" size="md" onClick={abortActiveOcr}>
                      取消识别
                    </Button>
                  )}
                </div>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-6 text-center">
                <p className="text-body font-semibold text-ink">
                  按 Ctrl+V 粘贴截图 / 拖拽图片到此处
                </p>
                <p className="mt-1 text-fine text-ink-3">
                  支持 JPG、PNG、WebP；拍照后微信发「文件传输助手」复制图片即可直接粘贴
                </p>
                <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
                  <Button
                    size="sm"
                    variant="outline"
                    onClick={() => fileInputRef.current?.click()}
                  >
                    选择本地图片
                  </Button>
                </div>
              </div>
            )}

            <input
              ref={fileInputRef}
              type="file"
              accept="image/jpeg,image/png,image/webp,image/*"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0]
                if (f) void loadProcessedImage(f)
                e.target.value = ''
              }}
            />
          </div>

          {/* 局域网手机扫码传图面板 */}
          <div className="rounded-ctl border border-line bg-surface p-3.5 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <p className="text-fine font-semibold text-ink">手机局域网扫码秒拍（零服务器成本）</p>
                <p className="text-caption text-ink-3">
                  手机与电脑处于同一 Wi-Fi 时，扫码直接唤起后置相机回传照片
                </p>
              </div>
              {lanSession ? (
                <Button size="xs" variant="ghost" onClick={stopLanIfActive}>
                  关闭通道
                </Button>
              ) : (
                <Button
                  size="xs"
                  variant="outline"
                  loading={lanLoading}
                  onClick={() => void handleStartLan()}
                >
                  生成扫码二维码
                </Button>
              )}
            </div>

            {lanError && <InlineAlert tone="bad">{lanError}</InlineAlert>}

            {lanSession && (
              <div className="flex flex-col items-center gap-3 rounded-ctl border border-line bg-surface-sunken/50 p-3 sm:flex-row">
                <QrCodeSvg value={currentLanUrl} size={156} />
                <div className="min-w-0 flex-1 space-y-2 text-caption">
                  <Badge tone="brand">临时通道已开启 · 5 分钟有效</Badge>
                  <p className="text-fine text-ink-2">
                    请用手机微信「扫一扫」或系统相机扫描二维码，拍完确认后照片会自动传回左侧。
                  </p>
                  {lanSession.hasMultipleInterfaces && (
                    <div className="space-y-1">
                      <span className="text-micro text-ink-3">检测到多网卡，如无法打开请切换局域网 IP：</span>
                      <div className="flex flex-wrap gap-1">
                        {lanSession.urls.map((u, idx) => (
                          <button
                            key={u}
                            type="button"
                            onClick={() => setSelectedUrlIdx(idx)}
                            className={cn(
                              'rounded-sm border px-2 py-0.5 font-mono text-micro',
                              selectedUrlIdx === idx
                                ? 'border-accent bg-accent-soft text-accent'
                                : 'border-line bg-surface text-ink-3'
                            )}
                          >
                            {u.replace(/^http:\/\//, '').split('/')[0]}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}
                  <p className="text-micro text-ink-3">
                    连不上同一 Wi-Fi（校园网 AP 隔离）？用微信发给「文件传输助手」后直接在此按{' '}
                    <Kbd>Ctrl+V</Kbd> 粘贴。
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* 右半区：忠实转录核对 + 卷面书写诊断 */}
        <div className="space-y-3 lg:col-span-6">
          {ocrError && (
            <InlineAlert
              tone="bad"
              action={
                onOpenSettings ? (
                  <Button size="xs" variant="subtle" onClick={onOpenSettings}>
                    去配置视觉模型
                  </Button>
                ) : undefined
              }
            >
              {ocrError}
            </InlineAlert>
          )}

          <div className="space-y-1.5 rounded-ctl border border-line bg-surface p-3.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-fine font-semibold text-ink">
                忠实转录结果（保留原始拼写与语法供批改）
              </span>
              <div className="flex items-center gap-1.5">
                {ocrResult?.model && <Badge tone="neutral">{ocrResult.model}</Badge>}
                {questionMarkCount > 0 && (
                  <Badge tone="warn">含 {questionMarkCount} 处待核对 [?]</Badge>
                )}
              </div>
            </div>

            <Textarea
              aria-label="手写转录核对区"
              rows={9}
              value={editableTranscript}
              onChange={(e) => setEditableTranscript(e.target.value)}
              placeholder="上传照片并点击「开始忠实转录 (OCR)」后，转录文本将出现在这里。若有 [?] 标记，可对照左侧照片手动补正后再填入编辑器。"
              className="resize-y border-line bg-canvas font-sans text-fine leading-relaxed text-ink"
            />
          </div>

          <div className="space-y-2 rounded-ctl border border-line bg-surface p-3.5">
            <span className="block text-fine font-semibold text-ink">卷面与书写诊断</span>
            {ocrResult?.diagnosis ? (
              <div className="text-fine">
                <MarkdownView text={ocrResult.diagnosis} />
              </div>
            ) : (
              <p className="text-caption leading-relaxed text-ink-3">
                识别完成后，这里将显示字迹辨识度、阅卷印象分风险、涂改统计与易混字母提醒（如 a/u、r/v、cl/d 不分）。
              </p>
            )}
          </div>
        </div>
      </div>
    </Dialog>
  )
}
