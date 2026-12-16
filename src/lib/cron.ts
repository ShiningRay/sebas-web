// Cron 5 字段表达式纯函数（月历「定时工作流」摊平用）。
// 口径逐条对齐 src/orchestration/triggers/cron.cr：
// - 只收 5 字段（分 时 日 月 周），支持通配 / 数字 / 步长 / 范围 / 列表；错误文案照抄后端；
// - DOM/DOW 语义「两者都受限则 OR，否则 AND」（M5.1-WP3 #67 修正）；周字段周日=0；
// - 匹配按 UTC 墙钟（persistent_scheduler 注入 Time.utc）——本模块在 UTC 上展开，
//   返回 Date instant，显示层自行换算本地时区；
// - field() 不校验字段界（'99' 能进集合但永不命中），与后端一致；展开只取合法钟点。
// 原型侧同源移植已与 Crystal 1.22.3 实跑逐字节比对一致（prototypes/web-console/VERIFIED.md）。

export interface CronFields {
  minute: number[]
  hour: number[]
  day: number[]
  month: number[]
  weekday: number[]
}

export type CronParse = { ok: true; fields: CronFields } | { ok: false; error: string }

function toInt(s: string): number | null {
  const t = String(s)
  let neg = false
  let i = 0
  if (t.charAt(0) === '+' || t.charAt(0) === '-') {
    neg = t.charAt(0) === '-'
    i = 1
  }
  if (i >= t.length) return null
  let v = 0
  for (; i < t.length; i++) {
    const c = t.charCodeAt(i)
    if (c < 48 || c > 57) return null
    v = v * 10 + (c - 48)
  }
  return neg ? -v : v
}

function rangeBounds(rangeStr: string, min: number, max: number): { lo: number; hi: number } | { error: string } {
  if (rangeStr === '*') return { lo: min, hi: max }
  const dash = rangeStr.indexOf('-')
  if (dash >= 0) {
    const lo = toInt(rangeStr.slice(0, dash))
    const hi = toInt(rangeStr.slice(dash + 1))
    if (lo === null || hi === null) return { error: `bad range '${rangeStr}'` }
    return { lo, hi }
  }
  const v = toInt(rangeStr)
  if (v === null) return { error: `bad value '${rangeStr}'` }
  return { lo: v, hi: v }
}

function field(part: string, min: number, max: number): { values: number[] } | { error: string } {
  const values: number[] = []
  const seen = new Set<number>()
  for (const item of String(part).split(',')) {
    let step = 1
    let rangeStr = item
    const slash = item.indexOf('/')
    if (slash >= 0) {
      rangeStr = item.slice(0, slash)
      const st = toInt(item.slice(slash + 1))
      if (st === null || st <= 0) return { error: `bad step in '${item}'` }
      step = st
    }
    const b = rangeBounds(rangeStr, min, max)
    if ('error' in b) return b
    let { lo, hi } = b
    if (rangeStr === '*' && step > 1 && hi === lo) hi = max
    for (let v = lo; v <= hi; v++) {
      if ((v - lo) % step === 0 && !seen.has(v)) {
        seen.add(v)
        values.push(v)
      }
    }
  }
  if (values.length === 0) return { error: `empty field '${part}'` }
  return { values }
}

export function cronParse(expr: string | null | undefined): CronParse {
  const parts = String(expr ?? '')
    .split(' ')
    .filter((p) => p.length > 0)
  if (parts.length !== 5) return { ok: false, error: `cron must have 5 fields (got ${parts.length})` }
  const mins = field(parts[0], 0, 59)
  if ('error' in mins) return { ok: false, error: mins.error }
  const hrs = field(parts[1], 0, 23)
  if ('error' in hrs) return { ok: false, error: hrs.error }
  const dys = field(parts[2], 1, 31)
  if ('error' in dys) return { ok: false, error: dys.error }
  const mons = field(parts[3], 1, 12)
  if ('error' in mons) return { ok: false, error: mons.error }
  const dows = field(parts[4], 0, 6)
  if ('error' in dows) return { ok: false, error: dows.error }
  return { ok: true, fields: { minute: mins.values, hour: hrs.values, day: dys.values, month: mons.values, weekday: dows.values } }
}

