// 工具白名单勾选器（2026-12-20 用户裁决）：列表勾选替代逗号分隔文本输入，
// 每项带简短说明（tools.list 的 description，即进 system prompt 的同一份）。
// 「全部工具(*)」独立复选：勾选 = allow:["*"]（动态全集，未来新注册工具自动
// 放行），其余复选停用；未勾选时逐工具勾选，全不勾 = 空集（一个都没有）。
// 「未设置（null）」与 ["*"] 生效面相同（缺省全集），编辑器统一显示为全选态。
import { useTranslation } from 'react-i18next'
import type { ToolEntry } from '../api/types'
import { Badge, ErrorAlert, Loading } from './ui'

const RISK_TONE = { high: 'error', medium: 'warn', low: 'muted' } as const

export function ToolPicker({
  tools,
  all,
  selected,
  onChange,
  loading,
  error,
}: {
  tools: ToolEntry[]
  all: boolean
  selected: string[]
  onChange: (all: boolean, selected: string[]) => void
  loading: boolean
  error?: unknown
}) {
  const { t } = useTranslation()

  function toggle(name: string) {
    onChange(false, selected.includes(name) ? selected.filter((n) => n !== name) : [...selected, name])
  }

  if (loading) return <Loading />
  if (error) return <ErrorAlert>{String(error)}</ErrorAlert>

  return (
    <div className="space-y-1.5">
      <label className="flex items-start gap-2 rounded border border-neutral-700 bg-neutral-900 px-2 py-1.5">
        <input
          type="checkbox"
          checked={all}
          onChange={(event) => onChange(event.target.checked, [])}
          className="mt-0.5 h-3.5 w-3.5 shrink-0"
        />
        <span className="min-w-0">
          <code className="text-xs text-neutral-100">{t('全部工具（*）')}</code>
          <span className="block text-[11px] text-neutral-500">
            {t('勾选 = 动态全集：所有已注册与未来新注册的工具都放行；未勾选时按下方清单逐个放行，全不勾 = 空集。')}
          </span>
        </span>
      </label>
      {all ? (
        <p className="px-2 text-[11px] text-neutral-600">{t('已选全部工具（*）——逐项勾选已停用。')}</p>
      ) : (
        <div className="max-h-64 space-y-1 overflow-auto rounded border border-neutral-800 p-1.5">
          {tools.map((tool) => (
            <label key={tool.name} className="flex items-start gap-2 rounded px-1.5 py-1 hover:bg-neutral-900">
              <input
                type="checkbox"
                checked={selected.includes(tool.name)}
                onChange={() => toggle(tool.name)}
                className="mt-0.5 h-3.5 w-3.5 shrink-0"
              />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5">
                  <code className="font-mono text-xs text-neutral-100">{tool.name}</code>
                  <Badge tone={RISK_TONE[tool.risk as keyof typeof RISK_TONE] ?? 'muted'}>{tool.risk}</Badge>
                </span>
                {tool.description && (
                  <span className="block text-[11px] leading-snug text-neutral-500">{tool.description}</span>
                )}
              </span>
            </label>
          ))}
        </div>
      )}
    </div>
  )
}
