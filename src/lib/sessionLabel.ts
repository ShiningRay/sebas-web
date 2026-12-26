// 会话键 → 人读标签（止血层）。
//
// 后端 sessions.list 只给原始会话键（主仓 src/admin/service/sessions.cr 的 entry_json），
// 列表直接显示键对人不可读：对端段是平台不透明 ID（飞书 open_id、企微 userid/chatid）。
// 这里按键形态派生「标题 + 副行片段」，纯前端、零契约改动；正解是后端补结构化来源
// 字段（ShiningRay/sebas#923 §3/§4），届时渲染处优先取后端标题，本文件退为回退。
//
// 只回答「哪个渠道、哪个对端」，不猜对话形态：飞书入站现以 sender.open_id 作 peer
// （群聊同样带 ou_ 前缀），按前缀标「私聊/群聊」会标错，故不标。
//
// 键形态与主仓出处：
// - agent:<agent>:<account>:<channel>:<peer>            渠道会话（Agents.session_key）
// - agent:<agent>:internal:fork:<fork_id>:<member>      分身成员（fork_id 形如 fork:<8 位 hex>，
//                                                        自带冒号，整键 7 段；TUI fork_parts 同口径）
// - agent:<agent>:internal:subagent:<subtask_key>       子任务
// - agent:<agent>:internal:collaboration:<from_agent>   智能体间协作
// - agent:<agent>:hooks:webhook:<name>                  Webhook
// - agent:<agent>:engine:orchestration                  编排引擎（4 段）
// 段数按主仓 SessionKey.split 的严格口径：前四段按 `:` 切，第五段 peer 保留余下全部
// （可含 `/` 与 `:`——qqbot 的 peer 是 `c2c:<openid>` / `group:<openid>`）；其它形状原样返回键。
// 本文件不引运行时依赖，可脱离浏览器直接核对。

export type SessionParts =
  | { kind: 'channel'; channel: string; account: string; peer: string }
  | { kind: 'fork'; forkId: string; member: string }
  | { kind: 'subagent'; subtask: string }
  | { kind: 'collaboration'; peer: string }
  | { kind: 'webhook'; name: string }
  | { kind: 'orchestration' }
  | { kind: 'unknown' }

// 主仓 `SessionKey.split` 用 Crystal 的 split(":", 5)：第 5 段拿到余下全部字符。
// JS 的 split(':', 5) 会把余段丢掉（qqbot 的 peer 因此被截成 'c2c'），必须手工切。
function splitFive(sessionKey: string): string[] | null {
  const parts: string[] = []
  let from = 0
  for (let index = 0; index < 4; index += 1) {
    const at = sessionKey.indexOf(':', from)
    if (at < 0) return null
    parts.push(sessionKey.slice(from, at))
    from = at + 1
  }
  parts.push(sessionKey.slice(from))
  return parts
}

export function parseSessionKey(sessionKey: string): SessionParts {
  const segments = sessionKey.split(':')
  if (segments[0] !== 'agent') return { kind: 'unknown' }
  if (segments.length >= 6 && segments[2] === 'internal' && segments[3] === 'fork') {
    return { kind: 'fork', forkId: segments.slice(4, -1).join(':'), member: segments[segments.length - 1] }
  }
  if (segments.length === 4 && segments[2] === 'engine' && segments[3] === 'orchestration') return { kind: 'orchestration' }
  const parts = splitFive(sessionKey)
  if (!parts) return { kind: 'unknown' }
  const [, , account, channel, peer] = parts
  if (!account || !channel || !peer) return { kind: 'unknown' }
  // 内部来源按渠道段判定，与主仓 SessionKey.kind_for 同口径。
  if (channel === 'subagent') return { kind: 'subagent', subtask: peer }
  if (channel === 'collaboration') return { kind: 'collaboration', peer }
  if (channel === 'webhook') return { kind: 'webhook', name: peer }
  return { kind: 'channel', channel, account, peer }
}

