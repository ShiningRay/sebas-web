// SSE 字节流 → 事件切分（纯函数，不碰浏览器）。
//
// 两种帧都认：
// - 规范帧：事件块以空行分隔（text/event-stream 的标准口径）。
// - 兼容帧：网关 2026-12-19 及更早的实现每条 data 行只带单个换行、没有空行（真机
//   抓包实证，一次消息 8 条事件里 \n\n 出现 0 次）。只认空行的话前端所有 SSE 订阅
//   都收不到任何事件——事件流页恒空、概览画布动画不触发。
//
// 兼容帧的判定：完整的 data 行且自身是完整 JSON 就立即算一条事件；解析不了（分块
// 截断或多行 data）就留着等空行。注释行（`: connected`）丢弃。

function isCompleteJson(text: string): boolean {
  try {
    JSON.parse(text)
    return true
  } catch {
    return false
  }
}

export function parseSseChunk(buffer: string): { events: string[]; rest: string } {
  const events: string[] = []
  let rest = buffer
  let index: number
  while ((index = rest.indexOf('\n\n')) >= 0) {
    const block = rest.slice(0, index)
    rest = rest.slice(index + 2)
    const data: string[] = []
    for (const line of block.split('\n')) {
      if (line.startsWith('data:')) data.push(line.slice(5).trimStart())
    }
    if (data.length > 0) events.push(data.join('\n'))
  }
  let end: number
  while ((end = rest.indexOf('\n')) >= 0) {
    const line = rest.slice(0, end)
    if (line.startsWith(':')) {
      rest = rest.slice(end + 1)
      continue
    }
    // 规范帧的半截块（event: / id: / retry: 行或多行 data）：等空行再切
    if (!line.startsWith('data:')) break
    const payload = line.slice(5).trimStart()
    if (!isCompleteJson(payload)) break
    events.push(payload)
    rest = rest.slice(end + 1)
  }
  return { events, rest }
}
