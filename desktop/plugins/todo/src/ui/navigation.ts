export const domains = [
  { id: 'tasks', title: '待办' },
  { id: 'plans', title: '规划' },
  { id: 'focus', title: '专注' },
  { id: 'meals', title: 'SIBO' },
  { id: 'reflections', title: '反思' },
  { id: 'thinking', title: '思考' },
  { id: 'articles', title: '文章' },
  { id: 'points', title: '积分' },
] as const

export type Domain = typeof domains[number]['id']

export function available(id: Domain, settings?: { tasksFolded: boolean; lifeOnly?: boolean }) {
  if (id === 'tasks' || id === 'plans' || id === 'focus') return true
  if (!settings || settings.tasksFolded) return false
  return !settings.lifeOnly || id === 'meals' || id === 'reflections' || id === 'points'
}
