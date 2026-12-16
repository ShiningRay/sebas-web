// Tag 输入控件（受控）：可视化 chips + 输入添加（Enter / 逗号）+ Backspace 删尾
// + × 删除 + 候选标签点选。零第三方依赖；chip 视觉复用 Badge 色系。
// 值语义与既有表单兼容：父层仍可持有「逗号分隔串」，经 value/onChange 转换接入。

import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'

export function TagInput({
  value,
  onChange,
  suggestions = [],
  placeholder,
  id,
}: {
  value: string[]
  onChange: (next: string[]) => void
  suggestions?: string[]
  placeholder?: string
  id?: string
}) {
  const { t } = useTranslation()
  const [draft, setDraft] = useState('')

  const availableSuggestions = useMemo(
    () => suggestions.filter((tag) => !value.includes(tag)),
    [suggestions, value],
  )

  function addTag(raw: string) {
    const tag = raw.trim().replace(/,/g, '')
    if (tag === '' || value.includes(tag)) {
      setDraft('')
      return
    }
    onChange([...value, tag])
    setDraft('')
  }

  function removeTag(tag: string) {
    onChange(value.filter((item) => item !== tag))
  }

  return (
    <div className="space-y-1.5">
      <div
        className="flex min-h-[30px] w-full flex-wrap items-center gap-1 rounded border border-neutral-700 bg-neutral-950 px-1.5 py-1"
        onClick={(event) => {
          // 点击容器空白处聚焦输入框（chips 点击不冒泡到此——stopPropagation 于 chip）
          const input = event.currentTarget.querySelector('input')
          input?.focus()
        }}
      >
        {value.map((tag) => (
          <span
            key={tag}
            className="inline-flex items-center gap-1 rounded border border-emerald-800 bg-emerald-900/60 px-1.5 py-0.5 text-[11px] leading-none text-emerald-300"
          >
            {tag}
            <button
              type="button"
              aria-label={`${t('删除')} ${tag}`}
              onClick={(event) => {
                event.stopPropagation()
                removeTag(tag)
              }}
              className="text-emerald-400/70 transition-colors hover:text-emerald-200"
            >
              ×
            </button>
          </span>
        ))}
        <input
          id={id}
          value={draft}
          placeholder={value.length === 0 ? placeholder : ''}
          onChange={(event) => {
            const text = event.target.value
            if (text.includes(',')) {
              text.split(',').forEach((piece) => addTag(piece))
            } else {
              setDraft(text)
            }
          }}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              addTag(draft)
            } else if (event.key === 'Backspace' && draft === '' && value.length > 0) {
              removeTag(value[value.length - 1])
            }
          }}
          className="min-w-[80px] flex-1 bg-transparent px-1 text-xs text-neutral-100 outline-none placeholder:text-neutral-500"
        />
      </div>
      {availableSuggestions.length > 0 && (
        <div className="flex flex-wrap items-center gap-1">
          <span className="text-[10px] text-neutral-600">{t('已有标签：')}</span>
          {availableSuggestions.slice(0, 12).map((tag) => (
            <button
              key={tag}
              type="button"
              onClick={() => addTag(tag)}
              className="rounded border border-neutral-700 bg-transparent px-1.5 py-0.5 text-[10px] text-neutral-400 transition-colors hover:border-emerald-700 hover:text-emerald-300"
            >
              + {tag}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}
