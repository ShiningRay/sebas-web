// 画布节点位置的本地持久化：拖动结束后存 localStorage，下次打开恢复。
// 与 token/locale 同级约定（i18n/index.ts）：非敏感的界面偏好可进 localStorage，
// 仅本机本浏览器生效。存取失败（隐私模式、配额满）静默降级为不记忆。
// scope 按画布区分（如 'bindings'），后续新增画布不串位置。

const STORAGE_KEY = 'sebas.canvas.layout'

export type NodePositions = Record<string, { x: number; y: number }>

// 逐条校验形状与有限性：脏数据（手改、旧版本结构）只丢弃该条，不弃整包。
export function loadNodePositions(scope: string): NodePositions {
  try {
    const raw = localStorage.getItem(`${STORAGE_KEY}.${scope}`)
    if (!raw) return {}
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return {}
    const positions: NodePositions = {}
    for (const [id, value] of Object.entries(parsed)) {
      if (typeof value !== 'object' || value === null) continue
      const { x, y } = value as { x: unknown; y: unknown }
      if (typeof x === 'number' && Number.isFinite(x) && typeof y === 'number' && Number.isFinite(y)) {
        positions[id] = { x, y }
      }
    }
    return positions
  } catch {
    return {}
  }
}

export function saveNodePositions(scope: string, positions: NodePositions): void {
  try {
    localStorage.setItem(`${STORAGE_KEY}.${scope}`, JSON.stringify(positions))
  } catch {
    // 存储不可用时仅本会话生效
  }
}

// 视口 = xyflow 的 {x, y, zoom} 三元组（平移 + 缩放）整体存取：只存缩放不存平移
// 会得到「缩放对了但取景中心不对」的半恢复态，故不拆开。
const VIEWPORT_KEY = 'sebas.canvas.viewport'

// zoom 须为正有限数；x/y 有限数。脏档（手改、旧结构）整体作废回 fitView 默认取景。
export function loadViewport(scope: string): { x: number; y: number; zoom: number } | null {
  try {
    const raw = localStorage.getItem(`${VIEWPORT_KEY}.${scope}`)
    if (!raw) return null
    const parsed: unknown = JSON.parse(raw)
    if (typeof parsed !== 'object' || parsed === null) return null
    const { x, y, zoom } = parsed as { x: unknown; y: unknown; zoom: unknown }
    if (
      typeof x === 'number' && Number.isFinite(x) &&
      typeof y === 'number' && Number.isFinite(y) &&
      typeof zoom === 'number' && Number.isFinite(zoom) && zoom > 0
    ) {
      return { x, y, zoom }
    }
    return null
  } catch {
    return null
  }
}

export function saveViewport(scope: string, viewport: { x: number; y: number; zoom: number }): void {
  try {
    localStorage.setItem(`${VIEWPORT_KEY}.${scope}`, JSON.stringify(viewport))
  } catch {
    // 存储不可用时仅本会话生效
  }
}
