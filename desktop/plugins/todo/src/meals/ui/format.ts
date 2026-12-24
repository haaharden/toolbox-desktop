import type { Meal } from '../shared'

const pad = (value: number) => String(value).padStart(2, '0')
export const localDay = (date: Date) => [date.getFullYear(), pad(date.getMonth() + 1), pad(date.getDate())].join('-')
export const localTime = (date: Date) => pad(date.getHours()) + ':' + pad(date.getMinutes())

export function mealTime(meal: Meal) {
  const date = new Date(meal.capturedAt)
  try {
    return date.toLocaleTimeString('zh-CN', {
      timeZone: meal.zone, hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    })
  } catch { return localTime(date) }
}

export function dateLabel(day: string, today: string) {
  const date = new Date(day + 'T12:00:00')
  const weekday = date.toLocaleDateString('zh-CN', { weekday: 'short' })
  const label = (date.getMonth() + 1) + '月' + date.getDate() + '日'
  date.setDate(date.getDate() + 1)
  const relative = day === today ? '今天' : localDay(date) === today ? '昨天' : ''
  return { label, weekday, prefix: relative || (day.slice(0, 4) === today.slice(0, 4) ? '' : day.slice(0, 4) + '年') }
}

// The service returns newest records first. Keep each day together, with meals in time order.
export function journal(items: Meal[], filter: string) {
  const byDay = new Map<string, Meal[]>()
  for (const meal of items) {
    if (filter && meal.dateKey !== filter) continue
    const rows = byDay.get(meal.dateKey)
    if (rows) rows.push(meal)
    else byDay.set(meal.dateKey, [meal])
  }
  return Array.from(byDay, ([day, meals]) => ({ day, meals: meals.reverse() }))
}
