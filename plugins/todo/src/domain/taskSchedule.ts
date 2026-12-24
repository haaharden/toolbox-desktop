import { addDays, dayKey, localZone, reminderDisplay, scheduledTodoDay } from '../dates'
import { live, type Todo } from '../model'
import { appendGroup } from '../core/groups'

export function taskDay(task: Todo, all?: ReadonlyMap<string, Todo>, zone = localZone): string | null {
  const date = scheduledTodoDay(task, zone)
  if (date !== null || task.planScope !== null) return date
  const parent = task.parentId && all?.get(task.parentId)
  return parent ? scheduledTodoDay(parent, zone) : null
}
export function taskRange(task: Todo, today: string, all?: ReadonlyMap<string, Todo>): 'today' | 'future' {
  const date = taskDay(task, all)
  return date === null || date > today ? 'future' : 'today'
}

// Compute expensive date and time-zone keys once per row, never per comparison.
// Equal epochs necessarily have equal wall times; only unresolved reminders need the raw time.
function schedule(task: Todo, byId: ReadonlyMap<string, Todo> | undefined, zone: string) {
  const epoch = task.reminder && reminderDisplay(task.reminder)
  return {
    task, date: taskDay(task, byId, zone) ?? '9999', untimed: Number(!task.reminder),
    at: epoch ?? Infinity, time: epoch === null ? task.reminder?.time ?? '' : '',
  }
}

type Scheduled = ReturnType<typeof schedule>
function compare(a: Scheduled, b: Scheduled) {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1
  if (a.untimed !== b.untimed) return a.untimed - b.untimed
  if (a.at !== b.at) return a.at - b.at
  if (a.time !== b.time) return a.time < b.time ? -1 : 1
  return b.task.createdAt - a.task.createdAt || (a.task.id < b.task.id ? -1 : a.task.id > b.task.id ? 1 : 0)
}

export function sortTasks(rows: readonly Todo[], byId?: ReadonlyMap<string, Todo>, allowReorder = true, zone = localZone): Todo[] {
  if (rows.length < 2) return [...rows]
  // A fully dragged list normally has unique ranks. Avoid resolving wall dates at all in that case.
  if (allowReorder && rows.every(t => t.sortOrder !== undefined)) {
    const ranks = new Set(rows.map(t => t.sortOrder))
    if (ranks.size === rows.length) return [...rows].sort((a, b) => a.sortOrder! - b.sortOrder!)
  }
  const manual: Scheduled[] = [], auto: Scheduled[] = []
  for (const row of rows) {
    const target = allowReorder && row.sortOrder !== undefined ? manual : auto
    target.push(schedule(row, byId, zone))
  }
  manual.sort((a, b) => a.task.sortOrder! - b.task.sortOrder! || compare(a, b))
  auto.sort(compare)
  // Insert before the first strictly later manual row, even if manual dates
  // are out of order. As auto advances, no earlier slot can become eligible.
  const result: Todo[] = []
  let i = 0
  for (const row of manual) {
    while (i < auto.length && compare(auto[i]!, row) < 0) result.push(auto[i++]!.task)
    result.push(row.task)
  }
  while (i < auto.length) result.push(auto[i++]!.task)
  return result
}

export function allTaskSectionLabel(date: string | null, today: string): string {
  if (!date) return '未定日期'
  if (date < today) return '往日'
  if (date === today) return '今天'
  const tomorrow = addDays(today, 1)
  if (date === tomorrow) return '明天'
  const weekEnd = addDays(today, 7)
  if (date <= weekEnd) return '近七日'
  if (date.slice(0, 7) === today.slice(0, 7)) return '本月'
  return '更远 · ' + date.slice(0, 7)
}

export function groupAllPendingTasks(rows: readonly Todo[], today: string, byId?: ReadonlyMap<string, Todo>, zone = localZone): Map<string, Todo[]> {
  const sections = new Map<string, Todo[]>()
  const ordered = sortTasks(rows, byId, false, zone)
  for (const task of ordered) {
    const label = allTaskSectionLabel(taskDay(task, byId, zone), today)
    appendGroup(sections, label, task)
  }
  return sections
}

export function taskLists(rows: Todo[], today: string, weekOffset: number, range: string,
  placement: ReadonlyMap<string, { done: boolean; range: string }>, zone = localZone) {
  const all = rows.filter(live)
  const byId = new Map(all.map(row => [row.id, row]))
  const monday = addDays(today, weekOffset * 7 - (new Date(today + 'T00:00:00Z').getUTCDay() + 6) % 7)
  const week = new Map(Array.from({ length: 7 }, (_, i) => [addDays(monday, i), [] as Todo[]] as const))
  const due: Todo[] = [], future: Todo[] = [], completed: Todo[] = [], overdue: Todo[] = []
  let todayDoneCount = 0, todayPendingCount = 0, viewedWeekTaskCount = 0
  for (const row of all) {
    // During a stroke, list membership (including tab badges) is held; progress updates immediately.
    const held = placement.get(row.id)
    const showDone = held?.range === range ? held.done : row.done
    const date = row.done && showDone && row.doneAt !== null ? null : taskDay(row, byId, zone)
    const pendingToday = date !== null && date <= today
    if ((showDone || row.done) && (row.doneAt !== null ? dayKey(row.doneAt, zone) : date) === today) {
      if (showDone) completed.push(row)
      if (row.done) todayDoneCount++
    }
    if (!row.done && pendingToday) todayPendingCount++
    if (showDone) continue
    future.push(row)
    if (pendingToday) {
      due.push(row)
      if (!row.done && date < today) overdue.push(row)
    }
    const bucket = date && week.get(date)
    if (bucket) {
      bucket.push(row)
      viewedWeekTaskCount++
    }
  }
  // TaskGroupList orders each displayed bucket. Do not sort seven hidden lists on each edit.
  const weekTasksByDay = Array.from(week, ([day, tasks]) => ({ day, tasks }))
  const sections = range === 'future' ? groupAllPendingTasks(future, today, byId, zone) : new Map<string, Todo[]>()
  return { byId, grouped: { today: due, future }, completed, overdue, weekTasksByDay, viewedWeekTaskCount,
    sections, todayDoneCount, todayTotalCount: todayDoneCount + todayPendingCount }
}