export interface SessionLabel {
  /** 标题行；解析不了的键原样返回 */
  title: string
  /** 副行片段（渠道补充、账号等）；渲染处再拼智能体、时间与状态 */
  meta: string[]
}

// 不透明平台 ID 的缩略：超过 20 字符保留首 8 尾 4（ou_721bb…9766）。
// 邮箱地址与 TUI 对端名直接作标题不经此处；Telegram 数字 chat id（≤ 20）不缩略。
function shortPeer(peer: string): string {
  return peer.length > 20 ? `${peer.slice(0, 8)}…${peer.slice(-4)}` : peer
}

// t 是界面的翻译函数：渠道名走既有反译字典（channelsZh：lark→飞书、email→邮箱），
// telegram / slack 无通行中文名，缺条目时两模式都显示英文原文。
export function sessionLabel(sessionKey: string, t: (zh: string) => string): SessionLabel {
  const parts = parseSessionKey(sessionKey)
  switch (parts.kind) {
    case 'channel': {
      // 邮箱对端就是地址、TUI 对端是本机名：对端直接作标题，渠道名降为副行。
      if (parts.channel === 'email') return { title: parts.peer, meta: [t('email'), parts.account] }
      if (parts.channel === 'tui') {
        // TUI 账号段惯例为 local（主仓 schema TuiAccount 注释），不必回显。
        return { title: `${t('控制台')} · ${parts.peer}`, meta: parts.account === 'local' ? [] : [parts.account] }
      }
      return { title: `${t(parts.channel)} · ${shortPeer(parts.peer)}`, meta: [parts.account] }
    }
    case 'fork':
      return { title: `${t('分身')} · ${parts.forkId} #${parts.member}`, meta: [] }
    case 'subagent':
      return { title: `${t('子任务')} · ${parts.subtask}`, meta: [] }
    case 'collaboration':
      return { title: `${t('协作')} · ${parts.peer}`, meta: [] }
    case 'webhook':
      return { title: `Webhook · ${parts.name}`, meta: [] }
    case 'orchestration':
      return { title: t('编排引擎'), meta: [] }
    default:
      return { title: sessionKey, meta: [] }
  }
}

// 副行：智能体（仅在全局会话页回显——智能体详情页内由页面标题承载）· 标签副行片段 ·
// 相对时间 · 状态。空片段剔除；kind 不回显（分身由分区标题、子任务与协作由标题承载）。
export function sessionMeta(
  entry: { agent_id: string; status: string },
  label: SessionLabel,
  options: { agent: boolean; time: string; status: string },
): string[] {
  return [
    ...(options.agent && entry.agent_id ? [entry.agent_id] : []),
    ...label.meta,
    options.time,
    options.status,
  ].filter((part) => part !== '')
}

// 相对时间：Intl.RelativeTimeFormat 按当前语言出「3 小时前 / 3 hours ago」，单位词条
// 不另登记。缺失返回空串，非法时间回退原串；未来时间（时钟偏差）按绝对值取档。
export function relativeTime(iso: string, locale: string, now: number = Date.now()): string {
  if (iso.trim() === '') return ''
  const at = Date.parse(iso)
  if (Number.isNaN(at)) return iso
  const diff = at - now
  const abs = Math.abs(diff)
  const MINUTE = 60_000
  const HOUR = 3_600_000
  const DAY = 86_400_000
  const MONTH = 30 * DAY
  const YEAR = 365 * DAY
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (abs < MINUTE) return rtf.format(0, 'second')
  if (abs < HOUR) return rtf.format(Math.round(diff / MINUTE), 'minute')
  if (abs < DAY) return rtf.format(Math.round(diff / HOUR), 'hour')
  if (abs < MONTH) return rtf.format(Math.round(diff / DAY), 'day')
  if (abs < YEAR) return rtf.format(Math.round(diff / MONTH), 'month')
  return rtf.format(Math.round(diff / YEAR), 'year')
}
