import { addDays, isoWeekKey } from '../dates'
import { dailyCheckin, defaultFitnessGoal, live } from '../model'
import type { DailyReflectionCheckin, Documents, ExerciseType, FitnessGoalConfig } from '../model'

export const DEFAULT_REFLECTION_REMINDER_TIME = '21:00'

export const BREATH_SEVERITY_OPTIONS = [
  { value: 0, label: '无' },
  { value: 1, label: '轻微' },
  { value: 2, label: '中等' },
  { value: 3, label: '严重' },
  { value: 4, label: '非常严重' },
] as const

export type BreathSeverity = 0 | 1 | 2 | 3 | 4

export const AEROBIC_TARGET_MINUTES = 150
export const AEROBIC_IDEAL_MINUTES = 180
export const STRENGTH_TARGET_DAYS = 2
export const STRENGTH_IDEAL_DAYS = 3

export const dailyCheckinId = (dateKey: string) => 'daily-checkin:' + dateKey

export function checkinEffectiveTs(item: Pick<DailyReflectionCheckin, 'createdAt' | 'updatedAt' | 'completedAt' | 'deletedAt'>) {
  return Math.max(item.createdAt, item.updatedAt, item.completedAt ?? 0, item.deletedAt ?? 0)
}

export function activeCheckinForDate(checkins: readonly DailyReflectionCheckin[], dateKey: string): DailyReflectionCheckin | null {
  let winner: DailyReflectionCheckin | null = null
  for (const row of checkins) {
    if (!live(row) || row.dateKey !== dateKey) continue
    if (!winner || checkinEffectiveTs(row) > checkinEffectiveTs(winner)) winner = row
  }
  return winner
}

export function weekMondayOf(dateKey: string): string {
  const wd = new Date(dateKey + 'T00:00:00Z').getUTCDay()
  return addDays(dateKey, -((wd + 6) % 7))
}

export function weekRangeOf(dateKey: string): { weekStart: string; weekEnd: string } {
  const weekStart = weekMondayOf(dateKey)
  return { weekStart, weekEnd: addDays(weekStart, 6) }
}

export interface ExerciseDayOverride {
  dateKey: string
  aerobicMinutes: number | null
  anaerobicMinutes?: number | null
  strengthDone: boolean | null
}

export interface WeeklyExerciseProgress {
  weekKey: string
  weekStart: string
  weekEnd: string
  exerciseType: ExerciseType
  goalVersion: number
  rewardEnabled: boolean
  rewardPoints: number
  aerobicMinutes: number
  aerobicTarget: number
  aerobicIdeal: number
  aerobicRemaining: number
  aerobicIdealRemaining: number
  aerobicStatus: 'below' | 'met' | 'ideal'
  strengthDays: number
  strengthTarget: number
  strengthIdeal: number
  strengthRemaining: number
  strengthIdealRemaining: number
  strengthStatus: 'below' | 'met' | 'ideal'
  bothMet: boolean
  goalMet: boolean
}

export interface UnifiedExerciseProgress {
  weekStart: string
  weekEnd: string
  totalMinutes: number
  targetMinutes: number
  remainingMinutes: number
  progressPercent: number
}

/** Unified weekly target used by the upgraded Windows view.  The legacy
 * aerobic/strength fields remain readable for older clients, while this view
 * intentionally counts all recorded movement minutes together. */
