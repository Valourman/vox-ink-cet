import type { AiCacheStats, AiPublicConfig } from '@shared/types/domain'
import {
  Badge,
  Button,
  CheckIcon,
  CollapsibleSection,
  Divider,
  EyeIcon,
  EyeOffIcon,
  IconButton,
  InlineAlert,
  Input,
  LockIcon,
  SectionLabel,
  Slider
} from '../ui'
import { cleanApiKey } from '../../../../shared/key-sanitizer'
import { PRESET_MODELS, VISION_PRESET_MODELS } from './ai-presets'

interface AiSettingsSectionProps {
  config: AiPublicConfig | null
  baseUrl: string
  setBaseUrl: (v: string) => void
  apiKey: string
  handleKeyChange: (v: string) => void
  showKey: boolean
  setShowKey: (fn: (v: boolean) => boolean) => void
  isChangingKey: boolean
  setIsChangingKey: (v: boolean) => void
  onCancelChangeKey: () => void
  cleanTip: string | null
  model: string
  setModel: (v: string) => void
  temperature: number
  setTemperature: (v: number) => void
  visionModel: string
  setVisionModel: (v: string) => void
  visionBaseUrl: string
  setVisionBaseUrl: (v: string) => void
  visionApiKey: string
  setVisionApiKey: (v: string) => void
  showVisionKey: boolean
  setShowVisionKey: (fn: (v: boolean) => boolean) => void
  isChangingVisionKey: boolean
  setIsChangingVisionKey: (v: boolean) => void
  onCancelChangeVisionKey: () => void
  showVisionAdvanced: boolean
  setShowVisionAdvanced: (fn: (v: boolean) => boolean) => void
  testingVision: boolean
  handleTestVision: () => Promise<void>
  visionTestResult: { ok: boolean; message: string } | null
  setVisionTestResult: (v: { ok: boolean; message: string } | null) => void
  aiCacheStats: AiCacheStats | null
  clearingCache: boolean
  handleClearCache: () => Promise<void>
  testResult: { ok: boolean; message: string } | null
  saveSuccess: boolean
  saveError: string | null
}

