import { dayKey } from '../dates'
import { live, planDone, type Documents } from '../model'

type Activity = {
  completed: string[]
  plans: string[]
  thoughts: string[]
}

type Reading = { at: number; id: string; summary: string }

// Build a read-only index. A recurring task can have several valid completions.
// Legacy tasks without a matching event still carry their last completion time.
export function reviewActivity({ todos, thoughts }: Pick<Documents, 'todos' | 'thoughts'>) {
  const days = new Map<string, Activity>()
  const at = (day: string) => {
    if (!days.has(day)) days.set(day, { completed: [], plans: [], thoughts: [] })
    return days.get(day)!
  }
  const events = new Set<string>()
  const active = new Set(todos.todos.filter(live).map(task => task.id))
  for (const row of todos.completions) {
    if (!active.has(row.todoId) || row.time <= 0) continue
    const date = dayKey(row.time)
    events.add(row.todoId + ':' + date)
    if (row.revokedAt === null) at(date).completed.push(row.text)
  }
  for (const task of todos.todos) {
    if (!live(task) || !task.done || !task.doneAt) continue
    const date = dayKey(task.doneAt)
    if (!events.has(task.id + ':' + date)) at(date).completed.push(task.text)
  }
  const record = (section: 'plans' | 'thoughts', title: string, times: (number | null | undefined)[], revisions: Reading[] = []) => {
    const dates = new Set(times.filter((t): t is number => !!t && t > 0).map(t => dayKey(t)))
    const daily = new Map<string, Reading>()
    for (const item of revisions) {
      const date = dayKey(item.at)
      const previous = daily.get(date)
      if (!previous || item.at > previous.at || (item.at === previous.at && item.id > previous.id)) daily.set(date, item)
    }
    for (const [date, item] of daily) if (item.summary.trim()) dates.add(date)
    for (const date of dates) {
      const summary = daily.get(date)?.summary.trim()
      at(date)[section].push(summary ? title + '。' + summary : title)
    }
  }
  for (const plan of todos.plans.filter(live)) {
    record('plans', plan.title, [plan.createdAt, plan.contentAt ?? plan.updatedAt, planDone(plan) ? plan.doneAt : null], plan.readings)
  }
  for (const topic of thoughts.thoughts.filter(live)) {
    record('thoughts', topic.title, [topic.createdAt, topic.contentAt ?? topic.updatedAt,
      ...topic.ideas.filter(live).flatMap(idea => [idea.createdAt, idea.updatedAt])], topic.readings)
  }
  for (const memo of todos.memos.filter(live)) {
    const text = memo.content.trim().split('\n')[0]
    if (text) record('thoughts', text, [memo.contentAt ?? memo.updatedAt])
  }
  return days
}
