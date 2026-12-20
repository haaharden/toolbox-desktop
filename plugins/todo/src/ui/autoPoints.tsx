import { useEffect, useState } from 'react'
import { Button, Card, Checkbox, Dialog, Input } from '@toolbox/ui'
import { effectiveFitnessGoal, effectiveMealReward, type FitnessGoalConfig, type MealRewardConfig } from '../model'
import { Icon } from './icons'
import { errorText, quiet, Section } from './shared'
import type { Call } from './shared'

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
      className={'grid min-w-0 gap-1.5 ' + (compact ? 'h-full content-center' : 'rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5')}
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
              className="!w-[62px] !py-1 text-center !text-[13px] tabular-nums"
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
  const [totalMinutesText, setTotalMinutesText] = useState(String(current.weeklyAerobicMinutes))
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    setTotalMinutesText(String(current.weeklyAerobicMinutes))
  }, [current.updatedAt, current.version])

  async function save() {
    if (saving) return
    const totalMinutes = parseWhole(totalMinutesText)
    if (totalMinutes === null || totalMinutes < 1 || totalMinutes > 10080) {
      setError('每周运动总目标需为 1–10080 的整数分钟')
      return
    }
    setSaving(true)
    setError('')
    try {
      const nextTotalMinutes = Math.max(1, Math.min(10080, totalMinutes))
      const nextStrength = Math.max(1, Math.min(7, current.weeklyStrengthSessions))
      await call('saveFitnessGoal', {
        // The persisted fitnessGoal remains backward compatible, while the
        // Windows candidate exposes one total-minutes target to users.
        exerciseType: 'both',
        weeklyAerobicMinutes: nextTotalMinutes,
        weeklyStrengthSessions: nextStrength,
        weeklyAerobicIdealMinutes: nextTotalMinutes,
        weeklyStrengthIdealSessions: Math.max(nextStrength, Math.min(7, current.weeklyStrengthIdealSessions)),
        // Weekly exercise rewards were replaced by daily minute tiers. Keep
        // the legacy fields in the contract, disabled, for old clients.
        weeklyRewardEnabled: false,
        weeklyRewardPoints: 0,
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
      className={'grid min-w-0 gap-1.5 ' + (compact ? 'h-full content-center' : 'rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] p-3.5')}
      onSubmit={e => { e.preventDefault(); void save() }}
    >
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2">
        <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
          <span>每周运动总目标</span>
          <Input
            data-fitness-total-target
            aria-label="每周运动总目标分钟"
            type="number"
            min={1}
            max={10080}
            step={1}
            value={totalMinutesText}
            disabled={saving}
            className="!w-[68px] !py-1 text-center !text-[13px] tabular-nums"
            onChange={e => { setTotalMinutesText(e.currentTarget.value); setError('') }}
          />
          <span>分钟</span>
        </label>
        <span className="text-[11.5px] text-[var(--tb-muted)]">按每周累计分钟统计</span>
      </div>

      <div className={'flex min-w-0 justify-end ' + (compact ? 'pt-0' : 'border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5')}>
        <Button type="submit" tone="primary" data-fitness-goal-save disabled={saving} className="!min-h-7 !px-3 !text-[12px]">保存目标</Button>
      </div>

      {!compact && <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--tb-muted)]">
        <span
          data-fitness-goal-meta
          title="仅结算已结束周，改目标不重算历史周"
          className="tabular-nums"
        >
          {current.rewardStartWeek ? ` · 生效周 ${current.rewardStartWeek}` : ''}
          {settledCount > 0 ? ` · 已结算 ${settledCount} 周` : ''}
        </span>
      </div>}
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
      title="每周运动总分钟"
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
    <Card className="min-w-0 !p-3" data-auto-points-card>
      <Section title="自动加分与运动目标">
        <div className="grid min-w-0 gap-2 @min-[700px]/workspace:grid-cols-2">
          <MealRewardForm current={mr} call={call} toast={toast} compact />
          <FitnessGoalForm current={fg} settledCount={settledWeeks?.length ?? 0} call={call} toast={toast} compact />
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