export function AiSettingsSection(props: AiSettingsSectionProps): React.JSX.Element {
  const {
    config,
    baseUrl,
    setBaseUrl,
    apiKey,
    handleKeyChange,
    showKey,
    setShowKey,
    isChangingKey,
    setIsChangingKey,
    onCancelChangeKey,
    cleanTip,
    model,
    setModel,
    temperature,
    setTemperature,
    visionModel,
    setVisionModel,
    visionBaseUrl,
    setVisionBaseUrl,
    visionApiKey,
    setVisionApiKey,
    showVisionKey,
    setShowVisionKey,
    isChangingVisionKey,
    setIsChangingVisionKey,
    onCancelChangeVisionKey,
    showVisionAdvanced,
    setShowVisionAdvanced,
    testingVision,
    handleTestVision,
    visionTestResult,
    setVisionTestResult,
    aiCacheStats,
    clearingCache,
    handleClearCache,
    testResult,
    saveSuccess,
    saveError
  } = props

  const isZhipuKey = apiKey.includes('.') && !apiKey.startsWith('sk-')
  const isDeepSeekUrl = baseUrl.includes('deepseek.com')
  const isMismatchModel =
    isDeepSeekUrl && model.trim().length > 0 && !model.toLowerCase().includes('deepseek')
  const showProviderMismatchWarning =
    isChangingKey && apiKey.length > 5 && isZhipuKey && isDeepSeekUrl

  return (
    <section id="settings-group-ai" className="space-y-4">
      <SectionLabel index="04" ruled>
        AI 模型与安全密钥
      </SectionLabel>

      <Input
        label="API 接口地址 (Base URL)"
        type="url"
        value={baseUrl}
        onChange={(e) => setBaseUrl(e.target.value)}
        placeholder="https://api.deepseek.com/v1"
        autoCorrect="off"
        autoCapitalize="none"
        spellCheck={false}
      />

      {/* API Key */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between">
          <span className="text-fine font-medium text-ink">API 密钥 (API Key)</span>
          {config?.hasKey &&
            (isChangingKey ? (
              <Button size="xs" variant="ghost" onClick={onCancelChangeKey}>
                取消
              </Button>
            ) : (
              <Button size="xs" variant="ghost" onClick={() => setIsChangingKey(true)}>
                更换密钥
              </Button>
            ))}
        </div>

        {config?.hasKey && !isChangingKey ? (
          <div className="space-y-2">
            <div className="flex items-center justify-between gap-2 rounded-ctl border border-line bg-surface-sunken px-3 py-2">
              <span className="selectable font-mono text-fine text-ink-2">{config.maskedKey}</span>
              {config.keyStorageMode === 'fallback_base64' ? (
                <Badge tone="warn" className="gap-1">
                  <LockIcon size="xs" />
                  仅 Base64 编码（无系统密钥链加密）
                </Badge>
              ) : (
                <Badge tone="ok" className="gap-1">
                  <LockIcon size="xs" />
                  已通过 safeStorage 加密
                </Badge>
              )}
            </div>
            {config.keyStorageMode === 'fallback_base64' && (
              <InlineAlert tone="warn">
                当前运行环境不支持系统密钥链加密（Electron safeStorage），API Key 仅以 Base64
                编码存在本地数据库中，请注意系统账户文件访问权限。
              </InlineAlert>
            )}
          </div>
        ) : (
          <div className="space-y-2">
            <Input
              aria-label="API 密钥输入框"
              type={showKey ? 'text' : 'password'}
              value={apiKey}
              onChange={(e) => handleKeyChange(e.target.value)}
              placeholder="sk-... 或 粘贴密钥（本地 Ollama 可留空）"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              className="font-mono text-fine"
              rightElement={
                <IconButton
                  label={showKey ? '隐藏密钥' : '显示完整密钥以供核对'}
                  size="sm"
                  onClick={() => setShowKey((v) => !v)}
                >
                  {showKey ? <EyeOffIcon size="sm" /> : <EyeIcon size="sm" />}
                </IconButton>
              }
            />

            {cleanTip && (
              <p className="rise flex items-center gap-1.5 text-caption text-ok">
                <CheckIcon size="xs" />
                <span>{cleanTip}</span>
              </p>
            )}

            {showProviderMismatchWarning && (
              <InlineAlert tone="warn">
                当前填入的密钥格式疑似为智谱 GLM（含点号），但上方地址为 DeepSeek，请确认服务商是否匹配。
              </InlineAlert>
            )}

            <p className="text-caption leading-relaxed text-ink-3">
              支持直接粘贴；将自动过滤多余的 Bearer、引号、换行与空白字符。密钥优先通过系统
              safeStorage 加密存储；启用 AI 功能时，仅所选题目与作答文本会发送至您配置的 API 接口。
            </p>
          </div>
        )}
      </div>

      {/* Model */}
      <div className="space-y-2">
        <Input
          label="模型名称 (Model)"
          type="text"
          value={model}
          onChange={(e) => setModel(e.target.value)}
          placeholder="deepseek-chat"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
        />

        {isMismatchModel && (
          <InlineAlert tone="warn">
            当前填写的模型为 <strong className="font-mono">{model}</strong>，但上方 API
            接口地址仍为 DeepSeek 官方（api.deepseek.com）。DeepSeek
            官方不支持该模型，请将接口地址修改为对应中转服务商地址（例如{' '}
            <code className="font-mono">https://您的中转域名/v1</code>）。
          </InlineAlert>
        )}

        <div>
          <span className="mb-1.5 block text-caption text-ink-3">常见服务商快捷填入：</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {PRESET_MODELS.map((p) => (
              <button
                key={p.label}
                type="button"
                title={p.hint}
                onClick={() => {
                  setModel(p.model)
                  setBaseUrl(p.url)
                }}
                className="min-h-7 rounded-pill border border-line bg-surface-sunken px-2.5 py-1 text-caption text-ink-2 transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-accent"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Temperature */}
      <div className="space-y-1.5">
        <Slider
          label="生成温度 (Temperature)"
          value={temperature}
          valueText={temperature.toFixed(1)}
          min={0}
          max={1}
          step={0.1}
          onValueChange={setTemperature}
        />
        <p className="text-caption text-ink-3">
          数值越低，解析越严谨客观；默认 0.3 适合四六级题库解析。
        </p>
      </div>

      <Divider />

      {/* 手写识图视觉模型（可选） */}
      <CollapsibleSection
        variant="card"
        title="手写识图视觉模型（可选）"
        summary={
          visionModel.trim() ||
          (config?.hasVisionKey || visionBaseUrl.trim() ? '已配置独立视觉通道' : '当前：复用主模型')
        }
        summaryWhenCollapsedOnly
        defaultOpen={Boolean(
          visionModel.trim() || visionBaseUrl.trim() || config?.hasVisionKey
        )}
        aside={
          <Button
            size="xs"
            variant="outline"
            loading={testingVision}
            onClick={() => void handleTestVision()}
          >
            {testingVision ? '视觉测试中…' : '测试视觉模型连通性'}
          </Button>
        }
        bodyClassName="space-y-3 px-4 py-3.5"
      >
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="text-caption text-ink-3">
            如 <code className="font-mono">deepseek-chat</code> 不支持识图，可在此单独指定免费/低价多模态模型；留空默认复用主模型。
          </p>
          <Button
            size="xs"
            variant="ghost"
            onClick={() => setShowVisionAdvanced((v) => !v)}
          >
            {showVisionAdvanced ? '收起独立接口/密钥' : '配置独立视觉接口/密钥'}
          </Button>
        </div>

        <Input
          label="视觉模型名称 (Vision Model)"
          type="text"
          value={visionModel}
          onChange={(e) => setVisionModel(e.target.value)}
          placeholder="留空复用主模型（如 Qwen/Qwen2.5-VL-72B-Instruct 或 glm-4v-flash）"
          autoCorrect="off"
          autoCapitalize="none"
          spellCheck={false}
        />

        <div>
          <span className="mb-1.5 block text-caption text-ink-3">常用免费/高性价比识图模型：</span>
          <div className="flex flex-wrap items-center gap-1.5">
            {VISION_PRESET_MODELS.map((p) => (
              <button
                key={p.label}
                type="button"
                title={p.hint}
                onClick={() => {
                  setVisionModel(p.model)
                  setVisionTestResult(null)
                  if (p.url !== baseUrl.trim()) {
                    setVisionBaseUrl(p.url)
                    if (!showVisionAdvanced) setShowVisionAdvanced(() => true)
                  }
                }}
                className="min-h-7 rounded-pill border border-line bg-surface-sunken px-2.5 py-1 text-caption text-ink-2 transition-colors hover:border-accent/45 hover:bg-accent-soft hover:text-accent"
              >
                {p.label}
              </button>
            ))}
          </div>
        </div>

        {showVisionAdvanced && (
          <div className="space-y-3 rounded-ctl border border-line bg-surface-sunken/50 p-3">
            <Input
              label="视觉模型接口地址（可选，留空复用主 Base URL）"
              type="url"
              value={visionBaseUrl}
              onChange={(e) => setVisionBaseUrl(e.target.value)}
              placeholder="https://api.siliconflow.cn/v1"
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
            />

            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-fine font-medium text-ink">
                  视觉模型 API 密钥（可选，留空复用主密钥）
                </span>
                {config?.hasVisionKey &&
                  (isChangingVisionKey ? (
                    <Button size="xs" variant="ghost" onClick={onCancelChangeVisionKey}>
                      取消
                    </Button>
                  ) : (
                    <Button size="xs" variant="ghost" onClick={() => setIsChangingVisionKey(true)}>
                      更换视觉密钥
                    </Button>
                  ))}
              </div>
              {config?.hasVisionKey && !isChangingVisionKey ? (
                <div className="flex items-center justify-between gap-2 rounded-ctl border border-line bg-surface px-3 py-2">
                  <span className="selectable font-mono text-fine text-ink-2">
                    {config.maskedVisionKey}
                  </span>
                  {config.visionKeyStorageMode === 'fallback_base64' ? (
                    <Badge tone="warn" className="gap-1">
                      <LockIcon size="xs" />
                      独立密钥仅 Base64 编码
                    </Badge>
                  ) : (
                    <Badge tone="ok" className="gap-1">
                      <LockIcon size="xs" />
                      独立密钥已加密
                    </Badge>
                  )}
                </div>
              ) : (
                <Input
                  aria-label="视觉模型 API 密钥"
                  type={showVisionKey ? 'text' : 'password'}
                  value={visionApiKey}
                  onChange={(e) => setVisionApiKey(cleanApiKey(e.target.value))}
                  placeholder="留空则复用主 API Key"
                  autoCorrect="off"
                  autoCapitalize="none"
                  spellCheck={false}
                  className="font-mono text-fine"
                  rightElement={
                    <IconButton
                      label={showVisionKey ? '隐藏视觉密钥' : '显示完整视觉密钥以供核对'}
                      size="sm"
                      onClick={() => setShowVisionKey((v) => !v)}
                    >
                      {showVisionKey ? <EyeOffIcon size="sm" /> : <EyeIcon size="sm" />}
                    </IconButton>
                  }
                />
              )}
            </div>
          </div>
        )}

        {visionTestResult && (
          <InlineAlert tone={visionTestResult.ok ? 'ok' : 'bad'}>
            <span className="whitespace-pre-line">{visionTestResult.message}</span>
          </InlineAlert>
        )}
      </CollapsibleSection>

      <Divider />

      {/* AI 解析缓存治理 */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <p className="text-fine font-semibold text-ink">AI 解析缓存</p>
          <p className="text-caption text-ink-3">
            {aiCacheStats
              ? `当前 ${aiCacheStats.count} 条 / 约 ${(aiCacheStats.byteSize / 1024).toFixed(0)} KB${
                  aiCacheStats.oldestCreatedAt
                    ? ` · 最早缓存于 ${aiCacheStats.oldestCreatedAt.slice(0, 10)}`
                    : ''
                }；超出 2000 条时按时间自动裁剪`
              : '缓存统计加载中…'}
          </p>
        </div>
        <Button
          size="xs"
          variant="outline"
          loading={clearingCache}
          disabled={clearingCache || (aiCacheStats?.count ?? 0) === 0}
          onClick={() => void handleClearCache()}
        >
          清空 AI 缓存
        </Button>
      </div>

      {testResult && (
        <InlineAlert tone={testResult.ok ? 'ok' : 'bad'}>
          <span className="whitespace-pre-line">{testResult.message}</span>
        </InlineAlert>
      )}
      {saveSuccess && <InlineAlert tone="ok">配置已成功保存！</InlineAlert>}
      {saveError && <InlineAlert tone="bad">{saveError}</InlineAlert>}
    </section>
  )
}
