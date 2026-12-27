export const primaryDomains = [
  { id: 'tasks', title: '待办', hint: '今天 今日 习惯' },
  { id: 'plans', title: '规划', hint: '目标 阶段 安排' },
  { id: 'thinking', title: '思考', hint: '想法 问题 结论' },
  { id: 'focus', title: '专注', hint: '独立计时' },
  { id: 'reflections', title: '回顾', hint: '日记 反思 打卡' },
  { id: 'articles', title: '文章', hint: '阅读 收藏' },
  { id: 'meals', title: 'SIBO', hint: '饮食 症状' },
] as const

export const domains = [
  ...primaryDomains,
  { id: 'dot', title: 'Dot', hint: '最近更新 云端收件箱 本机接口' },
  { id: 'points', title: '积分历史', hint: '历史记录' },
] as const

export type Domain = typeof domains[number]['id']
export type PrimaryDomain = typeof primaryDomains[number]['id']

// Previous releases stored both the full rail and the secondary tools here.
// Drop retired entries, preserve user ordering, append newly available pages.
export function domainOrder(saved?: unknown): PrimaryDomain[] {
  const ids = primaryDomains.map(page => page.id)
  if (!Array.isArray(saved)) return ids
  return [...new Set([...saved.filter((id): id is PrimaryDomain => ids.includes(id)), ...ids])]
}

export function available(id: Domain, settings?: { tasksFolded: boolean; lifeOnly?: boolean }) {
  if (id === 'tasks' || id === 'dot' || id === 'plans' || id === 'focus') return true
  if (!settings || settings.tasksFolded) return false
  return !settings.lifeOnly || id === 'meals' || id === 'reflections' || id === 'points'
}
