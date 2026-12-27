import { startFiveFocusSessionId } from '../contracts/focusApps'
import type { Documents, Settings, Todo } from '../model'
import { lastRound } from '../contracts/focus'
import { roundCommand } from './focusRounds'

type StartFiveSession = NonNullable<Settings['startFiveSessions']>[number]

/** New starts use an ordinary shared round. Only the initiating device knows which task it belongs to. */
export function beginTaskFocus(docs: Documents, settings: Settings, todo: Pick<Todo, 'id' | 'done'>, now: number) {
  if (todo.done) throw Error('待办已完成')
  if (settings.startFiveSessions?.some(row => row.status === 'running' || row.status === 'completed')) {
    throw Error('请先结束升级前的计时')
  }
  const { lastMinutes, restrict } = settings.focusLocal
  roundCommand(docs, settings, now, { action: 'begin', minutes: 5, restrict: false })
  Object.assign(settings.focusLocal, { lastMinutes, restrict })
  const round = lastRound(docs.focus)!
  settings.taskFocus = { id: round.id, todoId: todo.id }
  return round
}

// Pre-upgrade timers can still be saved or dismissed without creating a second running round.
function completeIfDue(session: StartFiveSession, now: number) {
  if (session.status !== 'running' || session.endsAt > now) return false
  session.status = 'completed'
  session.completedAt = session.endsAt
  return true
}

export function settleExpiredStartFive(settings: Settings, now: number) {
  let changed = false
  for (const session of settings.startFiveSessions ?? []) changed = completeIfDue(session, now) || changed
  return changed
}

export function finishStartFive(docs: Documents, settings: Settings, id: string, outcome: 'formal' | 'end' | 'failed' | 'cancel', now: number) {
  const session = (settings.startFiveSessions ?? []).find(row => row.id === id)
  if (!session) throw new Error('启动记录不存在')
  completeIfDue(session, now)
  if (session.status === 'running') {
    if (outcome === 'failed' || outcome === 'cancel') {
      session.status = outcome === 'failed' ? 'failed' : 'cancelled'
      session.completedAt = now
      return session
    }
    throw new Error('计时尚未结束')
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
