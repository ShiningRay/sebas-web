// Markdown 渲染基座，会话聊天正文与技能正文共用。
// - react-markdown 默认不透传原生 HTML，任意来源内容无注入面（2026-12-18 技能正文先例）；
//   href 经默认 urlTransform 只放行 http/https/mailto 等安全协议。
// - remark-gfm 管表格/删除线/任务列表；链接一律新开标签 + noreferrer。
// - 排版经 Tailwind arbitrary-variant 挂在容器上；容器自身样式由调用方经 className 传入。
// - memo 挡住转录滚动期间（atBottom/unread setState）整列表的反复重解析。
import { memo } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'

const TYPOGRAPHY = [
  '[&_a]:text-emerald-400 [&_a]:underline',
  '[&_blockquote]:border-l-2 [&_blockquote]:border-neutral-700 [&_blockquote]:pl-2',
  '[&_code]:rounded [&_code]:bg-neutral-800 [&_code]:px-1',
  '[&_h1]:mt-2 [&_h1]:text-sm [&_h1]:font-semibold [&_h1]:text-neutral-100',
  '[&_h2]:mt-2 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:text-neutral-100',
  '[&_h3]:mt-1.5 [&_h3]:text-xs [&_h3]:font-semibold',
  '[&_li]:ml-3 [&_ol>li]:list-decimal [&_ul>li]:list-disc',
  '[&_p]:my-1 [&_p:first-child]:mt-0 [&_p:last-child]:mb-0',
  '[&_pre]:my-1 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-neutral-900 [&_pre]:p-2',
  '[&_pre_code]:bg-transparent [&_pre_code]:p-0',
  '[&_table]:w-full [&_td]:border [&_td]:border-neutral-700 [&_td]:px-1.5 [&_th]:border [&_th]:border-neutral-700 [&_th]:px-1.5',
].join(' ')

export const Markdown = memo(function Markdown({ children, className }: { children: string; className?: string }) {
  return (
    <div className={className ? `${TYPOGRAPHY} ${className}` : TYPOGRAPHY}>
      <ReactMarkdown
        remarkPlugins={[remarkGfm]}
        components={{ a: (props) => <a {...props} target="_blank" rel="noreferrer" /> }}
      >
        {children}
      </ReactMarkdown>
    </div>
  )
})
