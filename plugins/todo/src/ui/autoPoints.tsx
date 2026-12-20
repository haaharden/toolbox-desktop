import { useEffect, useState } from 'react'
import { Button, Card, Checkbox, Dialog, Input, SegmentTrack } from '@toolbox/ui'
import { effectiveFitnessGoal, effectiveMealReward, type ExerciseType, type FitnessGoalConfig, type MealRewardConfig } from '../model'
import { Icon } from './icons'
import { errorText, muted, quiet, Section } from './shared'
import type { Call } from './shared'

const EXERCISE_TYPE_OPTIONS: readonly { value: ExerciseType; label: string }[] = [
  { value: 'both', label: '有氧 + 力量' },
  { value: 'aerobic', label: '仅有氧' },
  { value: 'strength', label: '仅力量' },
]

function parseWhole(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^-?\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) ? num : null
}

function MealRewardForm({
  current,
  call,
  toast,
  onDone,
  compact = false,
}: {
  current: MealRewardConfig
  call: Call
  toast?: (text: string) => void
  onDone?: () => void
  compact?: boolean
}) {
  const [enabled, setEnabled] = useState(current.enabled)
  const [pointsText, setPointsText] = useState(String(current.points > 0 ? current.points : 5))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setEnabled(current.enabled)
    setPointsText(String(current.points > 0 ? current.points : 5))
  }, [current.enabled, current.points, current.updatedAt])

  const parsed = parseWhole(pointsText)
  const dirty = enabled !== current.enabled || (parsed !== null && parsed !== current.points) || (parsed === null && pointsText.trim() !== String(current.points))

  async function save(nextEnabled = enabled, rawText = pointsText) {
    if (saving) return
    const pts = parseWhole(rawText)
    if (pts === null || pts < 0 || pts > 1000) {
      setError('每次加分需为 0–1000 的整数')
      return
    }
    if (nextEnabled && pts < 1) {
      setError('开启时分值需至少为 1')
      return
    }
    setSaving(true)
    setError('')
    try {
      await call('saveMealReward', { enabled: nextEnabled, points: pts }, 'inline')
      toast?.(nextEnabled ? `饮食自动加分已设为 +${pts} 分/餐` : '已关闭饮食自动加分')
      onDone?.()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      noValidate
      data-meal-reward-form
      className={'grid min-w-0 gap-2.5 ' + (compact ? '' : 'rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5')}
      onSubmit={e => { e.preventDefault(); void save() }}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <Checkbox
            data-meal-reward-toggle
            checked={enabled}
            disabled={saving}
            onChange={e => {
              const next = e.currentTarget.checked
              setEnabled(next)
              setError('')
              if (!compact) {
                const pts = parseWhole(pointsText)
                if (pts !== null && pts >= (next ? 1 : 0) && pts <= 1000) {
                  void save(next, pointsText)
                }
              }
            }}
          >
            记录饮食自动加分
          </Checkbox>
          <span
            data-meal-reward-badge={current.enabled ? 'on' : 'off'}
            className={'rounded-full px-2 py-[2px] text-[11px] font-semibold tabular-nums ' +
              (current.enabled
                ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                : 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]')}
          >
            {current.enabled ? `+${current.points} 分/餐` : '已关闭'}
          </span>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
            <span>每餐</span>
            <Input
              data-meal-reward-points
              aria-label="记录饮食每次加分"
              type="number"
              min={enabled ? 1 : 0}
              max={1000}
              step={1}
              value={pointsText}
              disabled={saving}
              className="!w-[76px] !py-1 text-center !text-[13px] tabular-nums"
              onChange={e => { setPointsText(e.currentTarget.value); setError('') }}
            />
            <span>分</span>
          </label>
          <Button
            type="submit"
            tone={dirty || compact ? 'primary' : 'neutral'}
            data-meal-reward-save
            disabled={saving || (!compact && !dirty)}
            className="!min-h-7 !px-3 !text-[12px]"
          >
            保存
          </Button>
        </div>
      </div>

      <p className={muted + ' !text-[11.5px] !leading-snug'}>
        按餐次 ID 去重，补照/编辑/同步不重复计分；删除或撤销后扣回。
      </p>
      {error && <p role="alert" data-meal-reward-error className="m-0 text-[12px] text-[var(--tb-danger)]">{error}</p>}
    </form>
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
  return (
    <Dialog
      open
      size="sm"
      title="记录饮食自动加分"
      leading={<Icon name="meals" className="size-4 text-[var(--tb-warm)]" />}
      onClose={close}
    >
      <MealRewardForm current={current} call={call} toast={toast} onDone={close} compact />
    </Dialog>
  )
}

function FitnessGoalForm({
  current,
  settledCount,
  call,
  toast,
  onDone,
  compact = false,
}: {
  current: FitnessGoalConfig
  settledCount: number
  call: Call
  toast?: (text: string) => void
  onDone?: () => void
  compact?: boolean
}) {
  const [exerciseType, setExerciseType] = useState<ExerciseType>(current.exerciseType)
  const [aerobicText, setAerobicText] = useState(String(current.weeklyAerobicMinutes))
  const [strengthText, setStrengthText] = useState(String(current.weeklyStrengthSessions))
  const [rewardEnabled, setRewardEnabled] = useState(current.weeklyRewardEnabled)
  const [rewardPointsText, setRewardPointsText] = useState(String(current.weeklyRewardPoints > 0 ? current.weeklyRewardPoints : 30))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setExerciseType(current.exerciseType)
    setAerobicText(String(current.weeklyAerobicMinutes))
    setStrengthText(String(current.weeklyStrengthSessions))
    setRewardEnabled(current.weeklyRewardEnabled)
    setRewardPointsText(String(current.weeklyRewardPoints > 0 ? current.weeklyRewardPoints : 30))
  }, [current.updatedAt, current.version])

  const needAerobic = exerciseType === 'aerobic' || exerciseType === 'both'
  const needStrength = exerciseType === 'strength' || exerciseType === 'both'

  async function save() {
    if (saving) return
    const aerobic = needAerobic ? parseWhole(aerobicText) : (parseWhole(aerobicText) ?? current.weeklyAerobicMinutes)
    const strength = needStrength ? parseWhole(strengthText) : (parseWhole(strengthText) ?? current.weeklyStrengthSessions)
    const rewardPts = parseWhole(rewardPointsText)
    if (needAerobic && (aerobic === null || aerobic < 1 || aerobic > 10080)) {
      setError('每周有氧目标需为 1–10080 的整数分钟')
      return
    }
    if (needStrength && (strength === null || strength < 1 || strength > 7)) {
      setError('每周力量目标需为 1–7 的整数次')
      return
    }
    if (rewardPts === null || rewardPts < 0 || rewardPts > 10000) {
      setError('每周奖励分值需为 0–10000 的整数')
      return
    }
    if (rewardEnabled && rewardPts < 1) {
      setError('开启每周奖励时分值需至少为 1')
      return
    }
    setSaving(true)
    setError('')
    try {
      const nextAerobic = Math.max(0, Math.min(10080, aerobic ?? current.weeklyAerobicMinutes))
      const nextStrength = Math.max(0, Math.min(7, strength ?? current.weeklyStrengthSessions))
      await call('saveFitnessGoal', {
        exerciseType,
        weeklyAerobicMinutes: nextAerobic,
        weeklyStrengthSessions: nextStrength,
        weeklyAerobicIdealMinutes: Math.max(nextAerobic, Math.min(10080, current.weeklyAerobicIdealMinutes)),
        weeklyStrengthIdealSessions: Math.max(nextStrength, Math.min(7, current.weeklyStrengthIdealSessions)),
        weeklyRewardEnabled: rewardEnabled,
        weeklyRewardPoints: rewardPts,
      }, 'inline')
      toast?.('运动目标已保存')
      onDone?.()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <form
      noValidate
      data-fitness-goal-form
      className={'grid min-w-0 gap-3 ' + (compact ? '' : 'rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5')}
      onSubmit={e => { e.preventDefault(); void save() }}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <span className="text-[13px] font-semibold text-[var(--tb-text)]">运动目标类型</span>
        <SegmentTrack value={exerciseType} role="group" aria-label="运动目标类型" className="inline-flex gap-0.5 rounded-[8px] bg-[var(--tb-segment-track)] p-[2px]">
          {EXERCISE_TYPE_OPTIONS.map(opt => {
            const active = exerciseType === opt.value
            return (
              <button
                key={opt.value}
                type="button"
                data-fitness-type={opt.value}
                aria-pressed={active}
                disabled={saving}
                onClick={() => { setExerciseType(opt.value); setError('') }}
                className={'cursor-pointer rounded-[6px] border-0 px-2.5 py-1 font-[inherit] text-[12px] transition-[background-color,color,box-shadow] ' +
                  (active
                    ? 'bg-[var(--tb-segment-active)] font-semibold text-[var(--tb-text)] shadow-[var(--tb-segment-shadow)]'
                    : 'bg-transparent text-[var(--tb-muted)] hover:text-[var(--tb-text)]')}
              >
                {opt.label}
              </button>
            )
          })}
        </SegmentTrack>
      </div>

      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        {needAerobic && (
          <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
            <span>每周有氧</span>
            <Input
              data-fitness-aerobic-target
              aria-label="每周有氧目标分钟"
              type="number"
              min={1}
              max={10080}
              step={1}
              value={aerobicText}
              disabled={saving}
              className="!w-[82px] !py-1 text-center !text-[13px] tabular-nums"
              onChange={e => { setAerobicText(e.currentTarget.value); setError('') }}
            />
            <span>分钟</span>
          </label>
        )}
        {needStrength && (
          <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
            <span>每周力量</span>
            <Input
              data-fitness-strength-target
              aria-label="每周力量目标次数"
              type="number"
              min={1}
              max={7}
              step={1}
              value={strengthText}
              disabled={saving}
              className="!w-[68px] !py-1 text-center !text-[13px] tabular-nums"
              onChange={e => { setStrengthText(e.currentTarget.value); setError('') }}
            />
            <span>次</span>
          </label>
        )}
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <Checkbox
            data-fitness-reward-toggle
            checked={rewardEnabled}
            disabled={saving}
            onChange={e => { setRewardEnabled(e.currentTarget.checked); setError('') }}
          >
            每周自动奖励
          </Checkbox>
          <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
            <Input
              data-fitness-reward-points
              aria-label="每周运动奖励分值"
              type="number"
              min={rewardEnabled ? 1 : 0}
              max={10000}
              step={1}
              value={rewardPointsText}
              disabled={saving}
              className="!w-[80px] !py-1 text-center !text-[13px] tabular-nums"
              onChange={e => { setRewardPointsText(e.currentTarget.value); setError('') }}
            />
            <span>分/周</span>
          </label>
        </div>

        <Button
          type="submit"
          tone="primary"
          data-fitness-goal-save
          disabled={saving}
          className="!min-h-7 !px-3 !text-[12px]"
        >
          保存目标
        </Button>
      </div>

      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--tb-muted)]">
        <span data-fitness-goal-meta className="tabular-nums">
          v{current.version}
          {current.rewardStartWeek ? ` · 生效周 ${current.rewardStartWeek}` : ''}
          {settledCount > 0 ? ` · 已结算 ${settledCount} 周` : ''}
        </span>
        <span>仅结算已结束周，改目标不重算历史周。</span>
      </div>
      {error && <p role="alert" data-fitness-goal-error className="m-0 text-[12px] text-[var(--tb-danger)]">{error}</p>}
    </form>
  )
}

