import { useEffect, useState } from 'react'
import { Button, Card, Checkbox, Dialog, Input } from '@toolbox/ui'
import {
  DEFAULT_EXERCISE_TIERS,
  effectiveExerciseTiers,
  effectiveFitnessGoal,
  effectiveMealReward,
  normalizeExerciseTiers,
  type ExerciseTier,
  type FitnessGoalConfig,
  type MealRewardConfig,
} from '../model'
import { Balance } from './Balance'
import { Icon } from './icons'
import { errorText, quiet } from './shared'
import type { Call } from './shared'

function parseWhole(raw: string): number | null {
  const trimmed = raw.trim()
  if (!/^-?\d+$/.test(trimmed)) return null
  const num = Number(trimmed)
  return Number.isSafeInteger(num) ? num : null
}

function ExerciseTiersDialog({
  current,
  call,
  toast,
  close,
}: {
  current: FitnessGoalConfig
  call: Call
  toast?: (text: string) => void
  close: () => void
}) {
  const [rows, setRows] = useState<Array<{ minutes: string; points: string }>>(() =>
    effectiveExerciseTiers(current).map(row => ({ minutes: String(row.minutes), points: String(row.points) })),
  )
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')

  const updateRow = (index: number, field: 'minutes' | 'points', value: string) => {
    setRows(prev => prev.map((row, idx) => idx === index ? { ...row, [field]: value } : row))
    setError('')
  }

  const addRow = () => {
    const last = rows[rows.length - 1]
    const nextMin = Math.min(1440, (parseWhole(last?.minutes ?? '') ?? 120) + 30)
    const nextPts = Math.min(10000, (parseWhole(last?.points ?? '') ?? 30) + 10)
    setRows(prev => [...prev, { minutes: String(nextMin), points: String(nextPts) }])
    setError('')
  }

  const removeRow = (index: number) => {
    if (rows.length <= 1) return
    setRows(prev => prev.filter((_, idx) => idx !== index))
    setError('')
  }

  const resetDefaults = () => {
    setRows(DEFAULT_EXERCISE_TIERS.map(row => ({ minutes: String(row.minutes), points: String(row.points) })))
    setError('')
  }

  async function save() {
    if (saving) return
    const parsed: ExerciseTier[] = []
    for (let i = 0; i < rows.length; i++) {
      const m = parseWhole(rows[i]!.minutes)
      const p = parseWhole(rows[i]!.points)
      if (m === null || m < 1 || m > 1440) {
        setError(`第 ${i + 1} 档的分钟需为 1–1440 的整数`)
        return
      }
      if (p === null || p < 1 || p > 10000) {
        setError(`第 ${i + 1} 档的分值需为 1–10000 的整数`)
        return
      }
      parsed.push({ minutes: m, points: p })
    }
    const normalized = normalizeExerciseTiers(parsed)
    if (!normalized.length) {
      setError('至少保留一个运动梯度档位')
      return
    }
    setSaving(true)
    setError('')
    try {
      await call('saveFitnessGoal', {
        exerciseType: 'aerobic',
        weeklyAerobicMinutes: Math.max(1, current.weeklyAerobicMinutes),
        weeklyStrengthSessions: 0,
        weeklyAerobicIdealMinutes: Math.max(1, current.weeklyAerobicMinutes),
        weeklyStrengthIdealSessions: 0,
        weeklyRewardEnabled: false,
        weeklyRewardPoints: 0,
        dailyTiers: normalized,
      }, 'inline')
      toast?.('每日运动梯度已保存')
      close()
    } catch (err) {
      setError(errorText(err))
    } finally {
      setSaving(false)
    }
  }

  return (
    <Dialog
      open
      size="sm"
      title="每日运动加分梯度"
      leading={<Icon name="pulse" className="size-4 text-[var(--tb-warm)]" />}
      onClose={close}
      footer={
        <div className="flex items-center justify-between gap-2">
          <Button tone="quiet" disabled={saving} onClick={resetDefaults}>恢复默认</Button>
          <div className="flex items-center gap-2">
            <Button tone="quiet" disabled={saving} onClick={close}>取消</Button>
            <Button tone="primary" data-exercise-tiers-save disabled={saving} onClick={() => void save()}>保存梯度</Button>
          </div>
        </div>
      }
    >
      <div className="grid gap-3">
        <p className="m-0 text-[12.5px] leading-relaxed text-[var(--tb-muted)]">
          按当天累计运动分钟（有氧 + 无氧）达标自动补差发分，保存即生效。
        </p>
        <div className="grid gap-2">
          {rows.map((row, idx) => (
            <div key={idx} className="flex items-center gap-2">
              <span className="w-10 text-[12px] text-[var(--tb-subtle)] tabular-nums">档 {idx + 1}</span>
              <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
                <span>满</span>
                <Input
                  aria-label={`档位 ${idx + 1} 分钟`}
                  type="number"
                  min={1}
                  max={1440}
                  value={row.minutes}
                  disabled={saving}
                  className="!w-[72px] !py-1 text-center !text-[13px] tabular-nums"
                  onChange={e => updateRow(idx, 'minutes', e.currentTarget.value)}
                />
                <span>分钟</span>
              </label>
              <span className="text-[12px] text-[var(--tb-subtle)]">→</span>
              <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
                <span>累计</span>
                <Input
                  aria-label={`档位 ${idx + 1} 分值`}
                  type="number"
                  min={1}
                  max={10000}
                  value={row.points}
                  disabled={saving}
                  className="!w-[72px] !py-1 text-center !text-[13px] tabular-nums"
                  onChange={e => updateRow(idx, 'points', e.currentTarget.value)}
                />
                <span>分</span>
              </label>
              {rows.length > 1 && (
                <Button tone="quiet" disabled={saving} className="ml-auto !min-h-7 !px-2 !text-[12px] !text-[var(--tb-muted)] hover:!text-[var(--tb-danger)]" onClick={() => removeRow(idx)}>
                  删
                </Button>
              )}
            </div>
          ))}
        </div>
        {rows.length < 12 && (
          <div>
            <Button tone="neutral" disabled={saving} className="!min-h-7 !px-2.5 !text-[12px]" onClick={addRow}>
              <Icon name="plus" className="size-3.5" />添加档位
            </Button>
          </div>
        )}
        {error && <p role="alert" className="m-0 text-[12px] text-[var(--tb-danger)]">{error}</p>}
      </div>
    </Dialog>
  )
}

