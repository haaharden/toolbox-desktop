import { effectiveFitnessGoal, enumOf, exerciseTypes, fitnessGoal, integer } from '../../model'
import type { ZonedChangePort } from '../servicePorts'
import { monotonicTs } from '../timestamps'
import { args } from './helpers'

// Fitness targets share a document with historical rewards. Never edit the old scoring
// settings or settle a past week when adjusting a target.
export function rewardHandlers(service: ZonedChangePort) {
  return {
    saveFitnessGoal: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const allowed = ['exerciseType', 'weeklyAerobicMinutes', 'weeklyStrengthSessions', 'weeklyAerobicIdealMinutes', 'weeklyStrengthIdealSessions']
      if (Object.keys(p).some(key => !allowed.includes(key))) throw new Error('只能设置运动目标，积分已停用')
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
      if (weeklyAerobicMinutes < 0 || weeklyAerobicMinutes > 10080) throw new Error('有氧目标需在 0 至 10080 分钟之间')
      if (weeklyStrengthSessions < 0 || weeklyStrengthSessions > 7) throw new Error('力量目标需在 0 至 7 次之间')
      if ((exerciseType === 'aerobic' || exerciseType === 'both') && weeklyAerobicMinutes < 1) {
        throw new Error('有氧目标需至少 1 分钟')
      }
      if ((exerciseType === 'strength' || exerciseType === 'both') && weeklyStrengthSessions < 1) {
        throw new Error('力量目标需至少 1 次')
      }
      const rawAerobicIdeal = Object.hasOwn(p, 'weeklyAerobicIdealMinutes')
        ? integer(p.weeklyAerobicIdealMinutes, '有氧理想目标')
        : prev.weeklyAerobicIdealMinutes
      const rawStrengthIdeal = Object.hasOwn(p, 'weeklyStrengthIdealSessions')
        ? integer(p.weeklyStrengthIdealSessions, '力量理想目标')
        : prev.weeklyStrengthIdealSessions
      const weeklyAerobicIdealMinutes = Math.max(weeklyAerobicMinutes, Math.min(10080, rawAerobicIdeal))
      const weeklyStrengthIdealSessions = Math.max(weeklyStrengthSessions, Math.min(7, rawStrengthIdeal))
      const changed = exerciseType !== prev.exerciseType
        || weeklyAerobicMinutes !== prev.weeklyAerobicMinutes
        || weeklyStrengthSessions !== prev.weeklyStrengthSessions
        || weeklyAerobicIdealMinutes !== prev.weeklyAerobicIdealMinutes
        || weeklyStrengthIdealSessions !== prev.weeklyStrengthIdealSessions
      if (docs.rewards.fitnessGoal && !changed) return docs.rewards.fitnessGoal
      const next = fitnessGoal({
        ...prev,
        version: docs.rewards.fitnessGoal ? prev.version + 1 : 1,
        exerciseType,
        weeklyAerobicMinutes,
        weeklyStrengthSessions,
        weeklyAerobicIdealMinutes,
        weeklyStrengthIdealSessions,
        updatedAt: monotonicTs(now, prev.updatedAt),
      })
      docs.rewards.fitnessGoal = next
      return next
    }),
  }
}
