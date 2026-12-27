import { DAILY_THOUGHT_DEFAULT_TITLE, dailyThoughtAnswers, todayThoughtProgress } from '../../contracts/dailyThought'
import { dayKey } from '../../dates'
import { boolean, effectiveFitnessGoal, enumOf, integer, journal, live, reflectionTopic, string, thought, thoughtIdea } from '../../model'
import { saveDailyCheckin, saveDailyThought, saveReflection, settleDailyReflectionPoints } from '../reflections'
import type { DailyCheckinPatch } from '../reflections'
import { awardDailyExercisePoints, awardPointRule, pointSourceKey, settleFitnessWeeks } from '../rewards'
import type { JournalPort } from '../servicePorts'
import { active } from '../state'
import { args, changeThinking, checkRevision, dateKey, fields, id, normalizeText, optional, remove, required, save } from './helpers'

export function journalHandlers(service: JournalPort) {
  return {
    saveThought: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value), existing = typeof p.id === 'string' ? active(docs.thoughts.thoughts, p.id) : undefined
      const patch = fields(p, ['id', 'content', 'pinned'])
      if (Object.hasOwn(patch, 'content')) patch.content = optional(patch.content, '正文')
      const saved = save(docs.thoughts.thoughts, { ...patch, title: required(p.title ?? existing?.title, '主题标题') }, thought, now)
      if (existing) saved.contentAt = saved.content === existing.content ? existing.contentAt ?? existing.updatedAt : null
      if (!existing && p.firstIdea !== undefined && string(p.firstIdea, '第一条想法').trim()) {
        save(saved.ideas, { content: required(p.firstIdea, '第一条想法') }, thoughtIdea, now)
      }
      const today = dayKey(now, service.zone)
      saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary, service.zone)
      return saved
    }),
    saveThoughtIdea: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value), topic = active(docs.thoughts.thoughts, string(p.thoughtId, '主题 ID'))
      if (p.id !== undefined) checkRevision(active(topic.ideas, id(p)), p.expected)
      const saved = save(topic.ideas, { ...fields(p, ['id']), content: required(p.content, '想法') }, thoughtIdea, now)
      const today = dayKey(now, service.zone)
      saveDailyThought(docs, today, 'yes', now, todayThoughtProgress(docs, today, service.zone).summary, service.zone)
      return saved
    }),
    deleteThoughtIdea: (value: unknown) => changeThinking(service, (docs, now) => {
      const p = args(value), topic = active(docs.thoughts.thoughts, string(p.thoughtId, '主题 ID'))
      const idea = active(topic.ideas, id(p))
      checkRevision(idea, p.expected)
      remove(idea, now)
    }),
    deleteThought: (value: unknown) => changeThinking(service, (docs, now) => {
      const topic = active(docs.thoughts.thoughts, id(args(value)))
      topic.contentAt ??= topic.updatedAt
      remove(topic, now)
    }),
    saveJournal: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), entries = docs.journals.entries
      const byId = typeof p.id === 'string' ? active(entries, p.id) : undefined
      const date = dateKey(p.dateKey ?? byId?.dateKey ?? dayKey(now, service.zone))
      const existing = byId ?? (p.upsertByDate === true
        ? entries.find(entry => live(entry) && entry.topicId === null && entry.dateKey === date && !entry.id.startsWith('daily-thought:') && !entry.id.startsWith('dot:'))
        : undefined)
      const content = normalizeText(string(p.content ?? existing?.content ?? ''))
      const patch = fields(p, ['title', 'mood', 'energyLevel', 'tomorrowOneThing'])
      if (Object.hasOwn(patch, 'title')) patch.title = optional(patch.title, '标题')
      const saved = save(entries, { ...patch, id: existing?.id, content, dateKey: date }, itemValue => {
        const entry = journal(itemValue)
        if (!entry.content.trim() && !entry.title.trim() && !entry.mood && entry.energyLevel === null && !entry.tomorrowOneThing.trim()) {
          throw new Error('请填写至少一项日记内容')
        }
        return entry
      }, now)
      if (saved.tomorrowOneThing.trim()) awardPointRule(docs.rewards, 'tomorrowPlan', pointSourceKey.tomorrowPlan(date), date, now, '做出明天计划', saved.tomorrowOneThing, service.zone)
      return saved
    }),
    deleteJournal: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.journals.entries, id(args(value))), now)),
    saveReflectionTopic: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), topics = docs.journals.reflectionTopics
      const previous = typeof p.id === 'string' ? active(topics, p.id) : undefined
      const patch = fields(p, ['id', 'prompt', 'points', 'order', 'archived'])
      if (Object.hasOwn(patch, 'prompt')) patch.prompt = normalizeText(string(patch.prompt, '提示'))
      if (!previous && patch.order === undefined) patch.order = Math.max(-1, ...topics.filter(live).map(topic => topic.order)) + 1
      return save(topics, { ...patch, name: required(p.name ?? previous?.name, '主题名称') }, reflectionTopic, now)
    }),
    deleteReflectionTopic: (value: unknown) => service.change((docs, _settings, now) =>
      remove(active(docs.journals.reflectionTopics, id(args(value))), now)),
    saveReflectionEntry: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), topic = active(docs.journals.reflectionTopics, string(p.topicId, '主题 ID'))
      return saveReflection(docs, topic, dateKey(p.dateKey), normalizeText(string(p.content, '正文')), now, service.zone)
    }),
    markReflectionDone: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), topic = active(docs.journals.reflectionTopics, string(p.topicId, '主题 ID')), date = dateKey(p.dateKey)
      const existing = docs.journals.entries.find(row => live(row) && row.dateKey === date && row.topicId === topic.id)
      return existing?.content.trim() ? existing : saveReflection(docs, topic, date, '今日已复盘', now, service.zone)
    }),
    saveDailyCheckin: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      const date = dateKey(p.dateKey ?? dayKey(now, service.zone))
      const patch: DailyCheckinPatch = {}
      if (Object.hasOwn(p, 'breathSeverity')) {
        if (p.breathSeverity === null) patch.breathSeverity = null
        else {
          const level = integer(p.breathSeverity, '口气严重程度')
          if (level < 0 || level > 4) throw new Error('口气严重程度需在 0 至 4 之间')
          patch.breathSeverity = level
        }
      }
      if (Object.hasOwn(p, 'aerobicMinutes')) {
        if (p.aerobicMinutes === null) patch.aerobicMinutes = null
        else {
          const mins = integer(p.aerobicMinutes, '有氧分钟')
          if (mins < 0 || mins > 1440) throw new Error('有氧分钟需在 0 至 1440 之间')
          patch.aerobicMinutes = mins
        }
      }
      if (Object.hasOwn(p, 'anaerobicMinutes')) {
        if (p.anaerobicMinutes === null) patch.anaerobicMinutes = null
        else {
          const mins = integer(p.anaerobicMinutes, '无氧分钟')
          if (mins < 0 || mins > 1440) throw new Error('无氧分钟需在 0 至 1440 之间')
          patch.anaerobicMinutes = mins
        }
      }
      if (Object.hasOwn(p, 'exerciseItems')) {
        patch.exerciseItems = normalizeText(string(p.exerciseItems, '运动项目')).trim()
      }
      if (Object.hasOwn(p, 'strengthDone')) {
        if (p.strengthDone === null) patch.strengthDone = null
        else patch.strengthDone = boolean(p.strengthDone, '力量训练')
      }
      if (p.complete === true) patch.complete = true
      if (Array.isArray(p.entries)) {
        for (const raw of p.entries) {
          const item = args(raw)
          const topic = active(docs.journals.reflectionTopics, string(item.topicId, '主题 ID'))
          saveReflection(docs, topic, date, normalizeText(string(item.content, '正文')), now, service.zone)
        }
      }
      const saved = saveDailyCheckin(docs, date, patch, now)
      if (saved.completedAt !== null) {
        settleDailyReflectionPoints(docs, date, now, service.zone)
      }
      const totalExerciseMinutes = (saved.aerobicMinutes ?? 0) + (saved.anaerobicMinutes ?? 0)
      const currentGoal = effectiveFitnessGoal(docs.rewards)
      if (!currentGoal.weeklyRewardEnabled && (totalExerciseMinutes > 0 || (saved.anaerobicMinutes ?? 0) > 0)) {
        awardDailyExercisePoints(docs.rewards, date, totalExerciseMinutes, saved.anaerobicMinutes ?? 0, currentGoal, now, service.zone)
      }
      settleFitnessWeeks(docs, settings, now, service.zone)
      if (saved.completedAt !== null && date === dayKey(now, service.zone)) {
        settings.reflectionRemindedOn = date
        settings.reflectionSnoozeDate = null
        settings.reflectionSnoozeUntil = null
      }
      return saved
    }),
    saveDailyThought: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const date = p.dateKey === undefined ? dayKey(now, service.zone) : dateKey(p.dateKey)
      const answer = enumOf(...dailyThoughtAnswers)(p.answer ?? 'draft', '每日思考回答')
      const title = p.question === undefined
        ? (todayThoughtProgress(docs, date, service.zone).summary || DAILY_THOUGHT_DEFAULT_TITLE)
        : required(p.question, '思考内容')
      return saveDailyThought(docs, date, answer, now, title, service.zone)
    }),
    snoozeReflection: (value?: unknown) => {
      const p = args(value)
      const minutes = p.minutes === undefined ? 30 : integer(p.minutes, '延后分钟')
      return service.snoozeReflection(minutes)
    },
  }
}
