export const domains = [
  { id: 'tasks', title: '待办' },
  { id: 'plans', title: '规划' },
  { id: 'meals', title: '饮食' },
  { id: 'reflections', title: '反思' },
  { id: 'thinking', title: '思考' },
  { id: 'articles', title: '文章' },
  { id: 'points', title: '积分' },
] as const

export type Domain = typeof domains[number]['id']
