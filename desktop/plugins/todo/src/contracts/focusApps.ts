export function isXApp(name: string): boolean {
  const n = name.trim().toLowerCase()
  return n === 'x' || n === 'twitter' || n.includes('twitter') || /\bx\b/.test(n)
}

export function isBilibiliApp(name: string): boolean {
  const n = name.trim().toLowerCase()
  return n.includes('哔哩') || n.includes('bilibili') || n.includes('b站')
}

export function isDistractionApp(name: string): boolean {
  return isXApp(name) || isBilibiliApp(name)
}

export function startFiveFocusSessionId(todoId: string, startedAt: number): string {
  const safeTodoId = todoId.trim().replace(/[^\w.:-]/g, '_').slice(0, 80)
  return `focus-start-5m:${safeTodoId}:${startedAt}`
}

export function isStartupFocusSessionId(id: string): boolean {
  return id.startsWith('focus-start-5m:') || id.startsWith('startup-focus:')
}