export function computeUnifiedExerciseProgress(
  checkins: readonly DailyReflectionCheckin[], referenceDate: string, targetMinutes = 150,
  liveOverride?: ExerciseDayOverride | null,
): UnifiedExerciseProgress {
  const { weekStart, weekEnd } = weekRangeOf(referenceDate)
  const byDate = new Map<string, DailyReflectionCheckin>()
  for (const row of checkins) {
    if (live(row) && row.dateKey >= weekStart && row.dateKey <= weekEnd) {
      const prev = byDate.get(row.dateKey)
      if (!prev || checkinEffectiveTs(row) >= checkinEffectiveTs(prev)) byDate.set(row.dateKey, row)
    }
  }
  if (liveOverride && liveOverride.dateKey >= weekStart && liveOverride.dateKey <= weekEnd) {
    byDate.set(liveOverride.dateKey, dailyCheckin({ id: dailyCheckinId(liveOverride.dateKey), dateKey: liveOverride.dateKey,
      aerobicMinutes: liveOverride.aerobicMinutes, anaerobicMinutes: liveOverride.anaerobicMinutes ?? null,
      strengthDone: liveOverride.strengthDone, createdAt: 0, updatedAt: Number.MAX_SAFE_INTEGER }))
  }
  const totalMinutes = [...byDate.values()].reduce((sum, row) => sum + (row.aerobicMinutes ?? 0) + (row.anaerobicMinutes ?? 0), 0)
  return { weekStart, weekEnd, totalMinutes, targetMinutes: Math.max(0, targetMinutes),
    remainingMinutes: Math.max(0, targetMinutes - totalMinutes), progressPercent: targetMinutes > 0 ? Math.min(100, Math.round(totalMinutes / targetMinutes * 100)) : 0 }
}

export function exerciseDailyTierDelta(totalMinutes: number, tiers: readonly number[], previouslyAwarded = 0) {
  const reached = tiers.filter(value => totalMinutes >= value).length
  return Math.max(0, reached - previouslyAwarded)
}

export function computeWeeklyExerciseProgress(
  checkins: readonly DailyReflectionCheckin[],
  referenceDate: string,
  liveOverride?: ExerciseDayOverride | null,
  goal?: FitnessGoalConfig | null,
): WeeklyExerciseProgress {
  const cfg = goal ?? defaultFitnessGoal()
  const aerobicTarget = cfg.weeklyAerobicMinutes
  const aerobicIdeal = cfg.weeklyAerobicIdealMinutes
  const strengthTarget = cfg.weeklyStrengthSessions
  const strengthIdeal = cfg.weeklyStrengthIdealSessions
  const { weekStart, weekEnd } = weekRangeOf(referenceDate)
  const weekKey = isoWeekKey(weekStart)
  const byDate = new Map<string, { aerobicMinutes: number | null; anaerobicMinutes: number | null; strengthDone: boolean | null; ts: number }>()
  for (const row of checkins) {
    if (!live(row) || row.dateKey < weekStart || row.dateKey > weekEnd) continue
    const ts = checkinEffectiveTs(row)
    const prev = byDate.get(row.dateKey)
    if (!prev || ts >= prev.ts) {
      byDate.set(row.dateKey, {
        aerobicMinutes: row.aerobicMinutes,
        anaerobicMinutes: row.anaerobicMinutes,
        strengthDone: row.strengthDone,
        ts,
      })
    }
  }
  if (liveOverride && liveOverride.dateKey >= weekStart && liveOverride.dateKey <= weekEnd) {
    byDate.set(liveOverride.dateKey, {
      aerobicMinutes: liveOverride.aerobicMinutes,
      anaerobicMinutes: liveOverride.anaerobicMinutes ?? null,
      strengthDone: liveOverride.strengthDone,
      ts: Number.MAX_SAFE_INTEGER,
    })
  }
  let aerobicMinutes = 0
  let totalMinutes = 0
  let strengthDays = 0
  for (const day of byDate.values()) {
    const aero = typeof day.aerobicMinutes === 'number' && Number.isFinite(day.aerobicMinutes) && day.aerobicMinutes > 0
      ? Math.floor(day.aerobicMinutes) : 0
    const anaero = typeof day.anaerobicMinutes === 'number' && Number.isFinite(day.anaerobicMinutes) && day.anaerobicMinutes > 0
      ? Math.floor(day.anaerobicMinutes) : 0
    aerobicMinutes += aero
    totalMinutes += aero + anaero
    if (day.strengthDone === true || (day.strengthDone === null && anaero > 0)) {
      strengthDays += 1
    }
  }
  const unifiedAerobic = cfg.exerciseType === 'aerobic' && strengthTarget === 0
  const effectiveMinutes = unifiedAerobic ? totalMinutes : aerobicMinutes
  const aerobicRemaining = Math.max(0, aerobicTarget - effectiveMinutes)
  const aerobicIdealRemaining = Math.max(0, aerobicIdeal - effectiveMinutes)
  const aerobicMet = aerobicTarget > 0 && effectiveMinutes >= aerobicTarget
  const aerobicStatus: WeeklyExerciseProgress['aerobicStatus'] =
    aerobicTarget > 0 && aerobicIdeal > aerobicTarget && effectiveMinutes >= aerobicIdeal
      ? 'ideal'
      : aerobicMet
        ? 'met'
        : 'below'

  const strengthRemaining = Math.max(0, strengthTarget - strengthDays)
  const strengthIdealRemaining = Math.max(0, strengthIdeal - strengthDays)
  const strengthMet = strengthTarget > 0 && strengthDays >= strengthTarget
  const strengthStatus: WeeklyExerciseProgress['strengthStatus'] =
    strengthTarget > 0 && strengthIdeal > strengthTarget && strengthDays >= strengthIdeal
      ? 'ideal'
      : strengthMet
        ? 'met'
        : 'below'

  const bothMet = aerobicMet && strengthMet
  const goalMet = cfg.exerciseType === 'aerobic' ? aerobicMet
    : cfg.exerciseType === 'strength' ? strengthMet
      : bothMet

  return {
    weekKey,
    weekStart,
    weekEnd,
    exerciseType: cfg.exerciseType,
    goalVersion: cfg.version,
    rewardEnabled: cfg.weeklyRewardEnabled,
    rewardPoints: cfg.weeklyRewardPoints,
    aerobicMinutes,
    aerobicTarget,
    aerobicIdeal,
    aerobicRemaining,
    aerobicIdealRemaining,
    aerobicStatus,
    strengthDays,
    strengthTarget,
    strengthIdeal,
    strengthRemaining,
    strengthIdealRemaining,
    strengthStatus,
    bothMet,
    goalMet,
  }
}

