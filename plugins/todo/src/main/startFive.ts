import { startFiveFocusSessionId } from '../contracts/focusApps'
import type { Documents, Settings, Todo } from '../model'
import { awardPointRule, pointSourceKey } from './rewards'
import { dayKey, localZone } from '../dates'

const duration = 5 * 60_000
type StartFiveSession = NonNullable<Settings['startFiveSessions']>[number]
export const startFiveId = (todoId: string, startedAt: number) => `start-five:${todoId}:${startedAt}`

export function beginStartFive(settings: Settings, todo: Pick<Todo, 'id' | 'done'>, now: number) {
  if (todo.done) throw new Error('已完成的待办不能启动')
  const sessions = settings.startFiveSessions ?? []
  const current = sessions.find(row => row.todoId === todo.id && row.status === 'running')
  if (current) return current
  const pendingChoice = [...sessions].reverse().find(row => row.todoId === todo.id && row.status === 'completed')
  if (pendingChoice) return pendingChoice
  const session = {
    id: startFiveId(todo.id, now), todoId: todo.id, startedAt: now, endsAt: now + duration,
    status: 'running' as const, completedAt: null, formalFocus: false,
  }
  settings.startFiveSessions = [...sessions.filter(row => row.todoId !== todo.id || row.status === 'running'), session]
  return session
}

function completeIfDue(docs: Documents, settings: Settings, session: StartFiveSession, now: number, zone = localZone) {
  if (session.status !== 'running' || session.endsAt > now) return false
  session.status = 'completed'
  session.completedAt = session.endsAt
  if (session.startedAt < (docs.rewards.pointsRules?.autoSince ?? 0)) return true
  awardPointRule(docs.rewards, 'procrastinationStart5m', pointSourceKey.startFive(session.todoId, session.startedAt),
    dayKey(session.startedAt, zone), now, '拖延任务启动 5 分钟', session.todoId, zone)
  return true
}

export function settleExpiredStartFive(docs: Documents, settings: Settings, now: number, zone = localZone) {
  let changed = false
  for (const session of settings.startFiveSessions ?? []) changed = completeIfDue(docs, settings, session, now, zone) || changed
  return changed
}

export function finishStartFive(docs: Documents, settings: Settings, id: string, outcome: 'formal' | 'end' | 'failed' | 'cancel', now: number, zone = localZone) {
  const session = (settings.startFiveSessions ?? []).find(row => row.id === id)
  if (!session) throw new Error('启动记录不存在')
  completeIfDue(docs, settings, session, now, zone)
  if (session.status === 'running') {
    if (outcome === 'failed' || outcome === 'cancel') {
      session.status = outcome === 'failed' ? 'failed' : 'cancelled'
      session.completedAt = now
      return session
    }
    throw new Error('请坚持满 5 分钟后再选择下一步')
  }
  if (session.status !== 'completed' && session.status !== 'formal' && session.status !== 'ended') return session
  if (session.status === 'formal' || session.status === 'ended') return session
  if (outcome === 'formal') {
    // Materialize the confirmed five minutes in the shared focus document so
    // focus summaries and weekly reports count it exactly once across devices.
    const focusId = startFiveFocusSessionId(session.todoId, session.startedAt)
    if (!docs.focus.sessions.some(row => row.id === focusId)) {
      docs.focus.sessions.push({
        id: focusId,
        kind: 'focus',
        startedAt: session.startedAt,
        minutes: 5,
        endsAt: session.endsAt,
        restrict: false,
        revision: 1,
        opId: focusId,
        updatedAt: Math.max(now, session.endsAt),
        endedAt: session.completedAt ?? session.endsAt,
      })
    }
    session.status = 'formal'
    session.formalFocus = true
  } else if (outcome === 'end') {
    session.status = 'ended'
    session.formalFocus = false
  }
  return session
}
