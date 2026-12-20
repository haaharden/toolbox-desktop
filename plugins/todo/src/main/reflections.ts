import { dailyCheckinId } from '../contracts/dailyCheckins'
import { dailyThoughtQuestion, type DailyThoughtAnswer } from '../contracts/dailyThought'
import { dailyCheckin, journal, live } from '../model'
import type { DailyReflectionCheckin, Documents, Journal, ReflectionTopic } from '../model'
import { awardPointRule, pointSourceKey, revoke, revokeSource } from './rewards'
import { dailyCheckinEffectiveTs, effectiveTs, monotonicTs } from './timestamps'

export function settleReflection(rewards: Documents['rewards'], topic: ReflectionTopic, date: string, content: string, now: number, wasFilled = false) {
  if (!content.trim()) {
    revokeSource(rewards, 'reflection', topic.id, date, now)
    return
  }
  const source = 'reflection:' + topic.id + ':' + date + ':custom'
  if (wasFilled && rewards.ledger.some(row => row.sourceKey === source)) return
  // Reflection points are configured once in the points panel. Topic.points
  // remains on the wire for older clients, but no longer controls new awards.
  awardPointRule(rewards, 'reflection', source, date, now, '每日反思：' + topic.name, topic.name)
}

export function saveReflection(docs: Documents, topic: ReflectionTopic, date: string, content: string, now: number): Journal {
  const entries = docs.journals.entries
  const id = 'reflection:' + topic.id + ':' + date
  const previous = entries.filter(row => live(row) && row.dateKey === date && row.topicId === topic.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? entries.find(row => row.id === id)
  settleReflection(docs.rewards, topic, date, content, now, Boolean(previous && live(previous) && previous.content.trim()))
  if (previous && live(previous) && previous.title === topic.name && previous.content === content) return previous
  const entry = journal({ ...previous, id: previous?.id ?? id, createdAt: previous?.createdAt ?? now,
    updatedAt: previous ? monotonicTs(now, effectiveTs(previous)) : now, deletedAt: null,
    topicId: topic.id, dateKey: date, title: topic.name, content })
  if (previous) entries[entries.indexOf(previous)] = entry
  else entries.unshift(entry)
  return entry
}

/** Persist the one daily thought as a normal journal entry so no new behavior
 * event array is added to the sync contract. */
export function saveDailyThought(docs: Documents, date: string, answer: DailyThoughtAnswer, now: number, question = dailyThoughtQuestion(date)): Journal {
  const id = 'daily-thought:' + date
  const previous = docs.journals.entries.find(row => live(row) && row.id === id)
  const content = answer
  if (previous && previous.title === question && previous.content === content) {
    return previous
  }
  const entry = journal({ ...(previous ?? {}), id, dateKey: date, title: question, content,
    topicId: null, createdAt: previous?.createdAt ?? now, updatedAt: previous ? monotonicTs(now, effectiveTs(previous)) : now, deletedAt: null })
  if (previous) docs.journals.entries[docs.journals.entries.indexOf(previous)] = entry
  else docs.journals.entries.unshift(entry)

  const source = pointSourceKey.dailyThought(date)
  if (answer === 'yes') {
    const cfg = docs.rewards.pointsRules?.dailyThought
    if (cfg?.enabled !== false) awardPointRule(docs.rewards, 'dailyThought', source, date, now, '每日思考完成', question)
  } else {
    revoke(docs.rewards, row => row.sourceKey === source, now)
  }
  return entry
}

export interface DailyCheckinPatch {
  breathSeverity?: number | null
  aerobicMinutes?: number | null
  anaerobicMinutes?: number | null
  exerciseItems?: string
  strengthDone?: boolean | null
  complete?: boolean
}

export function saveDailyCheckin(docs: Documents, date: string, patch: DailyCheckinPatch, now: number): DailyReflectionCheckin {
  const checkins = docs.journals.dailyCheckins
  const canonicalId = dailyCheckinId(date)
  const matches = checkins.filter(row => row.dateKey === date || row.id === canonicalId)
  const previous = matches.sort((a, b) => dailyCheckinEffectiveTs(b) - dailyCheckinEffectiveTs(a))[0]
  const wasLive = Boolean(previous && live(previous))

  const breathSeverity = Object.hasOwn(patch, 'breathSeverity')
    ? patch.breathSeverity ?? null
    : wasLive ? previous!.breathSeverity : null
  const aerobicMinutes = Object.hasOwn(patch, 'aerobicMinutes')
    ? patch.aerobicMinutes ?? null
    : wasLive ? previous!.aerobicMinutes : null
  const anaerobicMinutes = Object.hasOwn(patch, 'anaerobicMinutes')
    ? patch.anaerobicMinutes ?? null
    : wasLive ? previous!.anaerobicMinutes : null
  const exerciseItems = Object.hasOwn(patch, 'exerciseItems')
    ? patch.exerciseItems ?? ''
    : wasLive ? previous!.exerciseItems : ''
  const strengthDone = Object.hasOwn(patch, 'strengthDone')
    ? patch.strengthDone ?? null
    : wasLive ? previous!.strengthDone : null

  const prevTs = previous ? dailyCheckinEffectiveTs(previous) : 0
  const nextUpdatedAt = previous ? monotonicTs(now, prevTs) : now
  const nextCompletedAt = patch.complete === true
    ? (wasLive && previous!.completedAt !== null ? previous!.completedAt : nextUpdatedAt)
    : (wasLive ? previous!.completedAt : null)

  if (
    wasLive &&
    previous!.id === canonicalId &&
    previous!.breathSeverity === breathSeverity &&
    previous!.aerobicMinutes === aerobicMinutes &&
    previous!.anaerobicMinutes === anaerobicMinutes &&
    previous!.exerciseItems === exerciseItems &&
    previous!.strengthDone === strengthDone &&
    previous!.completedAt === nextCompletedAt &&
    matches.length === 1
  ) {
    return previous!
  }

  const next = dailyCheckin({
    ...(previous ?? {}),
    id: canonicalId,
    dateKey: date,
    breathSeverity,
    aerobicMinutes,
    anaerobicMinutes,
    exerciseItems,
    strengthDone,
    completedAt: nextCompletedAt,
    createdAt: previous?.createdAt ?? now,
    updatedAt: nextUpdatedAt,
    deletedAt: null,
  })
  // Replace any duplicate entries for the same dateKey so only the canonical record remains.
  for (let i = checkins.length - 1; i >= 0; i--) {
    if (checkins[i]!.dateKey === date || checkins[i]!.id === canonicalId) {
      checkins.splice(i, 1)
    }
  }
  checkins.unshift(next)
  return next
}