export function FitnessGoalDialog({
  fitnessGoal,
  settledWeeks,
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
  return (
    <Dialog
      open
      size="sm"
      title="运动目标与每周奖励"
      leading={<Icon name="pulse" className="size-4 text-[var(--tb-warm)]" />}
      onClose={close}
    >
      <FitnessGoalForm
        current={current}
        settledCount={settledWeeks?.length ?? 0}
        call={call}
        toast={toast}
        onDone={close}
        compact
      />
    </Dialog>
  )
}

export function AutoPointsCard({
  mealReward,
  fitnessGoal,
  settledWeeks,
  call,
  toast,
}: {
  mealReward?: MealRewardConfig
  fitnessGoal?: FitnessGoalConfig
  settledWeeks?: readonly string[]
  call: Call
  toast?: (text: string) => void
}) {
  const mr = effectiveMealReward({ mealReward })
  const fg = effectiveFitnessGoal({ fitnessGoal })
  return (
    <Card className="min-w-0" data-auto-points-card>
      <Section title="自动加分与运动目标">
        <div className="grid min-w-0 gap-3">
          <MealRewardForm current={mr} call={call} toast={toast} />
          <FitnessGoalForm current={fg} settledCount={settledWeeks?.length ?? 0} call={call} toast={toast} />
        </div>
      </Section>
    </Card>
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
