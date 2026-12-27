export const primaryDomains = [
  { id: 'tasks', title: '今天' },
  { id: 'thinking', title: '思考' },
  { id: 'more', title: '更多' },
] as const

export const moreDomains = [
  { id: 'plans', title: '规划', hint: '目标与阶段安排' },
  { id: 'focus', title: '专注', hint: '独立计时' },
  { id: 'meals', title: 'SIBO', hint: '饮食与症状' },
  { id: 'reflections', title: '反思', hint: '日记与回顾' },
  { id: 'articles', title: '文章', hint: '阅读与收藏' },
  { id: 'points', title: '积分', hint: '记录与奖励' },
] as const

export const domains = [...primaryDomains, ...moreDomains]
export type Domain = typeof domains[number]['id']

export function primaryDomain(id: Domain) {
  return id === 'tasks' || id === 'thinking' ? id : 'more'
}

export function available(id: Domain, settings?: { tasksFolded: boolean; lifeOnly?: boolean }) {
  if (id === 'tasks' || id === 'more' || id === 'plans' || id === 'focus') return true
  if (!settings || settings.tasksFolded) return false
  return !settings.lifeOnly || id === 'meals' || id === 'reflections' || id === 'points'
}
