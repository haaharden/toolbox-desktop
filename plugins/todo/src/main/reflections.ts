import { dailyCheckinId } from '../contracts/dailyCheckins'
import { DAILY_THOUGHT_DEFAULT_TITLE, type DailyThoughtAnswer } from '../contracts/dailyThought'
import { dailyCheckin, journal, live } from '../model'
import type { DailyReflectionCheckin, Documents, Journal, ReflectionTopic } from '../model'
import { dailyCheckinEffectiveTs, effectiveTs, monotonicTs } from './timestamps'

export function saveReflection(docs: Documents, topic: ReflectionTopic, date: string, content: string, now: number, _zone?: string): Journal {
  const entries = docs.journals.entries
  const id = 'reflection:' + topic.id + ':' + date
  const previous = entries.filter(row => live(row) && row.dateKey === date && row.topicId === topic.id)
    .sort((a, b) => b.updatedAt - a.updatedAt)[0] ?? entries.find(row => row.id === id)
  if (previous && live(previous) && previous.title === topic.name && previous.content === content) {
    return previous
  }
  const entry = journal({ ...previous, id: previous?.id ?? id, createdAt: previous?.createdAt ?? now,
    updatedAt: previous ? monotonicTs(now, effectiveTs(previous)) : now, deletedAt: null,
    topicId: topic.id, dateKey: date, title: topic.name, content })
  if (previous) entries[entries.indexOf(previous)] = entry
  else entries.unshift(entry)
  return entry
}

/** Persist today's thinking progress as a normal journal entry so no new behavior
 * event array is added to the sync contract. */
export function saveDailyThought(docs: Documents, date: string, answer: DailyThoughtAnswer, now: number, title = DAILY_THOUGHT_DEFAULT_TITLE, _zone?: string): Journal {
  const id = 'daily-thought:' + date
  const previous = docs.journals.entries.find(row => row.id === id)
  const content = answer
  if (previous && live(previous) && previous.title === title && previous.content === content) {
    return previous
  }
  const entry = journal({ ...(previous ?? {}), id, dateKey: date, title, content,
    topicId: null, createdAt: previous?.createdAt ?? now, updatedAt: previous ? monotonicTs(now, effectiveTs(previous)) : now, deletedAt: null })
  if (previous) docs.journals.entries[docs.journals.entries.indexOf(previous)] = entry
  else docs.journals.entries.unshift(entry)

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
    : Object.hasOwn(patch, 'anaerobicMinutes')
      ? (anaerobicMinutes !== null ? anaerobicMinutes > 0 : null)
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
  for (let i = checkins.length - 1; i >= 0; i--) {
    if (checkins[i]!.dateKey === date || checkins[i]!.id === canonicalId) {
      checkins.splice(i, 1)
    }
  }
  checkins.unshift(next)
  return next
}
