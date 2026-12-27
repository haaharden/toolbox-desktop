import { live } from '../model'
import type { Thought, ThoughtIdea } from '../model'

export function ideaSource(id: string) {
  if (id.startsWith('dot:')) return 'Dot'
  return id.startsWith('idea:') ? '问题转入' : '手记'
}

// IDs are shared with Android. An explicit Dot link may arrive before its task.
// Never create a substitute in that case, or revive a deleted task on retry.
export function ideaTask(thoughtId: string, ideaId: string) {
  const link = /^dot:[^:]+:(.+)$/.exec(ideaId)?.[1]
  if (link) {
    try { return { id: decodeURIComponent(link), external: true } }
    catch { return { id: '', external: true } }
  }
  return { id: 'idea-task:' + encodeURIComponent(thoughtId) + ':' + encodeURIComponent(ideaId), external: false }
}

export function draftIsCurrent(topic: Thought, latest?: ThoughtIdea) {
  return !!topic.content.trim() && (!latest || (topic.contentAt ?? topic.updatedAt) > Math.max(latest.createdAt, latest.updatedAt))
}

export function matchesIdea(idea: ThoughtIdea, query: string) {
  return live(idea) && (idea.content.toLowerCase().includes(query) || ideaSource(idea.id).toLowerCase().includes(query))
}

export function matchesThought(topic: Thought, query: string) {
  return live(topic) && (topic.title.toLowerCase().includes(query) || topic.content.toLowerCase().includes(query)
    || topic.ideas.some(idea => matchesIdea(idea, query)))
}
