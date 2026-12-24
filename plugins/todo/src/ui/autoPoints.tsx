import { useEffect, useState } from 'react'
import { Button, Card, Checkbox, Dialog, Input } from '@toolbox/ui'
import {
  effectiveExerciseScoring,
  effectiveFitnessGoal,
  effectiveMealReward,
  live,
  type FitnessGoalConfig,
  type MealRewardConfig,
  type PointsRules,
  type RewardRule,
} from '../model'
import { exercise, exerciseRange, inExerciseRange } from '../contracts/exerciseScoring'
import { usageTierDefaults, usageTierLabel, type UsageMetricKind } from '../contracts/phoneUsageTiers'
import { Icon } from './icons'
import { errorText, quiet } from './shared'
import type { Call } from './shared'

function parseWhole(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^-?\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) ? num : null
}

type RuleRowId =
  | 'dailyExercise'
  | 'anaerobic'
  | 'meal'
  | 'phoneUnlocks'
  | 'phoneScreen'
  | 'reflection'
  | 'dailyThought'
  | 'procrastinationStart5m'
  | 'tomorrowPlan'
  | 'activeStopScrolling'
  | 'focusReturn'

const DEFAULT_RULE_ORDER: readonly RuleRowId[] = [
  'dailyExercise',
  'anaerobic',
  'meal',
  'phoneUnlocks',
  'phoneScreen',
  'reflection',
  'dailyThought',
  'procrastinationStart5m',
  'tomorrowPlan',
  'activeStopScrolling',
  'focusReturn',
]

const ORDER_STORAGE_KEY = 'toolbox:points-rules-order:v1'

function readRuleOrder(): RuleRowId[] {
  try {
    const raw = window.localStorage.getItem(ORDER_STORAGE_KEY)
    if (!raw) return [...DEFAULT_RULE_ORDER]
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return [...DEFAULT_RULE_ORDER]
    const valid = parsed.filter((id): id is RuleRowId =>
      typeof id === 'string' && (DEFAULT_RULE_ORDER as readonly string[]).includes(id),
    )
    const missing = DEFAULT_RULE_ORDER.filter(id => !valid.includes(id))
    return [...new Set([...valid, ...missing])]
  } catch {
    return [...DEFAULT_RULE_ORDER]
  }
}

function writeRuleOrder(order: readonly RuleRowId[]) {
  try {
    window.localStorage.setItem(ORDER_STORAGE_KEY, JSON.stringify(order))
  } catch { /* ignore */ }
}

const RULE_NAMES: Record<RuleRowId, string> = {
  dailyExercise: '每日运动',
  anaerobic: '无氧运动',
  meal: '记录饮食',
  phoneUnlocks: '打开手机次数',
  phoneScreen: '手机使用时间',
  reflection: '每日反思',
  dailyThought: '今日思考推进',
  procrastinationStart5m: '启动 5 分钟',
  tomorrowPlan: '明天计划',
  activeStopScrolling: '主动结束刷屏',
  focusReturn: '分心后回到任务',
}

interface UsageTierDraft {
  key: string
  id?: string
  enabled: boolean
  threshold: string
  points: string
  iconKey: string
  maxUnlocks: number
  maxScreenMinutes: number
  origin?: RewardRule
}

let nextTierDraftSeq = 0

function makeTierDraftKey(): string {
  nextTierDraftSeq += 1
  return `usage-tier-${nextTierDraftSeq}`
}

function extractUsageTiers(rules: readonly RewardRule[], metric: UsageMetricKind): UsageTierDraft[] {
  return rules
    .filter(rule => live(rule) && rule.triggerKind === 'phone_usage' && rule.usageMetric === metric)
    .sort((a, b) => {
      const ta = metric === 'unlocks_under' ? a.maxUnlocks : a.maxScreenMinutes
      const tb = metric === 'unlocks_under' ? b.maxUnlocks : b.maxScreenMinutes
      return ta - tb || b.points - a.points || a.id.localeCompare(b.id)
    })
    .map(rule => ({
      key: rule.id,
      id: rule.id,
      enabled: rule.enabled,
      threshold: String(metric === 'unlocks_under' ? rule.maxUnlocks : rule.maxScreenMinutes),
      points: String(Math.max(1, rule.points)),
      iconKey: rule.iconKey || (metric === 'unlocks_under' ? 'phone' : 'timer'),
      maxUnlocks: rule.maxUnlocks,
      maxScreenMinutes: rule.maxScreenMinutes,
      origin: rule,
    }))
}

function defaultUsageTiers(metric: UsageMetricKind): UsageTierDraft[] {
  return usageTierDefaults[metric].tiers.map(preset => ({
    key: makeTierDraftKey(),
    enabled: true,
    threshold: String(preset.threshold),
    points: String(preset.points),
    iconKey: metric === 'unlocks_under' ? 'phone' : 'timer',
    maxUnlocks: metric === 'unlocks_under' ? preset.threshold : 25,
    maxScreenMinutes: metric === 'screen_minutes_under' ? preset.threshold : 120,
  }))
}

function tierDraftDiffers(tier: UsageTierDraft, metric: UsageMetricKind): boolean {
  if (!tier.origin) return true
  const threshold = parseWhole(tier.threshold)
  const points = parseWhole(tier.points)
  const prevThreshold = metric === 'unlocks_under' ? tier.origin.maxUnlocks : tier.origin.maxScreenMinutes
  return tier.enabled !== tier.origin.enabled || threshold !== prevThreshold || points !== tier.origin.points
}

const CAPPED_KEYS = ['procrastinationStart5m', 'tomorrowPlan', 'activeStopScrolling', 'focusReturn'] as const
type CappedKey = typeof CAPPED_KEYS[number]
type BehaviorKey = 'reflection' | 'dailyThought' | CappedKey

const quietNum = '!h-[26px] !px-1 !py-0 text-center !text-[12.5px] tabular-nums !border-transparent !bg-[var(--tb-surface-2)] hover:!border-[var(--tb-border-strong)] focus:!border-[var(--tb-warm)] focus:!bg-[var(--tb-surface-subtle)]'

