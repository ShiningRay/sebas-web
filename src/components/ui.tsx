// 组件基件：面板 / 按钮 / 徽标 / 滑块 / 空态 / 错误条 / 加载态。
// 基座先行（2026-12-16）：内部实现切换为 shadcn/ui（components/ui/shadcn/*，
// radix 原语 + cva + cn），对外 API 保持不变——19 个页面调用处零改动。
// 视觉语言对齐原型（暗色、紧凑、如实标注），交互语义对齐已交付契约。

import { errorText } from '../lib/api'
import { useTranslation } from 'react-i18next'
import type { ReactNode } from 'react'
import { Alert } from '@/components/ui/shadcn/alert'
import { Badge as ShadcnBadge } from '@/components/ui/shadcn/badge'
import { Button as ShadcnButton } from '@/components/ui/shadcn/button'
import { Card, CardAction, CardContent, CardHeader, CardTitle } from '@/components/ui/shadcn/card'
import { Switch as RadixSwitch } from '@/components/ui/shadcn/switch'

export function Panel({
  title,
  actions,
  children,
  className = '',
  contentClassName = '',
}: {
  title?: ReactNode
  actions?: ReactNode
  children: ReactNode
  className?: string
  /** 透传 CardContent：全高画布等布局场景用（如 flex-1 min-h-0），不影响既有 19 页调用 */
  contentClassName?: string
}) {
  return (
    <Card className={className}>
      {(title !== undefined || actions !== undefined) && (
        <CardHeader>
          <CardTitle>{title}</CardTitle>
          {actions !== undefined && <CardAction>{actions}</CardAction>}
        </CardHeader>
      )}
      <CardContent className={contentClassName}>{children}</CardContent>
    </Card>
  )
}

type BtnTone = 'default' | 'primary' | 'danger' | 'ghost'

// tone → shadcn variant：default 灰底=secondary、primary 走 --primary（emerald）、
// danger=destructive、ghost 同名；紧凑尺寸经 className 维持原视觉密度。
const BTN_TONE_VARIANT: Record<BtnTone, 'secondary' | 'default' | 'destructive' | 'ghost'> = {
  default: 'secondary',
  primary: 'default',
  danger: 'destructive',
  ghost: 'ghost',
}

export function Btn({
  children,
  tone = 'default',
  className = '',
  ...rest
}: React.ButtonHTMLAttributes<HTMLButtonElement> & { tone?: BtnTone }) {
  return (
    <ShadcnButton
      variant={BTN_TONE_VARIANT[tone]}
      size="sm"
      className={`h-7 px-2.5 text-xs ${className}`}
      {...rest}
    >
      {children}
    </ShadcnButton>
  )
}

type BadgeTone = 'ok' | 'warn' | 'error' | 'muted' | 'info'

// tone 五色沿用既有语义色系（emerald/amber/red/sky/neutral）。
const BADGE_TONE_CLASS: Record<BadgeTone, string> = {
  ok: 'border-emerald-800 bg-emerald-900/60 text-emerald-300',
  warn: 'border-amber-800 bg-amber-900/60 text-amber-300',
  error: 'border-red-800 bg-red-900/60 text-red-300',
  muted: 'border-neutral-700 bg-neutral-800 text-neutral-400',
  info: 'border-sky-800 bg-sky-900/60 text-sky-300',
}

export function Badge({ children, tone = 'muted' }: { children: ReactNode; tone?: BadgeTone }) {
  return (
    <ShadcnBadge variant="secondary" className={BADGE_TONE_CLASS[tone]}>
      {children}
    </ShadcnBadge>
  )
}

// 滑块开关：radix Switch 受控；checked 回流由父层落库驱动。
export function Switch({
  checked,
  label,
  onToggle,
  disabled,
  className = '',
}: {
  checked: boolean
  label: string
  onToggle: (next: boolean) => void
  disabled?: boolean
  className?: string
}) {
  return (
    <RadixSwitch
      checked={checked}
      onCheckedChange={(next) => onToggle(next)}
      disabled={disabled}
      aria-label={label}
      title={label}
      className={className}
    />
  )
}

export function Empty({ children }: { children?: ReactNode }) {
  const { t } = useTranslation()
  return <p className="py-4 text-center text-xs text-neutral-500">{children ?? t('无')}</p>
}

export function ErrorAlert({ children }: { children?: ReactNode }) {
  if (!children) return null
  return (
    <Alert variant="destructive" role="alert">
      {String(children)}
    </Alert>
  )
}

export function Loading({ label }: { label?: ReactNode }) {
  const { t } = useTranslation()
  return <p className="py-4 text-center text-xs text-neutral-500">{label ?? t('加载中…')}</p>
}

// 未暴露字段显式标注（契约 §4.3）：null 是「未暴露」，不是「没有」。
export function FieldTag({ value, label }: { value: unknown; label?: string }) {
  const { t } = useTranslation()
  if (value === null || value === undefined) {
    return <Badge tone="muted">{label ? t(label) : t('未暴露')}</Badge>
  }
  return <Badge tone="info">{String(value)}</Badge>
}

// errorText 从 lib/api 引入（服务端原文优先），此处仅转发以便页面统一从 ui 取。
export { errorText }

export function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex items-start gap-2 py-0.5 text-xs">
      <span className="w-24 shrink-0 text-neutral-500">{label}</span>
      <span className="min-w-0 flex-1 break-words text-neutral-200">{children}</span>
    </div>
  )
}
