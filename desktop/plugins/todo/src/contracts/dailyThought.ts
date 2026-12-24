import { dayKey, localZone } from '../dates'
import { live, type Documents } from '../model'

export const dailyThoughtAnswers = ['yes', 'no', 'skip', 'draft'] as const
export type DailyThoughtAnswer = typeof dailyThoughtAnswers[number]

export const DAILY_THOUGHT_DEFAULT_TITLE = '推进思考栏内容'

export interface DailyThoughtProgress {
  progressed: boolean
  count: number
  titles: string[]
  summary: string
}

export function todayThoughtProgress(
  docs: Pick<Documents, 'thoughts' | 'todos'>,
  dateKey: string,
  zone = localZone,
): DailyThoughtProgress {
  const titles: string[] = []
  for (const item of docs.thoughts.thoughts) {
    if (!live(item)) continue
    if (dayKey(item.updatedAt, zone) === dateKey || dayKey(item.createdAt, zone) === dateKey
      || item.ideas.some(idea => live(idea) && (dayKey(idea.createdAt, zone) === dateKey || dayKey(idea.updatedAt, zone) === dateKey))) {
      const label = item.title.trim()
      if (label) titles.push(label)
    }
  }
  for (const memo of docs.todos.memos) {
    if (!live(memo)) continue
    const touched = dayKey(memo.updatedAt, zone) === dateKey
      || dayKey(memo.createdAt, zone) === dateKey
      || (memo.archivedAt !== null && dayKey(memo.archivedAt, zone) === dateKey)
    if (touched) {
      const snippet = memo.content.trim().split('\n')[0]?.slice(0, 24)
      if (snippet) titles.push(snippet)
    }
  }
  const unique = [...new Set(titles)]
  const summary = unique.length === 0
    ? DAILY_THOUGHT_DEFAULT_TITLE
    : unique.length === 1
      ? `推进《${unique[0]}》`
      : `推进《${unique[0]}》等 ${unique.length} 项`
  return { progressed: unique.length > 0, count: unique.length, titles: unique, summary }
}
