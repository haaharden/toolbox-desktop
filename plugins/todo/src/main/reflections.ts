import { journal, live } from '../model'
import type { Documents, Journal, ReflectionTopic } from '../model'
import { awardPoints, revokeSource } from './rewards'
import { effectiveTs, monotonicTs } from './timestamps'

export function settleReflection(rewards: Documents['rewards'], topic: ReflectionTopic, date: string, content: string, now: number, wasFilled = false) {
  if (!content.trim()) {
    revokeSource(rewards, 'reflection', topic.id, date, now)
    return
  }
  const source = 'reflection:' + topic.id + ':' + date + ':custom'
  if (wasFilled && rewards.ledger.some(row => row.sourceKey === source)) return
  awardPoints(rewards, topic.points, '每日反思：' + topic.name, source, date, now)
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