function inSet(arr: number[], v: number): boolean {
  return arr.includes(v)
}

// DOM/DOW：两者都受限则 OR，否则 AND（照抄后端 day_matches?）。入参为 UTC 日部件。
export function cronDayMatches(f: CronFields, _year: number, month1: number, day: number, dow: number): boolean {
  if (!inSet(f.month, month1)) return false
  const dom = inSet(f.day, day)
  const dowHit = inSet(f.weekday, dow) // 与后端 day_of_week.value % 7 同口径：周日=0
  const restrictedDom = f.day.length !== 31
  const restrictedDow = f.weekday.length !== 7
  if (restrictedDom && restrictedDow) return dom || dowHit
  return dom && dowHit
}

// 后端 field() 不校验字段界，匹配时越界值永不命中；展开只取合法钟点。
export function cronValidTimes(f: CronFields): string[] {
  const out: string[] = []
  const hours = [...f.hour].sort((a, b) => a - b)
  const mins = [...f.minute].sort((a, b) => a - b)
  for (const h of hours) {
    if (h < 0 || h > 23) continue
    for (const m of mins) {
      if (m < 0 || m > 59) continue
      out.push(`${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`)
    }
  }
  return out
}

// [from, to) 区间内的全部触发 instant（UTC 展开；含 from 日全天，不含 to 日）。
export function cronOccurrences(f: CronFields, from: Date, to: Date): Date[] {
  const out: Date[] = []
  const startDay = Date.UTC(from.getUTCFullYear(), from.getUTCMonth(), from.getUTCDate())
  const endDay = Date.UTC(to.getUTCFullYear(), to.getUTCMonth(), to.getUTCDate())
  const times = cronValidTimes(f)
  for (let day = startDay; day <= endDay; day += 86_400_000) {
    const d = new Date(day)
    if (!cronDayMatches(f, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay())) continue
    for (const t of times) {
      const [h, m] = t.split(':').map(Number)
      const instant = new Date(day + h * 3_600_000 + m * 60_000)
      if (instant >= from && instant < to) out.push(instant)
    }
  }
  return out
}

// 下一次触发（照抄 Cron.next_after 的「严格晚于」与 366 天上限）；找不到返回 null。
export function cronNextAfter(f: CronFields, after: Date): Date | null {
  const startDay = Date.UTC(after.getUTCFullYear(), after.getUTCMonth(), after.getUTCDate())
  const times = cronValidTimes(f)
  for (let i = 0; i < 366; i++) {
    const day = startDay + i * 86_400_000
    const d = new Date(day)
    if (cronDayMatches(f, d.getUTCFullYear(), d.getUTCMonth() + 1, d.getUTCDate(), d.getUTCDay())) {
      for (const t of times) {
        const [h, m] = t.split(':').map(Number)
        const cand = new Date(day + h * 3_600_000 + m * 60_000)
        if (cand.getTime() > after.getTime()) return cand
      }
    }
  }
  return null
}

const DOW_CN = ['日', '一', '二', '三', '四', '五', '六']

// 人类可读摘要：每天/工作日/每周X/每月D日 单时刻简写，否则回退原表达式。
// 时刻一律标 UTC（后端语义），与格子里换算后的本地时刻区分开。
export function cronDescribe(f: CronFields, expr: string): string {
  const times = cronValidTimes(f)
  if (times.length === 0) return `表达式 ${expr}（无合法时刻）`
  const one = times.length === 1 ? times[0] : null
  const dowAll = f.weekday.length === 7
  const domAll = f.day.length === 31
  const monAll = f.month.length === 12
  const dowSet = new Set(f.weekday)
  const workdays = f.weekday.length === 5 && dowSet.has(1) && dowSet.has(2) && dowSet.has(3) && dowSet.has(4) && dowSet.has(5)
  if (one && dowAll && domAll && monAll) return `每天 ${one}（UTC）`
  if (one && workdays && domAll && monAll) return `工作日 ${one}（UTC）`
  if (one && domAll && monAll && f.weekday.length === 1) return `每周${DOW_CN[f.weekday[0]]} ${one}（UTC）`
  if (one && dowAll && monAll && f.day.length === 1) return `每月 ${f.day[0]} 日 ${one}（UTC）`
  return `表达式 ${expr}`
}