export function effectiveReflectionReminderTime(
  journals: Pick<Documents['journals'], 'reflectionReminderTime' | 'reflectionReminderUpdatedAt'>,
): string | null {
  if (journals.reflectionReminderTime !== null) return journals.reflectionReminderTime
  return journals.reflectionReminderUpdatedAt === 0 ? DEFAULT_REFLECTION_REMINDER_TIME : null
}

export function isDailyReflectionCompleted(journals: Documents['journals'], dateKey: string): boolean {
  const checkin = activeCheckinForDate(journals.dailyCheckins, dateKey)
  if (checkin !== null) {
    return checkin.completedAt !== null
  }
  const topics = journals.reflectionTopics.filter(topic => live(topic) && !topic.archived)
  const todayEntries = journals.entries.filter(row => live(row) && row.dateKey === dateKey && row.id !== 'daily-thought:' + dateKey)
  if (topics.length > 0) {
    const filledIds = new Set(
      todayEntries.filter(row => row.topicId !== null && row.content.trim().length > 0).map(row => row.topicId),
    )
    return topics.every(topic => filledIds.has(topic.id))
  }
  return todayEntries.some(row => Boolean(
    row.content.trim() || row.title.trim() || row.mood || row.energyLevel !== null || row.tomorrowOneThing.trim(),
  ))
}

export function shouldWarnBeforeCompletingReflection(
  activeTopicCount: number,
  answeredTopicCount: number,
  alreadyCompleted: boolean,
): boolean {
  return !alreadyCompleted && activeTopicCount > 0 && answeredTopicCount === 0
}