export function PointsOverviewCard({
  balance,
  todayEarned,
  todaySpent,
  pendingFocusPoints,
  mealReward,
  fitnessGoal,
  call,
  toast,
}: {
  balance: number
  todayEarned: number
  todaySpent: number
  pendingFocusPoints: number
  mealReward?: MealRewardConfig
  fitnessGoal?: FitnessGoalConfig
  call: Call
  toast?: (text: string) => void
}) {
  const mr = effectiveMealReward({ mealReward })
  const fg = effectiveFitnessGoal({ fitnessGoal })
  const tiers = effectiveExerciseTiers(fg)

  const [mealEnabled, setMealEnabled] = useState(mr.enabled)
  const [mealPointsText, setMealPointsText] = useState(String(mr.points > 0 ? mr.points : 5))
  const [mealSaving, setMealSaving] = useState(false)
  const [mealError, setMealError] = useState('')

  const [goalMinutesText, setGoalMinutesText] = useState(String(fg.weeklyAerobicMinutes))
  const [goalSaving, setGoalSaving] = useState(false)
  const [goalError, setGoalError] = useState('')
  const [tiersOpen, setTiersOpen] = useState(false)

  useEffect(() => {
    setMealEnabled(mr.enabled)
    setMealPointsText(String(mr.points > 0 ? mr.points : 5))
  }, [mr.enabled, mr.points, mr.updatedAt])

  useEffect(() => {
    setGoalMinutesText(String(fg.weeklyAerobicMinutes))
  }, [fg.weeklyAerobicMinutes, fg.updatedAt, fg.version])

  const parsedMealPts = parseWhole(mealPointsText)
  const mealDirty = mealEnabled !== mr.enabled || (parsedMealPts !== null && parsedMealPts !== mr.points) || (parsedMealPts === null && mealPointsText.trim() !== String(mr.points))

  const parsedGoalMin = parseWhole(goalMinutesText)
  const goalDirty = parsedGoalMin !== null ? parsedGoalMin !== fg.weeklyAerobicMinutes : goalMinutesText.trim() !== String(fg.weeklyAerobicMinutes)

  async function saveMeal(nextEnabled = mealEnabled, rawText = mealPointsText) {
    if (mealSaving) return
    const pts = parseWhole(rawText)
    if (pts === null || pts < 0 || pts > 1000) { setMealError('需为 0–1000 整数'); return }
    if (nextEnabled && pts < 1) { setMealError('开启时至少 1 分'); return }
    setMealSaving(true)
    setMealError('')
    try {
      await call('saveMealReward', { enabled: nextEnabled, points: pts }, 'inline')
      toast?.(nextEnabled ? `饮食自动加分已设为 +${pts} 分/餐` : '已关闭饮食自动加分')
    } catch (err) {
      setMealError(errorText(err))
    } finally {
      setMealSaving(false)
    }
  }

  async function saveGoal() {
    if (goalSaving) return
    const totalMinutes = parseWhole(goalMinutesText)
    if (totalMinutes === null || totalMinutes < 1 || totalMinutes > 10080) {
      setGoalError('需为 1–10080 整数分钟')
      return
    }
    setGoalSaving(true)
    setGoalError('')
    try {
      await call('saveFitnessGoal', {
        exerciseType: 'aerobic',
        weeklyAerobicMinutes: totalMinutes,
        weeklyStrengthSessions: 0,
        weeklyAerobicIdealMinutes: totalMinutes,
        weeklyStrengthIdealSessions: 0,
        weeklyRewardEnabled: false,
        weeklyRewardPoints: 0,
        dailyTiers: tiers,
      }, 'inline')
      toast?.('每周运动目标已保存')
    } catch (err) {
      setGoalError(errorText(err))
    } finally {
      setGoalSaving(false)
    }
  }

  return (
    <Card data-auto-points-card className="relative min-w-0 overflow-hidden !bg-[linear-gradient(130deg,var(--tb-gold-surface)_0%,var(--tb-surface)_42%)] !p-4">
      <div className="grid min-w-0 gap-3.5">
        <div className="flex min-w-0 flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-1">
            <div className="flex items-baseline gap-1.5">
              <span className="text-[12px] font-semibold text-[var(--tb-muted)]">积分余额</span>
              <p data-point-balance className="m-0 font-[family-name:var(--tb-display)] text-[34px] leading-none font-semibold tracking-[-0.03em] text-[var(--tb-text)] tabular-nums">
                <Balance value={balance} />
              </p>
              <span className="text-[12.5px] font-medium text-[var(--tb-muted)]">分</span>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              {todayEarned > 0 && <span className="inline-flex items-center rounded-full border border-solid border-[var(--tb-gold-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-gold)]">
                今日 +{todayEarned}
              </span>}
              {todaySpent < 0 && <span className="inline-flex items-center rounded-full border border-solid border-[var(--tb-danger-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 text-[11.5px] font-semibold tabular-nums text-[var(--tb-danger)]">
                今日 {todaySpent}
              </span>}
              {pendingFocusPoints > 0 && <span className="inline-flex items-center gap-1 rounded-full border border-solid border-[var(--tb-warm-border)] bg-[var(--tb-surface)] px-2.5 py-0.5 text-[11.5px] font-medium tabular-nums text-[var(--tb-warm)]">
                <Icon name="clock" className="size-3" />
                专注进行中预计 +{pendingFocusPoints} 分
              </span>}
            </div>
          </div>
        </div>

        <div className="grid min-w-0 gap-3 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-3 @min-[680px]/workspace:grid-cols-2 @min-[680px]/workspace:gap-5">
          <form
            noValidate
            data-meal-reward-form
            className="grid min-w-0 content-start gap-2"
            onSubmit={e => { e.preventDefault(); void saveMeal() }}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Checkbox
                  data-meal-reward-toggle
                  checked={mealEnabled}
                  disabled={mealSaving}
                  onChange={e => {
                    const next = e.currentTarget.checked
                    setMealEnabled(next)
                    setMealError('')
                    const pts = parseWhole(mealPointsText)
                    if (pts !== null && pts >= (next ? 1 : 0) && pts <= 1000) {
                      void saveMeal(next, mealPointsText)
                    }
                  }}
                >
                  记录饮食自动加分
                </Checkbox>
                <span
                  data-meal-reward-badge={mr.enabled ? 'on' : 'off'}
                  className={'rounded-full px-2 py-[1px] text-[11px] font-semibold tabular-nums ' +
                    (mr.enabled ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]' : 'bg-[var(--tb-surface-2)] text-[var(--tb-muted)]')}
                >
                  {mr.enabled ? `+${mr.points}/餐` : '关'}
                </span>
              </div>
              <div className="flex items-center gap-1.5">
                <label className="flex items-center gap-1 text-[12px] text-[var(--tb-muted)]">
                  <span>每餐</span>
                  <Input
                    data-meal-reward-points
                    aria-label="记录饮食每次加分"
                    type="number"
                    min={mealEnabled ? 1 : 0}
                    max={1000}
                    step={1}
                    value={mealPointsText}
                    disabled={mealSaving}
                    className="!w-[58px] !px-2 !py-0.5 text-center !text-[12.5px] tabular-nums"
                    onChange={e => { setMealPointsText(e.currentTarget.value); setMealError('') }}
                  />
                  <span>分</span>
                </label>
                <Button
                  type="submit"
                  tone={mealDirty ? 'primary' : 'neutral'}
                  data-meal-reward-save
                  disabled={mealSaving || !mealDirty}
                  className="!min-h-7 !px-2.5 !text-[12px]"
                >
                  保存
                </Button>
              </div>
            </div>
            {mealError && <p role="alert" data-meal-reward-error className="m-0 text-[11.5px] text-[var(--tb-danger)]">{mealError}</p>}
          </form>

          <form
            noValidate
            data-fitness-goal-form
            className="grid min-w-0 content-start gap-2"
            onSubmit={e => { e.preventDefault(); void saveGoal() }}
          >
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <label className="flex items-center gap-1.5 text-[12.5px] font-medium text-[var(--tb-text)]">
                <span>每周运动目标</span>
                <Input
                  data-fitness-total-target
                  aria-label="每周运动总目标分钟"
                  type="number"
                  min={1}
                  max={10080}
                  step={1}
                  value={goalMinutesText}
                  disabled={goalSaving}
                  className="!w-[64px] !px-2 !py-0.5 text-center !text-[12.5px] tabular-nums"
                  onChange={e => { setGoalMinutesText(e.currentTarget.value); setGoalError('') }}
                />
                <span className="text-[12px] font-normal text-[var(--tb-muted)]">分钟</span>
              </label>
              <div className="flex items-center gap-1.5">
                <Button
                  type="submit"
                  tone={goalDirty ? 'primary' : 'neutral'}
                  data-fitness-goal-save
                  disabled={goalSaving || !goalDirty}
                  className="!min-h-7 !px-2.5 !text-[12px]"
                >
                  保存
                </Button>
                <Button
                  tone="quiet"
                  data-exercise-tiers-edit
                  className={quiet + ' !min-h-7 !px-2 !text-[12px]'}
                  onClick={() => setTiersOpen(true)}
                >
                  <Icon name="edit" className="size-3.5" />编辑梯度
                </Button>
              </div>
            </div>
            <div className="flex min-w-0 flex-wrap items-center gap-1.5 text-[11.5px] tabular-nums text-[var(--tb-muted)]">
              <span>每日梯度</span>
              {tiers.map(tier => (
                <span key={tier.minutes} className="rounded-[6px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-1.5 py-[1px] text-[11px] text-[var(--tb-text)]">
                  {tier.minutes}分→{tier.points}分
                </span>
              ))}
            </div>
            {goalError && <p role="alert" data-fitness-goal-error className="m-0 text-[11.5px] text-[var(--tb-danger)]">{goalError}</p>}
          </form>
        </div>
      </div>

      {tiersOpen && <ExerciseTiersDialog current={fg} call={call} toast={toast} close={() => setTiersOpen(false)} />}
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
          <Checkbox checked={enabled} disabled={saving} onChange={e => setEnabled(e.currentTarget.checked)}>记录饮食自动加分</Checkbox>
          <label className="flex items-center gap-1.5 text-[12.5px] text-[var(--tb-muted)]">
            <span>每餐</span>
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
    <Dialog open size="sm" title="每周运动总分钟" leading={<Icon name="pulse" className="size-4 text-[var(--tb-warm)]" />} onClose={close}>
      <form noValidate data-fitness-goal-form className="grid gap-3" onSubmit={e => { e.preventDefault(); void save() }}>
        <label className="flex items-center gap-2 text-[13px] text-[var(--tb-muted)]">
          <span>每周运动总目标</span>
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
