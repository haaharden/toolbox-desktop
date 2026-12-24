import { exercise, exerciseRange, inExerciseRange } from '../../contracts/exerciseScoring'
import { dayKey, isoWeekKey } from '../../dates'
import {
  boolean,
  effectiveFitnessGoal,
  effectiveMealReward,
  enumOf,
  exerciseTypes,
  fitnessGoal,
  integer,
  live,
  mealReward,
  normalizeExerciseTiers,
  pointsRules,
  rewardItem,
  rewardRule,
  string,
} from '../../model'
import { canonical } from '../merge'
import { extendPeaceSettings } from '../focusRounds'
import {
  awardPointRule,
  awardPoints,
  catalogRewardSourceKey,
  customRewardSourceKey,
  ensurePointsRules,
  manualEarn,
  pointSourceKey,
  redeem,
  redeemCustom,
  rememberRevokedPointSource,
  rewardDurationMinutes,
  revoke,
  settleFitnessWeeks,
  upsertRewardCatalog,
} from '../rewards'
import type { ZonedChangePort } from '../servicePorts'
import { active } from '../state'
import { monotonicTs } from '../timestamps'
import { args, dateKey, fields, id, optional, remove, required, save } from './helpers'

export function rewardHandlers(service: ZonedChangePort) {
  return {
    activeStopScrolling: (value?: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const day = p.dateKey === undefined ? dayKey(now, service.zone) : dateKey(p.dateKey)
      awardPointRule(docs.rewards, 'activeStopScrolling', pointSourceKey.activeStopScrolling(day), day, now, '主动结束刷屏')
    }),
    focusReturn: (value?: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const day = p.dateKey === undefined ? dayKey(now, service.zone) : dateKey(p.dateKey)
      awardPointRule(docs.rewards, 'focusReturn', pointSourceKey.focusReturn(day), day, now, '分心后回到任务')
    }),
    saveRule: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const patch = fields(p, ['id', 'name', 'points', 'triggerKind', 'enabled', 'dailyLimit', 'iconKey', 'todoScope',
        'categoryId', 'planId', 'keyword', 'habitId', 'planScope', 'usageMetric', 'maxUnlocks', 'maxScreenMinutes', 'tierGroup'])
      if (Object.hasOwn(patch, 'name')) patch.name = required(patch.name, '规则名称')
      if (Object.hasOwn(patch, 'keyword')) patch.keyword = optional(patch.keyword, '关键词')
      const rule = save(docs.rewards.rules, patch, rewardRule, now)
      required(rule.name, '规则名称')
      if (rule.points === 0) throw new Error('积分不能为 0')
      return rule
    }),
    savePointsRules: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const previous = ensurePointsRules(docs.rewards)
      const ruleKeys = ['reflection', 'dailyThought', 'sedentaryRecovery', 'activeStopScrolling', 'focusReturn', 'procrastinationStart5m', 'tomorrowPlan'] as const
      const next = pointsRules({
        ...Object.fromEntries(ruleKeys.map(key => [key,
          typeof p[key] === 'object' && p[key] !== null
            ? { ...(previous[key] as Record<string, unknown>), ...(p[key] as Record<string, unknown>) }
            : previous[key]])),
        updatedAt: monotonicTs(now, previous.updatedAt ?? 0),
      }, '积分规则')
      docs.rewards.pointsRules = next
      return next
    }),
    ensurePointsRules: () => service.change((docs) => ensurePointsRules(docs.rewards)),
    deleteRule: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.rewards.rules, id(args(value))), now)),
    saveReward: (value: unknown) => service.change((docs, _settings, now) => {
      upsertRewardCatalog(docs.rewards, now)
      const patch = fields(args(value), ['id', 'name', 'cost', 'note', 'iconKey', 'enabled', 'globalUnlock', 'durationMinutes', 'oneOff', 'content'])
      if (Object.hasOwn(patch, 'name')) patch.name = required(patch.name, '奖励名称')
      if (Object.hasOwn(patch, 'note')) patch.note = optional(patch.note, '备注')
      const reward = save(docs.rewards.rewards, patch, rewardItem, now)
      required(reward.name, '奖励名称')
      if (reward.cost <= 0) throw new Error('兑换积分必须大于 0')
      return reward
    }),
    ensureRewardCatalog: () => service.change((docs, _settings, now) => {
      upsertRewardCatalog(docs.rewards, now)
      return docs.rewards.rewards
    }),
    deleteReward: (value: unknown) => service.change((docs, _settings, now) => remove(active(docs.rewards.rewards, id(args(value))), now)),
    adjustPoints: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const points = integer(p.points, '分值')
      if (points === 0) throw new Error('积分不能为 0')
      return awardPoints(docs.rewards, points, required(p.title, '记分事由'), null, dayKey(now, service.zone), now)
    }),
    earn: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const sourceKey = p.sourceKey === undefined || p.sourceKey === null ? undefined : string(p.sourceKey, 'sourceKey')
      return manualEarn(docs.rewards, id(p), dayKey(now, service.zone), now, sourceKey)
    }),
    redeem: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const rewardId = id(p)
      const item = docs.rewards.rewards.find(row => row.id === rewardId && live(row))
      const redemptionId = p.redemptionId === undefined || p.redemptionId === null ? undefined : string(p.redemptionId, 'redemptionId')
      const sourceKey = catalogRewardSourceKey(rewardId, redemptionId?.trim() || String(now))
      const alreadyRedeemed = docs.rewards.ledger.some(row => row.revokedAt === null && row.sourceKey === sourceKey)
      const startedAt = Math.max(now, docs.focus.settings.peaceUntil)
      const result = redeem(docs.rewards, rewardId, dayKey(now, service.zone), now, { redemptionId, startedAt })
      if (item?.globalUnlock && item.durationMinutes > 0 && !alreadyRedeemed) {
        const duration = rewardDurationMinutes(item.durationMinutes, true)
        docs.focus.settings = extendPeaceSettings(docs.focus.settings, now, duration * 60_000)
      }
      return result
    }),
    redeemCustom: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const content = required(p.content, '奖励内容')
      const cost = integer(p.cost, '消耗积分')
      const globalUnlock = p.globalUnlock === undefined ? false : boolean(p.globalUnlock, '全局解除')
      const durationMinutes = p.durationMinutes === undefined ? 0 : integer(p.durationMinutes, '时长')
      const day = dayKey(now, service.zone)
      const redemptionIdValue = p.redemptionId ?? p.idempotencyKey
      const redemptionId = redemptionIdValue === undefined || redemptionIdValue === null ? undefined : string(redemptionIdValue, 'redemptionId')
      const sourceKey = customRewardSourceKey(content, day)
      const alreadyRedeemed = docs.rewards.ledger.some(row => row.revokedAt === null &&
        (row.sourceKey === sourceKey || (row.sourceKey?.startsWith(`custom-reward:${day}:`) && row.title === content.trim())))
      const startedAt = Math.max(now, docs.focus.settings.peaceUntil)
      const result = redeemCustom(docs.rewards, content, cost, globalUnlock, durationMinutes, day, now, { redemptionId, startedAt })
      if (globalUnlock && durationMinutes > 0 && !alreadyRedeemed) {
        const duration = rewardDurationMinutes(durationMinutes, true)
        docs.focus.settings = extendPeaceSettings(docs.focus.settings, now, duration * 60_000)
      }
      return result
    }),
    revoke: (value: unknown) => service.change((docs, settings, now) => {
      const targetId = id(args(value))
      rememberRevokedPointSource(settings, docs.rewards.ledger.find(row => row.id === targetId))
      revoke(docs.rewards, row => row.id === targetId, now)
    }),
    saveMealReward: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const prev = effectiveMealReward(docs.rewards)
      const enabled = Object.hasOwn(p, 'enabled') ? boolean(p.enabled, '记录饮食自动加分开关') : prev.enabled
      const rawPoints = Object.hasOwn(p, 'points') ? integer(p.points, '每次加分') : prev.points
      if (rawPoints < 0 || rawPoints > 1000) throw new Error('每次加分需为 0 至 1000 之间的整数')
      if (enabled && rawPoints < 1) throw new Error('开启自动加分时分值需至少为 1')
      if (docs.rewards.mealReward && enabled === prev.enabled && rawPoints === prev.points) return docs.rewards.mealReward
      const next = mealReward({ enabled, points: rawPoints, updatedAt: monotonicTs(now, prev.updatedAt) })
      docs.rewards.mealReward = next
      return next
    }),
    saveFitnessGoal: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      settleFitnessWeeks(docs, settings, now, service.zone)
      const prev = effectiveFitnessGoal(docs.rewards)
      const exerciseType = Object.hasOwn(p, 'exerciseType')
        ? enumOf(...exerciseTypes)(p.exerciseType, '运动类型')
        : prev.exerciseType
      const weeklyAerobicMinutes = Object.hasOwn(p, 'weeklyAerobicMinutes')
        ? integer(p.weeklyAerobicMinutes, '每周有氧目标')
        : prev.weeklyAerobicMinutes
      const weeklyStrengthSessions = Object.hasOwn(p, 'weeklyStrengthSessions')
        ? integer(p.weeklyStrengthSessions, '每周力量目标')
        : prev.weeklyStrengthSessions
      const weeklyRewardEnabled = Object.hasOwn(p, 'weeklyRewardEnabled')
        ? boolean(p.weeklyRewardEnabled, '每周自动奖励开关')
        : prev.weeklyRewardEnabled
      const weeklyRewardPoints = Object.hasOwn(p, 'weeklyRewardPoints')
        ? integer(p.weeklyRewardPoints, '每周奖励分值')
        : prev.weeklyRewardPoints
      if (weeklyAerobicMinutes < 0 || weeklyAerobicMinutes > 10080) throw new Error('有氧目标需在 0 至 10080 分钟之间')
      if (weeklyStrengthSessions < 0 || weeklyStrengthSessions > 7) throw new Error('力量目标需在 0 至 7 次之间')
      if ((exerciseType === 'aerobic' || exerciseType === 'both') && weeklyAerobicMinutes < 1) {
        throw new Error('有氧目标需至少 1 分钟')
      }
      if ((exerciseType === 'strength' || exerciseType === 'both') && weeklyStrengthSessions < 1) {
        throw new Error('力量目标需至少 1 次')
      }
      if (weeklyRewardPoints < 0 || weeklyRewardPoints > 10000) throw new Error('每周奖励分值需在 0 至 10000 之间')
      if (weeklyRewardEnabled && weeklyRewardPoints < 1) throw new Error('开启每周奖励时分值需至少为 1')
      const rawAerobicIdeal = Object.hasOwn(p, 'weeklyAerobicIdealMinutes')
        ? integer(p.weeklyAerobicIdealMinutes, '有氧理想目标')
        : prev.weeklyAerobicIdealMinutes
      const rawStrengthIdeal = Object.hasOwn(p, 'weeklyStrengthIdealSessions')
        ? integer(p.weeklyStrengthIdealSessions, '力量理想目标')
        : prev.weeklyStrengthIdealSessions
      const weeklyAerobicIdealMinutes = Math.max(weeklyAerobicMinutes, Math.min(10080, rawAerobicIdeal))
      const weeklyStrengthIdealSessions = Math.max(weeklyStrengthSessions, Math.min(7, rawStrengthIdeal))
      const rawDailyTiers = Object.hasOwn(p, 'dailyTiers') ? p.dailyTiers : prev.dailyTiers
      let dailyTiers = prev.dailyTiers
      if (Object.hasOwn(p, 'dailyTiers')) {
        if (rawDailyTiers === null || rawDailyTiers === undefined) {
          dailyTiers = undefined
        } else if (Array.isArray(rawDailyTiers)) {
          const parsedTiers = rawDailyTiers.map((row, idx) => {
            const obj = args(row)
            const minutes = integer(obj.minutes, `梯度 #${idx + 1} 分钟`)
            const points = integer(obj.points, `梯度 #${idx + 1} 分值`)
            if (minutes < 1 || minutes > 1440) throw new Error('梯度分钟需在 1 至 1440 之间')
            if (points < 1 || points > 10000) throw new Error('梯度分值需在 1 至 10000 之间')
            return { minutes, points }
          })
          const normalized = normalizeExerciseTiers(parsedTiers)
          if (!normalized.length) throw new Error('至少保留一个运动梯度档位')
          dailyTiers = normalized
        } else {
          throw new Error('运动梯度格式无效')
        }
      }
      const dailyRateEnabled = Object.hasOwn(p, 'dailyRateEnabled') ? boolean(p.dailyRateEnabled, '每日运动开关') : prev.dailyRateEnabled
      const dailyUnitMinutes = Object.hasOwn(p, 'dailyUnitMinutes') ? integer(p.dailyUnitMinutes, '每日运动单位分钟') : prev.dailyUnitMinutes
      const dailyUnitPoints = Object.hasOwn(p, 'dailyUnitPoints') ? integer(p.dailyUnitPoints, '每日运动单位分值') : prev.dailyUnitPoints
      const anaerobicEnabled = Object.hasOwn(p, 'anaerobicEnabled') ? boolean(p.anaerobicEnabled, '无氧运动开关') : prev.anaerobicEnabled
      const anaerobicMinMinutes = Object.hasOwn(p, 'anaerobicMinMinutes') ? integer(p.anaerobicMinMinutes, '无氧运动门槛分钟') : prev.anaerobicMinMinutes
      const anaerobicPoints = Object.hasOwn(p, 'anaerobicPoints') ? integer(p.anaerobicPoints, '无氧运动分值') : prev.anaerobicPoints
      if (dailyUnitMinutes !== undefined && !inExerciseRange(dailyUnitMinutes, exercise.dailyUnitMinutes)) throw new Error(`每日运动分钟需在 ${exerciseRange(exercise.dailyUnitMinutes, ' 至 ')} 之间`)
      if (dailyUnitPoints !== undefined && !inExerciseRange(dailyUnitPoints, exercise.dailyUnitPoints)) throw new Error(`每日运动分值需在 ${exerciseRange(exercise.dailyUnitPoints, ' 至 ')} 之间`)
      if (anaerobicMinMinutes !== undefined && !inExerciseRange(anaerobicMinMinutes, exercise.anaerobicMinMinutes)) throw new Error(`无氧门槛分钟需在 ${exerciseRange(exercise.anaerobicMinMinutes, ' 至 ')} 之间`)
      if (anaerobicPoints !== undefined && !inExerciseRange(anaerobicPoints, exercise.anaerobicPoints)) throw new Error(`无氧分值需在 ${exerciseRange(exercise.anaerobicPoints, ' 至 ')} 之间`)
      const currentWeek = isoWeekKey(dayKey(now, service.zone))
      const rewardStartWeek = prev.rewardStartWeek ?? (weeklyRewardEnabled ? currentWeek : null)
      const changed = exerciseType !== prev.exerciseType
        || weeklyAerobicMinutes !== prev.weeklyAerobicMinutes
        || weeklyStrengthSessions !== prev.weeklyStrengthSessions
        || weeklyAerobicIdealMinutes !== prev.weeklyAerobicIdealMinutes
        || weeklyStrengthIdealSessions !== prev.weeklyStrengthIdealSessions
        || weeklyRewardEnabled !== prev.weeklyRewardEnabled
        || weeklyRewardPoints !== prev.weeklyRewardPoints
        || rewardStartWeek !== prev.rewardStartWeek
        || canonical(dailyTiers ?? null) !== canonical(prev.dailyTiers ?? null)
        || dailyRateEnabled !== prev.dailyRateEnabled
        || dailyUnitMinutes !== prev.dailyUnitMinutes
        || dailyUnitPoints !== prev.dailyUnitPoints
        || anaerobicEnabled !== prev.anaerobicEnabled
        || anaerobicMinMinutes !== prev.anaerobicMinMinutes
        || anaerobicPoints !== prev.anaerobicPoints
      if (docs.rewards.fitnessGoal && !changed) return docs.rewards.fitnessGoal
      const next = fitnessGoal({
        version: docs.rewards.fitnessGoal ? prev.version + 1 : 1,
        exerciseType,
        weeklyAerobicMinutes,
        weeklyStrengthSessions,
        weeklyAerobicIdealMinutes,
        weeklyStrengthIdealSessions,
        weeklyRewardEnabled,
        weeklyRewardPoints,
        rewardStartWeek,
        updatedAt: monotonicTs(now, prev.updatedAt),
        ...(dailyTiers ? { dailyTiers } : {}),
        ...(dailyRateEnabled !== undefined ? { dailyRateEnabled } : {}),
        ...(dailyUnitMinutes !== undefined ? { dailyUnitMinutes } : {}),
        ...(dailyUnitPoints !== undefined ? { dailyUnitPoints } : {}),
        ...(anaerobicEnabled !== undefined ? { anaerobicEnabled } : {}),
        ...(anaerobicMinMinutes !== undefined ? { anaerobicMinMinutes } : {}),
        ...(anaerobicPoints !== undefined ? { anaerobicPoints } : {}),
      })
      docs.rewards.fitnessGoal = next
      return next
    }),
  }
}
