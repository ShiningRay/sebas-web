// 技能视图：skills.list（五个字段 + usage + stale）+ skills.view 正文抽屉。
// 两条命令都不写 usage、不过审批门；stale 直接复用 Curator 判定结果。

import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { skillsList, skillsView } from '../api/commands'
import { Badge, Empty, ErrorAlert, Loading, Panel, errorText } from '../components/ui'

export function SkillsPage() {
  const { t } = useTranslation()
  const [selected, setSelected] = useState<string | null>(null)
  const listQuery = useQuery({ queryKey: ['skills'], queryFn: skillsList })
  const viewQuery = useQuery({
    queryKey: ['skills', 'view', selected],
    queryFn: () => skillsView(selected!),
    enabled: selected !== null,
    retry: false,
  })

  const skills = listQuery.data?.skills ?? []
  const usageAvailable = listQuery.data?.usage_available === true

  return (
    <div className="grid gap-3 lg:grid-cols-[1fr_420px]">
      <Panel
        title={t('技能库（{{n}}）', { n: skills.length })}
        actions={
          usageAvailable ? (
            <Badge tone="ok">{t('usage 可用')}</Badge>
          ) : (
            <Badge tone="muted">{t('usage 读失败（不代表没用过）')}</Badge>
          )
        }
      >
        {listQuery.isLoading && <Loading />}
        {listQuery.isError && <ErrorAlert>{errorText(listQuery.error)}</ErrorAlert>}
        {listQuery.data && skills.length === 0 && <Empty>{t('没有技能')}</Empty>}
        <ul className="space-y-1">
          {skills.map((skill) => (
            <li key={skill.name}>
              <button
                type="button"
                onClick={() => setSelected(skill.name)}
                className={`flex w-full flex-wrap items-center gap-2 rounded border px-2.5 py-1.5 text-left transition-colors ${
                  selected === skill.name
                    ? 'border-emerald-700 bg-emerald-950/40'
                    : 'border-neutral-800 bg-neutral-900 hover:bg-neutral-800'
                }`}
              >
                <code className="text-xs text-neutral-100">{skill.name}</code>
                {skill.role && <Badge tone="muted">{skill.role}</Badge>}
                {skill.locked && <Badge tone="warn">locked</Badge>}
                {skill.stale && <Badge tone="warn">stale</Badge>}
                <span className="ml-auto text-[11px] text-neutral-500">
                  usage {skill.usage.count}
                  {skill.usage.last_activity ? ` · ${skill.usage.last_activity}` : ''}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </Panel>

      <Panel title={selected ? t('技能正文 · {{id}}', { id: selected }) : t('技能正文')}>
        {selected === null ? (
          <Empty>{t('从左侧选择一个技能')}</Empty>
        ) : viewQuery.isLoading ? (
          <Loading />
        ) : viewQuery.isError ? (
          <ErrorAlert>{errorText(viewQuery.error)}</ErrorAlert>
        ) : (
          <div className="space-y-2">
            <div className="flex flex-wrap items-center gap-2">
              {viewQuery.data!.role && <Badge tone="muted">{viewQuery.data!.role}</Badge>}
              {viewQuery.data!.locked && <Badge tone="warn">locked</Badge>}
              <code className="text-[11px] text-neutral-500">{viewQuery.data!.path}</code>
            </div>
            {/* Markdown 渲染（2026-12-18 用户要求）：react-markdown 默认不透传原生
                HTML，技能文件内容无注入面；GFM 管表格/删除线/任务列表。 */}
            <div className="max-h-[52vh] overflow-auto rounded bg-neutral-950 px-2.5 py-2 text-[11px] leading-relaxed text-neutral-200 [&_a]:text-emerald-400 [&_a]:underline [&_blockquote]:border-l-2 [&_blockquote]:border-neutral-700 [&_blockquote]:pl-2 [&_code]:rounded [&_code]:bg-neutral-800 [&_code]:px-1 [&_h1]:mt-2 [&_h1]:text-sm [&_h1]:font-semibold [&_h1]:text-neutral-100 [&_h2]:mt-2 [&_h2]:text-xs [&_h2]:font-semibold [&_h2]:text-neutral-100 [&_h3]:mt-1.5 [&_h3]:text-xs [&_h3]:font-semibold [&_li]:ml-3 [&_ol>li]:list-decimal [&_p]:my-1 [&_pre]:my-1 [&_pre]:overflow-auto [&_pre]:rounded [&_pre]:bg-neutral-900 [&_pre]:p-2 [&_pre_code]:bg-transparent [&_pre_code]:p-0 [&_table]:w-full [&_td]:border [&_td]:border-neutral-700 [&_td]:px-1.5 [&_th]:border [&_th]:border-neutral-700 [&_th]:px-1.5 [&_ul>li]:list-disc">
              <ReactMarkdown
                remarkPlugins={[remarkGfm]}
                components={{ a: (props) => <a {...props} target="_blank" rel="noreferrer" /> }}
              >
                {viewQuery.data!.body}
              </ReactMarkdown>
            </div>
            <details>
              <summary className="cursor-pointer text-xs text-neutral-400">front_matter</summary>
              <pre className="mt-1 max-h-40 overflow-auto rounded bg-neutral-950 px-2 py-1.5 text-[11px] text-neutral-300">
                {JSON.stringify(viewQuery.data!.front_matter, null, 2)}
              </pre>
            </details>
          </div>
        )}
      </Panel>
    </div>
  )
}