export function UnifiedPointsRulesCard({
  mealReward,
  fitnessGoal,
  pointsRules,
  rules = [],
  focusUnlockGoal = false,
  entertainmentUnitMinutes = 10,
  entertainmentPricePoints = 10,
  call,
  toast,
}: {
  mealReward?: MealRewardConfig
  fitnessGoal?: FitnessGoalConfig
  pointsRules?: PointsRules
  rules?: readonly RewardRule[]
  focusUnlockGoal?: boolean
  entertainmentUnitMinutes?: number
  entertainmentPricePoints?: number
  call: Call
  toast?: (text: string) => void
}) {
  const mr = effectiveMealReward({ mealReward })
  const fg = effectiveFitnessGoal({ fitnessGoal })
  const ex = effectiveExerciseScoring(fg)

  const [open, setOpen] = useState(true)
  const [moreOpen, setMoreOpen] = useState(false)
  const [order, setOrder] = useState<RuleRowId[]>(readRuleOrder)
  const [dragId, setDragId] = useState<RuleRowId | null>(null)
  const [dropHint, setDropHint] = useState<{ id: RuleRowId; pos: 'above' | 'below' } | null>(null)

  const [exchangeUnitMinutes, setExchangeUnitMinutes] = useState(String(entertainmentUnitMinutes))
  const [exchangePricePoints, setExchangePricePoints] = useState(String(entertainmentPricePoints))

  const [dailyRateEnabled, setDailyRateEnabled] = useState(ex.dailyRateEnabled)
  const [dailyUnitMinutes, setDailyUnitMinutes] = useState(String(ex.dailyUnitMinutes))
  const [dailyUnitPoints, setDailyUnitPoints] = useState(String(ex.dailyUnitPoints))
  const [anaerobicEnabled, setAnaerobicEnabled] = useState(ex.anaerobicEnabled)
  const [anaerobicMinMinutes, setAnaerobicMinMinutes] = useState(String(ex.anaerobicMinMinutes))
  const [anaerobicPoints, setAnaerobicPoints] = useState(String(ex.anaerobicPoints))
  const [weeklyGoalMin, setWeeklyGoalMin] = useState(String(fg.weeklyAerobicMinutes))

  const [mealEnabled, setMealEnabled] = useState(mr.enabled)
  const [mealPoints, setMealPoints] = useState(String(mr.points > 0 ? mr.points : 5))

  const [unlockTiersOpen, setUnlockTiersOpen] = useState(false)
  const [screenTiersOpen, setScreenTiersOpen] = useState(false)
  const [unlockTiers, setUnlockTiers] = useState<UsageTierDraft[]>(() => extractUsageTiers(rules, 'unlocks_under'))
  const [screenTiers, setScreenTiers] = useState<UsageTierDraft[]>(() => extractUsageTiers(rules, 'screen_minutes_under'))
  const [deletedTierIds, setDeletedTierIds] = useState<string[]>([])

  const usageSignature = rules
    .filter(rule => live(rule) && rule.triggerKind === 'phone_usage' && (rule.usageMetric === 'unlocks_under' || rule.usageMetric === 'screen_minutes_under'))
    .map(rule => `${rule.id}:${rule.enabled}:${rule.usageMetric}:${rule.maxUnlocks}:${rule.maxScreenMinutes}:${rule.points}:${rule.updatedAt}`)
    .sort()
    .join('|')

  const [ruleDrafts, setRuleDrafts] = useState<Record<BehaviorKey, { enabled: boolean; points: string; dailyLimit: string }>>(() => ({
    reflection: { enabled: pointsRules?.reflection.enabled ?? true, points: String(pointsRules?.reflection.points ?? 15), dailyLimit: '' },
    dailyThought: { enabled: pointsRules?.dailyThought.enabled ?? true, points: String(pointsRules?.dailyThought.points ?? 20), dailyLimit: '' },
    procrastinationStart5m: { enabled: pointsRules?.procrastinationStart5m.enabled ?? true, points: String(pointsRules?.procrastinationStart5m.points ?? 5), dailyLimit: String(pointsRules?.procrastinationStart5m.dailyLimit ?? 3) },
    tomorrowPlan: { enabled: pointsRules?.tomorrowPlan.enabled ?? true, points: String(pointsRules?.tomorrowPlan.points ?? 3), dailyLimit: String(pointsRules?.tomorrowPlan.dailyLimit ?? 1) },
    activeStopScrolling: { enabled: pointsRules?.activeStopScrolling.enabled ?? true, points: String(pointsRules?.activeStopScrolling.points ?? 5), dailyLimit: String(pointsRules?.activeStopScrolling.dailyLimit ?? 1) },
    focusReturn: { enabled: pointsRules?.focusReturn.enabled ?? true, points: String(pointsRules?.focusReturn.points ?? 5), dailyLimit: String(pointsRules?.focusReturn.dailyLimit ?? 1) },
  }))

  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setDailyRateEnabled(ex.dailyRateEnabled)
    setDailyUnitMinutes(String(ex.dailyUnitMinutes))
    setDailyUnitPoints(String(ex.dailyUnitPoints))
    setAnaerobicEnabled(ex.anaerobicEnabled)
    setAnaerobicMinMinutes(String(ex.anaerobicMinMinutes))
    setAnaerobicPoints(String(ex.anaerobicPoints))
    setWeeklyGoalMin(String(fg.weeklyAerobicMinutes))
  }, [fg.updatedAt, fg.version, fg.weeklyAerobicMinutes, ex.dailyRateEnabled, ex.dailyUnitMinutes, ex.dailyUnitPoints, ex.anaerobicEnabled, ex.anaerobicMinMinutes, ex.anaerobicPoints])

  useEffect(() => {
    setMealEnabled(mr.enabled)
    setMealPoints(String(mr.points > 0 ? mr.points : 5))
  }, [mr.enabled, mr.points, mr.updatedAt])

  useEffect(() => {
    setExchangeUnitMinutes(String(entertainmentUnitMinutes))
    setExchangePricePoints(String(entertainmentPricePoints))
  }, [entertainmentUnitMinutes, entertainmentPricePoints])

  useEffect(() => {
    setUnlockTiers(extractUsageTiers(rules, 'unlocks_under'))
    setScreenTiers(extractUsageTiers(rules, 'screen_minutes_under'))
    setDeletedTierIds([])
  }, [usageSignature])

  useEffect(() => {
    if (!pointsRules) return
    setRuleDrafts({
      reflection: { enabled: pointsRules.reflection.enabled, points: String(pointsRules.reflection.points), dailyLimit: '' },
      dailyThought: { enabled: pointsRules.dailyThought.enabled, points: String(pointsRules.dailyThought.points), dailyLimit: '' },
      procrastinationStart5m: { enabled: pointsRules.procrastinationStart5m.enabled, points: String(pointsRules.procrastinationStart5m.points), dailyLimit: String(pointsRules.procrastinationStart5m.dailyLimit) },
      tomorrowPlan: { enabled: pointsRules.tomorrowPlan.enabled, points: String(pointsRules.tomorrowPlan.points), dailyLimit: String(pointsRules.tomorrowPlan.dailyLimit) },
      activeStopScrolling: { enabled: pointsRules.activeStopScrolling.enabled, points: String(pointsRules.activeStopScrolling.points), dailyLimit: String(pointsRules.activeStopScrolling.dailyLimit) },
      focusReturn: { enabled: pointsRules.focusReturn.enabled, points: String(pointsRules.focusReturn.points), dailyLimit: String(pointsRules.focusReturn.dailyLimit) },
    })
  }, [pointsRules])

  const mealDirty = mealEnabled !== mr.enabled || (parseWhole(mealPoints) !== mr.points)
  const exerciseDirty = dailyRateEnabled !== ex.dailyRateEnabled
    || parseWhole(dailyUnitMinutes) !== ex.dailyUnitMinutes
    || parseWhole(dailyUnitPoints) !== ex.dailyUnitPoints
    || anaerobicEnabled !== ex.anaerobicEnabled
    || parseWhole(anaerobicMinMinutes) !== ex.anaerobicMinMinutes
    || parseWhole(anaerobicPoints) !== ex.anaerobicPoints
    || parseWhole(weeklyGoalMin) !== fg.weeklyAerobicMinutes
  const behaviorKeys: BehaviorKey[] = ['reflection', 'dailyThought', 'procrastinationStart5m', 'tomorrowPlan', 'activeStopScrolling', 'focusReturn']
  const behaviorDirty = Boolean(pointsRules && behaviorKeys.some(key => {
    const d = ruleDrafts[key]
    const cur = pointsRules[key]
    const pts = parseWhole(d.points) ?? 0
    const lim = 'dailyLimit' in cur ? (parseWhole(d.dailyLimit) ?? 0) : null
    return d.enabled !== cur.enabled || pts !== cur.points || (lim !== null && 'dailyLimit' in cur && lim !== cur.dailyLimit)
  }))
  const usageDirty = deletedTierIds.length > 0
    || unlockTiers.some(t => tierDraftDiffers(t, 'unlocks_under'))
    || screenTiers.some(t => tierDraftDiffers(t, 'screen_minutes_under'))
  const exchangeDirty = parseWhole(exchangeUnitMinutes) !== entertainmentUnitMinutes
    || parseWhole(exchangePricePoints) !== entertainmentPricePoints
  const anyDirty = mealDirty || exerciseDirty || behaviorDirty || usageDirty || exchangeDirty

  const moveItem = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx || toIdx < 0 || toIdx >= order.length) return
    const next = [...order]
    const [moved] = next.splice(fromIdx, 1)
    next.splice(toIdx, 0, moved!)
    setOrder(next)
    writeRuleOrder(next)
  }

  async function saveAll() {
    if (saving) return
    setError('')
    const uMin = parseWhole(dailyUnitMinutes)
    const uPts = parseWhole(dailyUnitPoints)
    const aMin = parseWhole(anaerobicMinMinutes)
    const aPts = parseWhole(anaerobicPoints)
    const wMin = parseWhole(weeklyGoalMin)
    const mPts = parseWhole(mealPoints)

    if (exerciseDirty) {
      if (!inExerciseRange(uMin, exercise.dailyUnitMinutes)) { setError(`每日运动分钟需为 ${exerciseRange(exercise.dailyUnitMinutes)} 的整数`); return }
      if (!inExerciseRange(uPts, exercise.dailyUnitPoints)) { setError(`每日运动分值需为 ${exerciseRange(exercise.dailyUnitPoints)} 的整数`); return }
      if (!inExerciseRange(aMin, exercise.anaerobicMinMinutes)) { setError(`无氧门槛分钟需为 ${exerciseRange(exercise.anaerobicMinMinutes)} 的整数`); return }
      if (!inExerciseRange(aPts, exercise.anaerobicPoints)) { setError(`无氧分值需为 ${exerciseRange(exercise.anaerobicPoints)} 的整数`); return }
      if (wMin === null || wMin < 1 || wMin > 10080) { setError('每周运动目标需为 1–10080 的整数分钟'); return }
    }
    if (mealDirty) {
      if (mPts === null || mPts < 0 || mPts > 1000) { setError('记录饮食分值需为 0–1000 的整数'); return }
      if (mealEnabled && mPts < 1) { setError('开启记录饮食加分时分值需至少为 1'); return }
    }
    const validateTiers = (tiers: readonly UsageTierDraft[], metric: UsageMetricKind): string | null => {
      const seen = new Set<number>()
      const { maxThreshold } = usageTierDefaults[metric]
      const label = metric === 'unlocks_under' ? '打开手机次数' : '手机使用时间'
      for (const tier of tiers) {
        const th = parseWhole(tier.threshold)
        const pts = parseWhole(tier.points)
        if (th === null || th < 1 || th > maxThreshold) return `${label}阈值需为 1–${maxThreshold} 的整数`
        if (pts === null || pts < 1 || pts > 10000) return `${label}分值需为 1–10000 的整数`
        if (seen.has(th)) return `${label}的梯度阈值不能重复`
        seen.add(th)
      }
      return null
    }
    if (usageDirty) {
      const unlockErr = validateTiers(unlockTiers, 'unlocks_under')
      if (unlockErr) { setError(unlockErr); return }
      const screenErr = validateTiers(screenTiers, 'screen_minutes_under')
      if (screenErr) { setError(screenErr); return }
    }
    const eUnit = parseWhole(exchangeUnitMinutes)
    const ePrice = parseWhole(exchangePricePoints)
    if (exchangeDirty) {
      if (eUnit === null || eUnit < 1 || eUnit > 1440) { setError('娱乐兑换时长单位需为 1–1440 的整数分钟'); return }
      if (ePrice === null || ePrice < 1 || ePrice > 10000) { setError('娱乐兑换所需积分需为 1–10000 的整数'); return }
    }

    setSaving(true)
    try {
      if (exerciseDirty) {
        await call('saveFitnessGoal', {
          exerciseType: 'aerobic',
          weeklyAerobicMinutes: wMin!,
          weeklyStrengthSessions: 0,
          weeklyAerobicIdealMinutes: wMin!,
          weeklyStrengthIdealSessions: 0,
          weeklyRewardEnabled: false,
          weeklyRewardPoints: 0,
          dailyRateEnabled,
          dailyUnitMinutes: uMin!,
          dailyUnitPoints: uPts!,
          anaerobicEnabled,
          anaerobicMinMinutes: aMin!,
          anaerobicPoints: aPts!,
        }, 'inline')
      }
      if (mealDirty) {
        await call('saveMealReward', { enabled: mealEnabled, points: mPts! }, 'inline')
      }
      if (behaviorDirty && pointsRules) {
        const payload: Record<string, unknown> = {}
        for (const key of behaviorKeys) {
          const d = ruleDrafts[key]
          const pts = Math.max(0, Math.min(10000, parseWhole(d.points) ?? 0))
          payload[key] = (CAPPED_KEYS as readonly string[]).includes(key)
            ? { enabled: d.enabled, points: pts, dailyLimit: Math.max(0, Math.min(1000, parseWhole(d.dailyLimit) ?? 0)) }
            : { enabled: d.enabled, points: pts }
        }
        await call('savePointsRules', payload, 'inline')
      }
      if (usageDirty) {
        const saveTierGroup = async (tiers: readonly UsageTierDraft[], metric: UsageMetricKind) => {
          for (const tier of tiers) {
            if (!tierDraftDiffers(tier, metric)) continue
            const th = parseWhole(tier.threshold)!
            const pts = parseWhole(tier.points)!
            await call('saveRule', {
              ...(tier.id ? { id: tier.id } : {}),
              name: usageTierLabel(metric, th),
              points: pts,
              triggerKind: 'phone_usage',
              enabled: tier.enabled,
              dailyLimit: null,
              iconKey: tier.iconKey,
              usageMetric: metric,
              maxUnlocks: metric === 'unlocks_under' ? th : tier.maxUnlocks,
              maxScreenMinutes: metric === 'screen_minutes_under' ? th : tier.maxScreenMinutes,
              tierGroup: true,
            }, 'inline')
          }
        }
        await saveTierGroup(unlockTiers, 'unlocks_under')
        await saveTierGroup(screenTiers, 'screen_minutes_under')
        for (const id of deletedTierIds) {
          await call('deleteRule', { id }, 'inline')
        }
      }
      if (exchangeDirty) {
        await call('focusRound', {
          action: 'guard',
          entertainmentUnitMinutes: eUnit!,
          entertainmentPricePoints: ePrice!,
        }, 'inline')
      }
      toast?.('积分规则已保存')
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  const unlocksEnabled = unlockTiers.some(t => t.enabled)
  const screenEnabled = screenTiers.some(t => t.enabled)

  const enabledCount =
    (dailyRateEnabled ? 1 : 0) +
    (anaerobicEnabled ? 1 : 0) +
    (mealEnabled ? 1 : 0) +
    (unlocksEnabled ? 1 : 0) +
    (screenEnabled ? 1 : 0) +
    behaviorKeys.filter(k => ruleDrafts[k].enabled).length

  const isEnabled = (id: RuleRowId) => {
    if (id === 'dailyExercise') return dailyRateEnabled
    if (id === 'anaerobic') return anaerobicEnabled
    if (id === 'meal') return mealEnabled
    if (id === 'phoneUnlocks') return unlocksEnabled
    if (id === 'phoneScreen') return screenEnabled
    return ruleDrafts[id].enabled
  }

  const setRowEnabled = (id: RuleRowId, checked: boolean) => {
    setError('')
    if (id === 'dailyExercise') setDailyRateEnabled(checked)
    else if (id === 'anaerobic') setAnaerobicEnabled(checked)
    else if (id === 'meal') setMealEnabled(checked)
    else if (id === 'phoneUnlocks') {
      setUnlockTiers(prev => {
        const base = prev.length ? prev : (checked ? defaultUsageTiers('unlocks_under') : prev)
        return base.map(t => ({ ...t, enabled: checked }))
      })
    } else if (id === 'phoneScreen') {
      setScreenTiers(prev => {
        const base = prev.length ? prev : (checked ? defaultUsageTiers('screen_minutes_under') : prev)
        return base.map(t => ({ ...t, enabled: checked }))
      })
    } else setRuleDrafts(prev => ({ ...prev, [id]: { ...prev[id], enabled: checked } }))
  }

  const updateTierField = (
    metric: UsageMetricKind,
    key: string,
    patch: Partial<Pick<UsageTierDraft, 'enabled' | 'threshold' | 'points'>>,
  ) => {
    setError('')
    const setter = metric === 'unlocks_under' ? setUnlockTiers : setScreenTiers
    setter(prev => prev.map(t => t.key === key ? { ...t, ...patch } : t))
  }

  const addTier = (metric: UsageMetricKind) => {
    setError('')
    const setter = metric === 'unlocks_under' ? setUnlockTiers : setScreenTiers
    setter(prev => {
      const last = prev[prev.length - 1]
      const { step, maxThreshold, tiers } = usageTierDefaults[metric]
      const first = tiers[0]!
      const nextTh = last ? Math.min(maxThreshold, (parseWhole(last.threshold) ?? first.threshold) + step) : first.threshold
      const nextPts = last ? Math.max(5, (parseWhole(last.points) ?? 20) - 10) : first.points
      return [
        ...prev,
        {
          key: makeTierDraftKey(),
          enabled: true,
          threshold: String(nextTh),
          points: String(nextPts),
          iconKey: metric === 'unlocks_under' ? 'phone' : 'timer',
          maxUnlocks: metric === 'unlocks_under' ? nextTh : 25,
          maxScreenMinutes: metric === 'screen_minutes_under' ? nextTh : 120,
        },
      ]
    })
  }

  const removeTier = (metric: UsageMetricKind, tier: UsageTierDraft) => {
    setError('')
    const setter = metric === 'unlocks_under' ? setUnlockTiers : setScreenTiers
    setter(prev => prev.filter(t => t.key !== tier.key))
    if (tier.id) {
      setDeletedTierIds(prev => prev.includes(tier.id!) ? prev : [...prev, tier.id!])
    }
  }

  return (
    <Card className="min-w-0 !p-4" data-points-rules data-auto-points-card>
      <div className="flex min-w-0 items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => setOpen(v => !v)}
          className="flex cursor-pointer items-center gap-2 border-0 bg-transparent p-0 text-left font-[inherit]"
        >
          <h2 className="m-0 font-[family-name:var(--tb-display)] text-[14px] font-semibold text-[var(--tb-text)]">自动与行为积分</h2>
          <span className="rounded-full bg-[var(--tb-surface-2)] px-2 py-[1px] text-[11px] font-medium tabular-nums text-[var(--tb-muted)]">
            {enabledCount}/{order.length}
          </span>
        </button>
        {anyDirty && (
          <Button
            tone="primary"
            data-points-rules-save
            disabled={saving}
            className="!min-h-7 !px-3 !text-[12px]"
            onClick={() => void saveAll()}
          >
            保存
          </Button>
        )}
      </div>

      {open && (
        <>
          <div className="mt-2.5 divide-y divide-[var(--tb-border-subtle)] border-0 border-t border-solid border-[var(--tb-border-subtle)]">
            {order.map((id, idx) => {
              const checked = isEnabled(id)
              const dropPos = dropHint?.id === id ? dropHint.pos : null
              return (
                <div
                  key={id}
                  draggable
                  data-point-rule-row={id}
                  onDragStart={e => {
                    if ((e.target as HTMLElement)?.tagName === 'INPUT') { e.preventDefault(); return }
                    setDragId(id)
                    e.dataTransfer.effectAllowed = 'move'
                  }}
                  onDragEnd={() => { setDragId(null); setDropHint(null) }}
                  onDragOver={e => {
                    e.preventDefault()
                    if (!dragId || dragId === id) return
                    const rect = e.currentTarget.getBoundingClientRect()
                    setDropHint({ id, pos: e.clientY < rect.top + rect.height / 2 ? 'above' : 'below' })
                  }}
                  onDragLeave={() => { if (dropHint?.id === id) setDropHint(null) }}
                  onDrop={e => {
                    e.preventDefault()
                    if (!dragId || dragId === id) return
                    const fromIdx = order.indexOf(dragId)
                    let toIdx = order.indexOf(id)
                    if (dropHint?.pos === 'below') toIdx += 1
                    if (fromIdx < toIdx) toIdx -= 1
                    moveItem(fromIdx, toIdx)
                    setDragId(null)
                    setDropHint(null)
                  }}
                  className={
                    'group/pr relative flex min-h-[40px] min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 rounded-[7px] px-1 py-1.5 transition-[background-color,opacity] duration-100 hover:bg-[var(--tb-row-hover)] ' +
                    (dragId === id ? 'opacity-35 ' : '') +
                    (dropPos === 'above' ? 'before:absolute before:inset-x-1 before:top-0 before:h-[2px] before:rounded before:bg-[var(--tb-warm)] ' : '') +
                    (dropPos === 'below' ? 'after:absolute after:inset-x-1 after:bottom-0 after:h-[2px] after:rounded after:bg-[var(--tb-warm)] ' : '')
                  }
                >
                  <div className="flex min-w-0 flex-1 items-center gap-2">
                    <span
                      aria-hidden="true"
                      className="grid w-4 shrink-0 cursor-grab place-items-center text-[var(--tb-subtle)] opacity-40 transition-opacity group-hover/pr:opacity-100 active:cursor-grabbing"
                    >
                      <Icon name="grip" className="size-3.5" />
                    </span>
                    <Checkbox
                      data-meal-reward-toggle={id === 'meal' ? true : undefined}
                      checked={checked}
                      disabled={saving}
                      onChange={e => setRowEnabled(id, e.currentTarget.checked)}
                    >
                      <span className={checked ? 'text-[13.5px] font-medium text-[var(--tb-text)]' : 'text-[13.5px] text-[var(--tb-subtle)]'}>
                        {RULE_NAMES[id]}
                      </span>
                    </Checkbox>
                  </div>

                  <div className="flex shrink-0 items-center gap-2.5 text-[12.5px] tabular-nums">
                    {id === 'dailyExercise' && (
                      <>
                        <label className="inline-flex items-center gap-1 text-[var(--tb-muted)]">
                          <span>每</span>
                          <Input
                            data-exercise-unit-minutes
                            aria-label="每日运动单位分钟"
                            type="number"
                            min={exercise.dailyUnitMinutes.min}
                            max={exercise.dailyUnitMinutes.max}
                            value={dailyUnitMinutes}
                            disabled={saving || !checked}
                            onChange={e => { setDailyUnitMinutes(e.currentTarget.value); setError('') }}
                            onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                            className={quietNum + ' !w-[44px]'}
                          />
                          <span className="text-[12px]">分钟</span>
                        </label>
                        <label className="inline-flex items-center gap-1 font-semibold text-[var(--tb-gold)]">
                          <span>+</span>
                          <Input
                            data-exercise-unit-points
                            aria-label="每日运动单位分值"
                            type="number"
                            min={exercise.dailyUnitPoints.min}
                            max={exercise.dailyUnitPoints.max}
                            value={dailyUnitPoints}
                            disabled={saving || !checked}
                            onChange={e => { setDailyUnitPoints(e.currentTarget.value); setError('') }}
                            onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                            className={quietNum + ' !w-[44px] !font-semibold !text-[var(--tb-gold)]'}
                          />
                          <span className="text-[12px] font-medium opacity-85">分</span>
                        </label>
                      </>
                    )}

                    {id === 'anaerobic' && (
                      <>
                        <label className="inline-flex items-center gap-1 text-[var(--tb-muted)]">
                          <span>满</span>
                          <Input
                            data-anaerobic-min-minutes
                            aria-label="无氧运动门槛分钟"
                            type="number"
                            min={exercise.anaerobicMinMinutes.min}
                            max={exercise.anaerobicMinMinutes.max}
                            value={anaerobicMinMinutes}
                            disabled={saving || !checked}
                            onChange={e => { setAnaerobicMinMinutes(e.currentTarget.value); setError('') }}
                            onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                            className={quietNum + ' !w-[44px]'}
                          />
                          <span className="text-[12px]">分钟</span>
                        </label>
                        <label className="inline-flex items-center gap-1 font-semibold text-[var(--tb-gold)]">
                          <span>+</span>
                          <Input
                            data-anaerobic-points
                            aria-label="无氧运动分值"
                            type="number"
                            min={exercise.anaerobicPoints.min}
                            max={exercise.anaerobicPoints.max}
                            value={anaerobicPoints}
                            disabled={saving || !checked}
                            onChange={e => { setAnaerobicPoints(e.currentTarget.value); setError('') }}
                            onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                            className={quietNum + ' !w-[44px] !font-semibold !text-[var(--tb-gold)]'}
                          />
                          <span className="text-[12px] font-medium opacity-85">分</span>
                        </label>
                      </>
                    )}

                    {id === 'meal' && (
                      <label className="inline-flex items-center gap-1 font-semibold text-[var(--tb-gold)]">
                        <span>+</span>
                        <Input
                          data-meal-reward-points
                          aria-label="记录饮食每次加分"
                          type="number"
                          min={checked ? 1 : 0}
                          max={1000}
                          value={mealPoints}
                          disabled={saving || !checked}
                          onChange={e => { setMealPoints(e.currentTarget.value); setError('') }}
                          onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                          className={quietNum + ' !w-[44px] !font-semibold !text-[var(--tb-gold)]'}
                        />
                        <span className="text-[12px] font-medium opacity-85">分</span>
                      </label>
                    )}

                    {(id === 'phoneUnlocks' || id === 'phoneScreen') && (() => {
                      const metric: UsageMetricKind = id === 'phoneUnlocks' ? 'unlocks_under' : 'screen_minutes_under'
                      const tiers = metric === 'unlocks_under' ? unlockTiers : screenTiers
                      const expanded = metric === 'unlocks_under' ? unlockTiersOpen : screenTiersOpen
                      const toggleOpen = () => metric === 'unlocks_under' ? setUnlockTiersOpen(v => !v) : setScreenTiersOpen(v => !v)
                      const unit = metric === 'unlocks_under' ? '次' : '分钟'
                      const maxVal = usageTierDefaults[metric].maxThreshold
                      const primary = tiers[0]
                      return (
                        <>
                          {primary && (
                            <>
                              <label className="inline-flex items-center gap-1 text-[var(--tb-muted)]">
                                <span>≤</span>
                                <Input
                                  data-usage-primary-threshold={metric}
                                  aria-label={RULE_NAMES[id] + '主档阈值'}
                                  type="number"
                                  min={1}
                                  max={maxVal}
                                  value={primary.threshold}
                                  disabled={saving || !primary.enabled}
                                  onChange={e => updateTierField(metric, primary.key, { threshold: e.currentTarget.value })}
                                  onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                                  className={quietNum + ' !w-[48px]'}
                                />
                                <span className="text-[12px]">{unit}</span>
                              </label>
                              <label className="inline-flex items-center gap-1 font-semibold text-[var(--tb-gold)]">
                                <span>+</span>
                                <Input
                                  data-usage-primary-points={metric}
                                  aria-label={RULE_NAMES[id] + '主档分值'}
                                  type="number"
                                  min={1}
                                  max={10000}
                                  value={primary.points}
                                  disabled={saving || !primary.enabled}
                                  onChange={e => updateTierField(metric, primary.key, { points: e.currentTarget.value })}
                                  onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                                  className={quietNum + ' !w-[44px] !font-semibold !text-[var(--tb-gold)]'}
                                />
                                <span className="text-[12px] font-medium opacity-85">分</span>
                              </label>
                            </>
                          )}
                          <button
                            type="button"
                            data-usage-tiers-toggle={metric}
                            onClick={toggleOpen}
                            className="inline-flex cursor-pointer items-center gap-0.5 rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-2)] px-1.5 py-0.5 font-[inherit] text-[11px] text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]"
                          >
                            <span>{expanded ? '▾ 收起' : `▸ ${tiers.length} 档`}</span>
                          </button>
                        </>
                      )
                    })()}

                    {id !== 'dailyExercise' && id !== 'anaerobic' && id !== 'meal' && id !== 'phoneUnlocks' && id !== 'phoneScreen' && (
                      <label className="inline-flex items-center gap-1 font-semibold text-[var(--tb-gold)]">
                        <span>+</span>
                        <Input
                          aria-label={RULE_NAMES[id] + '分值'}
                          type="number"
                          min={0}
                          max={10000}
                          value={ruleDrafts[id].points}
                          disabled={saving || !checked}
                          onChange={e => {
                            const val = e.currentTarget.value
                            setRuleDrafts(prev => ({ ...prev, [id]: { ...prev[id], points: val } }))
                            setError('')
                          }}
                          onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                          className={quietNum + ' !w-[44px] !font-semibold !text-[var(--tb-gold)]'}
                        />
                        <span className="text-[12px] font-medium opacity-85">分</span>
                      </label>
                    )}

                    <div className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover/pr:opacity-100">
                      <button
                        type="button"
                        aria-label={`上移 ${RULE_NAMES[id]}`}
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, idx - 1)}
                        className="grid size-5 cursor-pointer place-items-center rounded border-0 bg-transparent p-0 text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-25"
                      >↑</button>
                      <button
                        type="button"
                        aria-label={`下移 ${RULE_NAMES[id]}`}
                        disabled={idx === order.length - 1}
                        onClick={() => moveItem(idx, idx + 1)}
                        className="grid size-5 cursor-pointer place-items-center rounded border-0 bg-transparent p-0 text-[11px] text-[var(--tb-subtle)] hover:bg-[var(--tb-surface-2)] hover:text-[var(--tb-text)] disabled:cursor-default disabled:opacity-25"
                      >↓</button>
                    </div>
                  </div>

                  {((id === 'phoneUnlocks' && unlockTiersOpen) || (id === 'phoneScreen' && screenTiersOpen)) && (() => {
                    const metric: UsageMetricKind = id === 'phoneUnlocks' ? 'unlocks_under' : 'screen_minutes_under'
                    const tiers = metric === 'unlocks_under' ? unlockTiers : screenTiers
                    const unit = metric === 'unlocks_under' ? '次' : '分钟'
                    const maxVal = usageTierDefaults[metric].maxThreshold
                    return (
                      <div
                        data-usage-tiers-panel={metric}
                        className="mt-1.5 basis-full rounded-[9px] border border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)] px-3 py-2 text-[12px]"
                      >
                        <div className="grid gap-1.5">
                          {tiers.length === 0 && (
                            <p className="m-0 text-[11.5px] text-[var(--tb-subtle)]">暂无梯度，点击下方按钮添加。</p>
                          )}
                          {tiers.map((tier, tierIdx) => (
                            <div key={tier.key} className="flex flex-wrap items-center justify-between gap-2">
                              <Checkbox
                                checked={tier.enabled}
                                disabled={saving}
                                onChange={e => updateTierField(metric, tier.key, { enabled: e.currentTarget.checked })}
                              >
                                <span className="text-[12px] text-[var(--tb-muted)]">梯度 {tierIdx + 1}</span>
                              </Checkbox>
                              <div className="flex items-center gap-2 tabular-nums">
                                <label className="inline-flex items-center gap-1 text-[var(--tb-muted)]">
                                  <span>≤</span>
                                  <Input
                                    type="number"
                                    min={1}
                                    max={maxVal}
                                    aria-label={`${RULE_NAMES[id]}梯度 ${tierIdx + 1} 阈值`}
                                    value={tier.threshold}
                                    disabled={saving}
                                    onChange={e => updateTierField(metric, tier.key, { threshold: e.currentTarget.value })}
                                    className={quietNum + ' !w-[48px]'}
                                  />
                                  <span>{unit}</span>
                                </label>
                                <label className="inline-flex items-center gap-1 font-semibold text-[var(--tb-gold)]">
                                  <span>+</span>
                                  <Input
                                    type="number"
                                    min={1}
                                    max={10000}
                                    aria-label={`${RULE_NAMES[id]}梯度 ${tierIdx + 1} 分值`}
                                    value={tier.points}
                                    disabled={saving}
                                    onChange={e => updateTierField(metric, tier.key, { points: e.currentTarget.value })}
                                    className={quietNum + ' !w-[44px] !font-semibold !text-[var(--tb-gold)]'}
                                  />
                                  <span>分</span>
                                </label>
                                <button
                                  type="button"
                                  disabled={saving}
                                  onClick={() => removeTier(metric, tier)}
                                  className="cursor-pointer rounded border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11.5px] text-[var(--tb-subtle)] hover:text-[var(--tb-danger)]"
                                >
                                  删除
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-1.5">
                          <span className="text-[11px] text-[var(--tb-subtle)]">
                            次日由手机端自动结算，仅取满足条件的最高一档
                            {metric === 'unlocks_under' && focusUnlockGoal ? '（已设专注解锁目标时，默认解锁档位由专注目标奖代替）' : ''}
                          </span>
                          <Button
                            tone="quiet"
                            data-usage-tier-add={metric}
                            disabled={saving}
                            className="!min-h-6 !px-2 !text-[11.5px]"
                            onClick={() => addTier(metric)}
                          >
                            + 添加梯度
                          </Button>
                        </div>
                      </div>
                    )
                  })()}
                </div>
              )
            })}
          </div>

          <div className="mt-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-[9px] bg-[var(--tb-surface-subtle)] px-3 py-2 text-[12.5px] tabular-nums">
              <div className="flex min-w-0 flex-col gap-0.5">
                <span className="font-medium text-[var(--tb-text)]">娱乐时间兑换价格</span>
                <span className="text-[11px] text-[var(--tb-subtle)]">最低兑换 10 分钟，兑换时长永久有效</span>
              </div>
              <div className="flex shrink-0 items-center gap-1.5 text-[var(--tb-muted)]">
                <Input
                  data-exchange-unit-minutes
                  aria-label="娱乐时间兑换单位分钟"
                  type="number"
                  min={1}
                  max={1440}
                  value={exchangeUnitMinutes}
                  disabled={saving}
                  onChange={e => { setExchangeUnitMinutes(e.currentTarget.value); setError('') }}
                  onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                  className={quietNum + ' !w-[48px]'}
                />
                <span>分钟 =</span>
                <Input
                  data-exchange-price-points
                  aria-label="娱乐时间兑换所需积分"
                  type="number"
                  min={1}
                  max={10000}
                  value={exchangePricePoints}
                  disabled={saving}
                  onChange={e => { setExchangePricePoints(e.currentTarget.value); setError('') }}
                  onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                  className={quietNum + ' !w-[48px] !font-semibold !text-[var(--tb-gold)]'}
                />
                <span className="font-medium text-[var(--tb-gold)]">分</span>
              </div>
            </div>
          </div>

          <div className="mt-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2">
            <button
              type="button"
              data-points-more-toggle
              onClick={() => setMoreOpen(v => !v)}
              className="inline-flex cursor-pointer items-center gap-1 border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[12px] text-[var(--tb-subtle)] hover:text-[var(--tb-muted)]"
            >
              <span>{moreOpen ? '▾' : '▸'}</span>
              <span>更多条件</span>
            </button>
            {moreOpen && (
              <div className="mt-2 grid gap-2 rounded-[10px] border border-solid border-[var(--tb-border-subtle)] bg-[var(--tb-surface-subtle)] px-3 py-2.5 text-[12.5px] tabular-nums text-[var(--tb-muted)]">
                <div className="flex items-center justify-between gap-2">
                  <span>每周运动目标</span>
                  <label className="inline-flex items-center gap-1">
                    <Input
                      data-fitness-total-target
                      aria-label="每周运动总目标分钟"
                      type="number"
                      min={1}
                      max={10080}
                      value={weeklyGoalMin}
                      disabled={saving}
                      onChange={e => { setWeeklyGoalMin(e.currentTarget.value); setError('') }}
                      onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                      className={quietNum + ' !w-[56px]'}
                    />
                    <span className="text-[12px]">分钟</span>
                  </label>
                </div>
                {CAPPED_KEYS.map(key => (
                  <div key={key} className="flex items-center justify-between gap-2">
                    <span>{RULE_NAMES[key]} · 每日次数</span>
                    <label className="inline-flex items-center gap-1">
                      <Input
                        aria-label={RULE_NAMES[key] + '每日次数'}
                        type="number"
                        min={0}
                        max={1000}
                        value={ruleDrafts[key].dailyLimit}
                        disabled={saving}
                        onChange={e => {
                          const val = e.currentTarget.value
                          setRuleDrafts(prev => ({ ...prev, [key]: { ...prev[key], dailyLimit: val } }))
                          setError('')
                        }}
                        onKeyDown={e => { if (e.key === 'Enter' && anyDirty) void saveAll() }}
                        className={quietNum + ' !w-[44px]'}
                      />
                      <span className="text-[12px]">次</span>
                    </label>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && <p role="alert" data-meal-reward-error className="m-0 mt-2 text-[12px] text-[var(--tb-danger)]">{error}</p>}
        </>
      )}
    </Card>
  )
}

export function MealRewardDialog({
  mealReward,
  call,
  toast,
  close,
}: {
  mealReward?: MealRewardConfig
  call: Call
  toast?: (text: string) => void
  close: () => void
}) {
  const current = effectiveMealReward({ mealReward })
  const [enabled, setEnabled] = useState(current.enabled)
  const [pointsText, setPointsText] = useState(String(current.points > 0 ? current.points : 5))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (saving) return
    const pts = parseWhole(pointsText)
    if (pts === null || pts < 0 || pts > 1000) { setError('每次加分需为 0–1000 的整数'); return }
    if (enabled && pts < 1) { setError('开启时分值需至少为 1'); return }
    setSaving(true)
    setError('')
    try {
      await call('saveMealReward', { enabled, points: pts }, 'inline')
      toast?.(enabled ? `饮食自动加分已设为 +${pts} 分/餐` : '已关闭饮食自动加分')
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open size="sm" title="记录饮食自动加分" leading={<Icon name="meals" className="size-4 text-[var(--tb-warm)]" />} onClose={close}>
      <form noValidate data-meal-reward-form className="grid gap-3" onSubmit={e => { e.preventDefault(); void save() }}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <Checkbox checked={enabled} disabled={saving} onChange={e => setEnabled(e.currentTarget.checked)}>记录饮食</Checkbox>
          <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
            <span>+</span>
            <Input type="number" min={enabled ? 1 : 0} max={1000} value={pointsText} disabled={saving}
              className="!w-[64px] !py-1 text-center tabular-nums" onChange={e => { setPointsText(e.currentTarget.value); setError('') }} />
            <span>分</span>
          </label>
        </div>
        {error && <p role="alert" className="m-0 text-[12px] text-[var(--tb-danger)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button tone="quiet" disabled={saving} onClick={close}>取消</Button>
          <Button type="submit" tone="primary" disabled={saving}>保存</Button>
        </div>
      </form>
    </Dialog>
  )
}

export function FitnessGoalDialog({
  fitnessGoal,
  call,
  toast,
  close,
}: {
  fitnessGoal?: FitnessGoalConfig
  settledWeeks?: readonly string[]
  call: Call
  toast?: (text: string) => void
  close: () => void
}) {
  const current = effectiveFitnessGoal({ fitnessGoal })
  const [minutesText, setMinutesText] = useState(String(current.weeklyAerobicMinutes))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  async function save() {
    if (saving) return
    const totalMinutes = parseWhole(minutesText)
    if (totalMinutes === null || totalMinutes < 1 || totalMinutes > 10080) {
      setError('每周运动总目标需为 1–10080 的整数分钟')
      return
    }
    setSaving(true)
    setError('')
    try {
      await call('saveFitnessGoal', {
        exerciseType: 'aerobic',
        weeklyAerobicMinutes: totalMinutes,
        weeklyStrengthSessions: 0,
        weeklyAerobicIdealMinutes: totalMinutes,
        weeklyStrengthIdealSessions: 0,
        weeklyRewardEnabled: false,
        weeklyRewardPoints: 0,
      }, 'inline')
      toast?.('运动目标已保存')
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog open size="sm" title="每周运动目标" leading={<Icon name="pulse" className="size-4 text-[var(--tb-warm)]" />} onClose={close}>
      <form noValidate data-fitness-goal-form className="grid gap-3" onSubmit={e => { e.preventDefault(); void save() }}>
        <label className="flex items-center gap-2 text-[13px] text-[var(--tb-muted)]">
          <span>每周运动目标</span>
          <Input type="number" min={1} max={10080} value={minutesText} disabled={saving}
            className="!w-[78px] !py-1 text-center tabular-nums" onChange={e => { setMinutesText(e.currentTarget.value); setError('') }} />
          <span>分钟</span>
        </label>
        {error && <p role="alert" className="m-0 text-[12px] text-[var(--tb-danger)]">{error}</p>}
        <div className="flex justify-end gap-2">
          <Button tone="quiet" disabled={saving} onClick={close}>取消</Button>
          <Button type="submit" tone="primary" disabled={saving}>保存</Button>
        </div>
      </form>
    </Dialog>
  )
}

export function MealRewardButton({
  mealReward,
  call,
  toast,
}: {
  mealReward?: MealRewardConfig
  call: Call
  toast?: (text: string) => void
}) {
  const [open, setOpen] = useState(false)
  const mr = effectiveMealReward({ mealReward })
  return (
    <>
      <Button
        tone={mr.enabled ? 'neutral' : 'quiet'}
        data-meal-reward-trigger
        className={quiet + ' tabular-nums ' + (mr.enabled ? '!border-[var(--tb-success-border)] !bg-[var(--tb-success-surface)] !text-[var(--tb-success)]' : '')}
        onClick={() => setOpen(true)}
      >
        <Icon name="spark" className="size-3.5" />
        {mr.enabled ? `自动 +${mr.points}` : '自动加分'}
      </Button>
      {open && <MealRewardDialog mealReward={mealReward} call={call} toast={toast} close={() => setOpen(false)} />}
    </>
  )
}
