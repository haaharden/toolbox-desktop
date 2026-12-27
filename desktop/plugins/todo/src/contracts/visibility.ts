import { decodeDocument, focusDocument } from '../model'
import { lastRound } from './focus'
import type { Documents, Plan, Snapshot } from '../model'

export type PlanGroup = NonNullable<Plan['planGroup']>

// Walk downwards so a child cannot expose a hidden parent, even across periods.
// Keep tombstones in the index while links to deleted records are recoverable.
function branchIds<T extends { id: string; parentId: string | null }>(rows: T[], match: (row: T) => boolean) {
  const children = new Map<string, string[]>()
  const ids = new Set<string>()
  for (const row of rows) {
    if (match(row)) ids.add(row.id)
    if (row.parentId === null) continue
    const siblings = children.get(row.parentId) ?? []
    siblings.push(row.id)
    children.set(row.parentId, siblings)
  }
  // Set iteration visits new additions and terminates even for cyclic input.
  for (const id of ids) for (const child of children.get(id) ?? []) ids.add(child)
  return ids
}

export const personalPlans = (plans: Plan[]) => branchIds(plans, row => row.planGroup === 'personal')

export function hiddenIds(data: Documents['todos'], lifeOnly = false) {
  const plans = personalPlans(data.plans)
  const linked = (row: { planId: string | null }) => row.planId !== null && plans.has(row.planId)
  const todos = branchIds(data.todos, row => Boolean(row.hideable) || linked(row))
  const habits = new Set(data.habits.filter(row => !row.planId || linked(row)).map(row => row.id))
  if (lifeOnly) {
    const complement = (rows: { id: string }[], ids: Set<string>) => new Set(rows.map(r => r.id).filter(id => !ids.has(id)))
    return { plans: complement(data.plans, plans), todos: complement(data.todos, todos), habits: complement(data.habits, habits) }
  }
  return { plans, todos, habits }
}

function personalRewards(data: Documents['rewards'], visible: Pick<Documents['todos'], 'todos' | 'plans' | 'habits'>, hidden: ReturnType<typeof hiddenIds>) {
  const sources = new Set([
    ...visible.todos.map(row => 'todo:' + row.id + ':'),
    ...visible.plans.map(row => 'plan:' + row.id + ':'),
    ...visible.habits.map(row => 'habit:' + row.id + ':'),
  ])
  const excluded = new Set(data.rules.filter(r =>
    (r.planId && hidden.plans.has(r.planId)) || (r.habitId && hidden.habits.has(r.habitId))).map(r => r.id))
  return {
    ...data,
    rules: data.rules.filter(row => !excluded.has(row.id)),
    // Linked entries contain the task title. Keep only known, visible sources.
    ledger: data.ledger.filter(row => {
      if (row.ruleId && excluded.has(row.ruleId)) return false
      const key = row.sourceKey ?? ''
      if (!/^(todo|plan|habit):/.test(key)) return true
      for (let i = key.indexOf(':'); i >= 0; i = key.indexOf(':', i + 1)) {
        if (sources.has(key.slice(0, i + 1))) return true
      }
      return false
    }),
  }
}

// Only project for display. Sync, storage, scheduling and edits use complete documents.
export function visibleState(state: Snapshot, hidden: ReturnType<typeof hiddenIds> | undefined, undoId?: string): Snapshot {
  if (!hidden) return state
  const { docs, dueAlerts } = state
  const data = docs.todos
  const visibleTodos = data.todos.filter(row => !hidden.todos.has(row.id))
  // Summaries may combine ideas and links from outside the visible subset.
  const plans = data.plans.filter(row => !hidden.plans.has(row.id)).map(row => ({ ...row, readings: undefined }))
  const habits = data.habits.filter(row => !hidden.habits.has(row.id))
  const todoIds = new Set(visibleTodos.map(row => row.id))
  const settings = { ...state.settings }
  if (settings.taskFocus && !todoIds.has(settings.taskFocus.todoId)) delete settings.taskFocus
  if (settings.startFiveSessions) settings.startFiveSessions = settings.startFiveSessions.filter(row => todoIds.has(row.todoId))
  const work = settings.tasksFolded
  const latest = lastRound(docs.focus)
  const result = state.settings.focusLocal.lastResult
  const safeResult = result && latest?.id === result.id && Date.now()-result.at < 3600_000 ? { ...result, points:0 } : null
  const current = latest && (latest.endedAt === null || safeResult) ? latest : undefined
  return {
    ...state,
    settings: work ? { ...settings, focusLocal: { ...state.settings.focusLocal, paid: [], ai: false, lastResult: safeResult },
      focusTracker: { ...state.settings.focusTracker, scoring: undefined, pointsPerMinute: 0, settledDays: [] }, pointsLocal: undefined } : settings,
    canUndo: state.canUndo && !(undoId && hidden.todos.has(undoId)),
    docs: {
      ...docs,
      focus: work ? focusDocument({ sessions: current ? [current] : [],
        ack: current && docs.focus.ack?.sessionId === current.id ? docs.focus.ack : null }, undefined, true) : docs.focus,
      todos: {
        ...data, categories: [], memos: [], stageFocus: work ? { text: '', guardrails: [], updatedAt: 0 } : {
          ...data.stageFocus,
          // Future judgement is a personal planning note. Keep only the
          // period-prefixed entries in a life view and continue hiding the
          // older work-only guardrails.
          guardrails: data.stageFocus.guardrails.filter(line => line.startsWith('later:') || line.startsWith('next:')),
        },
        plans,
        todos: visibleTodos,
        completions: data.completions.filter(row => todoIds.has(row.todoId)),
        habits,
      },
      thoughts: { version: 1, thoughts: [] },
      journals: work ? { version: 1, entries: [], reflectionTopics: [], dailyCheckins: [], reflectionReminderTime: null, reflectionReminderUpdatedAt: 0 } : docs.journals,
      rewards: work ? decodeDocument('rewards', {})
        : personalRewards(docs.rewards, { todos: visibleTodos, plans, habits }, hidden),
    },
    dueAlerts: {
      ...dueAlerts, reflection: work ? null : dueAlerts.reflection,
      todos: dueAlerts.todos.filter(row => !hidden.todos.has(row.id)),
      habits: dueAlerts.habits.filter(row => !hidden.habits.has(row.id)),
    },
  }
}
