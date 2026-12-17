// 状态枚举 zh 反译字典：这些枚举源码是英文，zh 模式 t(key) 缺资源会原样返回英文，
// 故挂一份 zh bundle 只登记状态枚举——未登记的动态值仍显示英文原文，不会被错译。
// 取值域证据：health=src/admin/accounts_admin.cr（online/offline/degraded/disabled/unbound）；
// Agent 聚合状态=agent_roster 契约 §3.2（active/idle/dormant/empty）；
// 会话状态=sessions.list（active/dormant/archived）；run 终态=runs_view.cr（done/failed/stopped/cancelled/interrupted）；
// 承诺状态=src/orchestration/today.cr（active/dormant/needs_clarification/overdue/at_risk/completed/cancelled）。
// 'active' 在多域共用，统一译「活跃」——一个 key 一个译值，不做按域分歧。
// 边界（沿用原型 dict-g16 口径）：kind（tui/web 等会话种类）与代码内容不翻译，不在本表。
export const statusZh: Record<string, string> = {
  // 账号 health
  online: '在线',
  offline: '离线',
  degraded: '降级',
  disabled: '已停用',
  unbound: '未绑定',
  healthy: '健康',
  unhealthy: '异常',
  // Agent 聚合状态 / 会话状态 / 承诺状态共用
  active: '活跃',
  idle: '空闲',
  dormant: '休眠',
  empty: '无会话',
  archived: '已归档',
  // run 状态
  unfinished: '未结束',
  running: '运行中',
  pending: '等待中',
  done: '已完成',
  failed: '失败',
  stopped: '已停止',
  cancelled: '已取消',
  interrupted: '已中断',
  // 承诺状态补充
  needs_clarification: '待澄清',
  overdue: '已逾期',
  at_risk: '有风险',
  completed: '已完成',
}

// 表单字段标签反译（zh 模式）：源码标签是英文标识符，zh 模式靠这份字典出中文；
// en 模式走 en.ts 同 key 词条（agent ID / display name 等）。代码口径的字段清单
// （如「可编辑字段」列表）不在此列，保持英文原样。
export const labelsZh: Record<string, string> = {
  agent_id: '智能体 ID',
  display_name: '显示名',
  model: '模型',
  persona_file: '人格文件',
}

// 渠道类型名反译（zh 模式）：取值域=主仓 src/channels/ 注册面（email/wecom/lark/
// telegram/slack/tui）。只登记有中文惯用名的渠道；telegram/slack 无通行中文名，
// 不登记即中英两模式都显示英文原文，属有意为之。tui 是本地交互渠道，不在账号面出现。
export const channelsZh: Record<string, string> = {
  email: '邮箱',
  wecom: '企业微信',
  lark: '飞书',
}
