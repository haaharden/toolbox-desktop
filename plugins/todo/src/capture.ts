import { addDays, isClockTime, isDateKey } from './dates'
import { energies, priorities } from './model'
import type { Todo } from './model'

export interface QuickCapture {
  text: string
  priority?: Todo['priority']
  energy?: NonNullable<Todo['energy']>
  date?: string
  time?: string
}

const labels = new Map<string, NonNullable<Todo['energy']>>([['#深度', 'deep'], ['#常规', 'steady'], ['#顺手', 'quick']])

export function parseQuickCapture(raw: string, today: string): QuickCapture {
  const result: QuickCapture = { text: '' }
  result.text = raw.replace(/\r\n?/g, '\n').replace(/(^|[^\S\n])([^\s]+)(?=\s|$)/gm, (match, _space, token: string) => {
    const priority = priorities.find(value => '!' + value === token.toLowerCase())
    const energy = energies.find(value => '@' + value === token.toLowerCase()) ?? labels.get(token)
    if (priority) result.priority = priority
    else if (energy) result.energy = energy
    else if (token === '今天' || token === '明天') result.date = token === '今天' ? today : addDays(today, 1)
    else if (isDateKey(token)) result.date = token
    else if (isClockTime(token)) result.time = token
    else return match
    return ''
  }).trim()
  return result
}
