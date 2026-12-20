import { useState } from 'react'
import type { MutableRefObject } from 'react'
import { Button, Input } from '@toolbox/ui'
import {
  activeCheckinForDate,
  BREATH_SEVERITY_OPTIONS,
  computeWeeklyExerciseProgress,
  isDailyReflectionCompleted,
} from '../contracts/dailyCheckins'
import type { ExerciseDayOverride, WeeklyExerciseProgress } from '../contracts/dailyCheckins'
import { effectiveFitnessGoal } from '../model'
import type { DailyReflectionCheckin, FitnessGoalConfig, Snapshot } from '../model'
import { FitnessGoalDialog } from './autoPoints'
import { useWritingDraft, WritingStatus } from './writing'
import { Icon } from './icons'
import { formatMonthDay, quiet } from './shared'
import type { Call } from './shared'

export function formatAerobicNote(p: WeeklyExerciseProgress): string {
  if (p.aerobicStatus === 'below') return `还差 ${p.aerobicRemaining} 分钟达标（目标 ${p.aerobicTarget}）`
  if (p.aerobicStatus === 'met') {
    return p.aerobicIdeal > p.aerobicTarget
      ? `已达标 · 理想 ${p.aerobicIdeal} 分钟（+${p.aerobicIdealRemaining}）`
      : '已达标'
  }
  return `已达理想（≥ ${p.aerobicIdeal} 分钟）`
}

export function formatStrengthNote(p: WeeklyExerciseProgress): string {
  if (p.strengthStatus === 'below') return `还差 ${p.strengthRemaining} 次达标（目标 ${p.strengthTarget}）`
  if (p.strengthStatus === 'met') {
    return p.strengthIdeal > p.strengthTarget
      ? `已达标 · 理想 ${p.strengthIdeal} 次（+${p.strengthIdealRemaining}）`
      : '已达标'
  }
  return `已达理想（≥ ${p.strengthIdeal} 次）`
}

export function WeeklyExerciseBar({
  progress,
  compact = false,
  onEditGoal,
}: {
  progress: WeeklyExerciseProgress
  compact?: boolean
  onEditGoal?: () => void
}) {
  const showAerobic = progress.exerciseType === 'aerobic' || progress.exerciseType === 'both'
  const showStrength = progress.exerciseType === 'strength' || progress.exerciseType === 'both'
  const aerobicPct = progress.aerobicTarget > 0 ? Math.min(100, Math.round((progress.aerobicMinutes / progress.aerobicTarget) * 100)) : 0
  const strengthPct = progress.strengthTarget > 0 ? Math.min(100, Math.round((progress.strengthDays / progress.strengthTarget) * 100)) : 0
  const span = `${formatMonthDay(progress.weekStart)}–${formatMonthDay(progress.weekEnd)}`

  return (
    <div
      data-weekly-exercise
      className={'grid min-w-0 gap-2.5 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/80 ' +
        (compact ? 'p-3' : 'p-3.5')}
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <span className="font-[family-name:var(--tb-display)] text-[13px] font-semibold text-[var(--tb-text)]">
            本周运动目标
          </span>
          <span className="text-[11.5px] tabular-nums text-[var(--tb-muted)]">{span}</span>
          {progress.rewardEnabled && progress.rewardPoints > 0 && (
            <span className="rounded-full bg-[var(--tb-gold-surface)] px-2 py-[2px] text-[11px] font-medium tabular-nums text-[var(--tb-gold)]">
              达标 +{progress.rewardPoints} 分
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5">
          {progress.goalMet && (
            <span
              data-weekly-both-met
              className="inline-flex items-center gap-1 rounded-full border border-solid border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] px-2 py-[2px] text-[11px] font-semibold text-[var(--tb-success)]"
            >
              <Icon name="check" className="size-3" />{progress.exerciseType === 'both' ? '两项均已达标' : '本周已达标'}
            </span>
          )}
          {onEditGoal && (
            <Button tone="quiet" data-open-fitness-goal className={quiet + ' !px-2 !text-[11.5px]'} onClick={onEditGoal}>
              <Icon name="settings" className="size-3" />目标
            </Button>
          )}
        </div>
      </div>

      <div className={'grid min-w-0 grid-cols-1 gap-2.5 ' + (showAerobic && showStrength ? '@min-[500px]/workspace:grid-cols-2' : '')}>
        {showAerobic && (
          <div
            data-weekly-aerobic
            className="grid min-w-0 gap-1.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2.5"
          >
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--tb-muted)]">有氧运动</span>
              <span className="font-[family-name:var(--tb-display)] text-[14px] font-semibold tabular-nums text-[var(--tb-text)]">
                {progress.aerobicMinutes}
                <span className="ml-0.5 text-[11.5px] font-normal text-[var(--tb-muted)]">
                  / {progress.aerobicStatus === 'below' || progress.aerobicIdeal <= progress.aerobicTarget ? progress.aerobicTarget : progress.aerobicIdeal} 分钟
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
              <div
                className={'h-full rounded-full transition-[width] duration-200 ' +
                  (progress.aerobicStatus === 'below' ? 'bg-[var(--tb-warm)]' : 'bg-[var(--tb-success)]')}
                style={{ width: `${aerobicPct}%` }}
              />
            </div>
            <span
              data-weekly-aerobic-note
              className={'text-[11.5px] leading-snug tabular-nums ' +
                (progress.aerobicStatus === 'below' ? 'text-[var(--tb-muted)]' : 'font-medium text-[var(--tb-success)]')}
            >
              {formatAerobicNote(progress)}
            </span>
          </div>
        )}

        {showStrength && (
          <div
            data-weekly-strength
            className="grid min-w-0 gap-1.5 rounded-[9px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3 py-2.5"
          >
            <div className="flex min-w-0 items-baseline justify-between gap-2">
              <span className="text-[12px] font-medium text-[var(--tb-muted)]">力量训练</span>
              <span className="font-[family-name:var(--tb-display)] text-[14px] font-semibold tabular-nums text-[var(--tb-text)]">
                {progress.strengthDays}
                <span className="ml-0.5 text-[11.5px] font-normal text-[var(--tb-muted)]">
                  / {progress.strengthStatus === 'below' || progress.strengthIdeal <= progress.strengthTarget ? progress.strengthTarget : progress.strengthIdeal} 次
                </span>
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--tb-surface-2)]">
              <div
                className={'h-full rounded-full transition-[width] duration-200 ' +
                  (progress.strengthStatus === 'below' ? 'bg-[var(--tb-warm)]' : 'bg-[var(--tb-success)]')}
                style={{ width: `${strengthPct}%` }}
              />
            </div>
            <span
              data-weekly-strength-note
              className={'text-[11.5px] leading-snug tabular-nums ' +
                (progress.strengthStatus === 'below' ? 'text-[var(--tb-muted)]' : 'font-medium text-[var(--tb-success)]')}
            >
              {formatStrengthNote(progress)}
            </span>
          </div>
        )}
      </div>
    </div>
  )
}

export function WeeklyExerciseHint({ state, onOpenReflection }: { state: Snapshot; onOpenReflection: () => void }) {
  const goal: FitnessGoalConfig = effectiveFitnessGoal(state.docs.rewards)
  const progress = computeWeeklyExerciseProgress(state.docs.journals.dailyCheckins, state.today, null, goal)
  const showAerobic = progress.exerciseType === 'aerobic' || progress.exerciseType === 'both'
  const showStrength = progress.exerciseType === 'strength' || progress.exerciseType === 'both'
  const aerobicShort = progress.aerobicStatus === 'below'
    ? `还差 ${progress.aerobicRemaining} 分`
    : progress.aerobicStatus === 'met'
      ? (progress.aerobicIdeal > progress.aerobicTarget ? `已达标 · +${progress.aerobicIdealRemaining}` : '已达标')
      : '已达理想'
  const strengthShort = progress.strengthStatus === 'below'
    ? `还差 ${progress.strengthRemaining} 次`
    : progress.strengthStatus === 'met'
      ? (progress.strengthIdeal > progress.strengthTarget ? `已达标 · +${progress.strengthIdealRemaining}` : '已达标')
      : '已达理想'

  return (
    <section
      data-home-weekly-exercise
      aria-label="本周运动进度"
      className="grid min-w-0 gap-2 rounded-[var(--tb-radius)] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface)] px-3.5 py-3 shadow-[var(--tb-shadow-sm)]"
    >
      <div className="flex min-w-0 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5">
          <Icon name="pulse" className="size-3.5 text-[var(--tb-warm)]" />
          <h3 className="m-0 font-[family-name:var(--tb-display)] text-[13px] font-semibold text-[var(--tb-text)]">
            本周运动
          </h3>
          <span className="text-[11px] tabular-nums text-[var(--tb-subtle)]">
            {formatMonthDay(progress.weekStart)}–{formatMonthDay(progress.weekEnd)}
          </span>
        </div>
        <Button tone="quiet" className={quiet + ' !px-1.5 !text-[11.5px]'} onClick={onOpenReflection}>
          记录 →
        </Button>
      </div>
      <div className={'grid min-w-0 gap-2 text-[12px] tabular-nums ' + (showAerobic && showStrength ? 'grid-cols-2' : 'grid-cols-1')}>
        {showAerobic && (
          <div className="grid min-w-0 gap-0.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-1.5">
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[11px] text-[var(--tb-muted)]">有氧</span>
              <strong className="font-semibold text-[var(--tb-text)]">{progress.aerobicMinutes}/{progress.aerobicTarget} 分</strong>
            </div>
            <span
              data-home-aerobic-status
              className={'truncate text-[11px] ' +
                (progress.aerobicStatus === 'below' ? 'text-[var(--tb-muted)]' : 'font-medium text-[var(--tb-success)]')}
            >
              {aerobicShort}
            </span>
          </div>
        )}
        {showStrength && (
          <div className="grid min-w-0 gap-0.5 rounded-[8px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)] px-2.5 py-1.5">
            <div className="flex items-baseline justify-between gap-1">
              <span className="text-[11px] text-[var(--tb-muted)]">力量</span>
              <strong className="font-semibold text-[var(--tb-text)]">{progress.strengthDays}/{progress.strengthTarget} 次</strong>
            </div>
            <span
              data-home-strength-status
              className={'truncate text-[11px] ' +
                (progress.strengthStatus === 'below' ? 'text-[var(--tb-muted)]' : 'font-medium text-[var(--tb-success)]')}
            >
              {strengthShort}
            </span>
          </div>
        )}
      </div>
    </section>
  )
}

export interface DailyCheckinController {
  saveDraft: (ensureRecord?: boolean) => Promise<boolean>
}

const checkinFields = (row?: DailyReflectionCheckin | null) => ({
  breathSeverity: row?.breathSeverity ?? null,
  aerobicText: row?.aerobicMinutes?.toString() ?? '',
  anaerobicText: row?.anaerobicMinutes?.toString() ?? '',
  exerciseItemsText: row?.exerciseItems ?? '',
  strengthDone: row?.strengthDone ?? null,
})
const minutes = (text: string) => text.trim() && Number.isFinite(Number(text))
  ? Math.max(0, Math.min(1440, Math.round(Number(text)))) : null

export function DailyCheckinCard({
  state,
  call,
  date,
  toast,
  compact = false,
  hideFooter = false,
  controllerRef,
}: {
  state: Snapshot
  call: Call
  date: string
  toast?: (text: string) => void
  compact?: boolean
  hideFooter?: boolean
  controllerRef?: MutableRefObject<DailyCheckinController | null>
}) {
  const stored = activeCheckinForDate(state.docs.journals.dailyCheckins, date)
  const [completing, setCompleting] = useState(false)
  const [goalOpen, setGoalOpen] = useState(false)
  const writing = useWritingDraft('checkin:' + date, { stamp: stored?.updatedAt ?? 0, value: checkinFields(stored) }, async patch => {
    const { aerobicText, anaerobicText, exerciseItemsText, ...fields } = patch
    const saved = await call('saveDailyCheckin', {
      dateKey: date,
      ...fields,
      ...(aerobicText === undefined ? {} : { aerobicMinutes: minutes(aerobicText) }),
      ...(anaerobicText === undefined ? {} : { anaerobicMinutes: minutes(anaerobicText) }),
      ...(exerciseItemsText === undefined ? {} : { exerciseItems: exerciseItemsText }),
    }, 'inline') as DailyReflectionCheckin
    return { value: checkinFields(saved), stamp: saved.updatedAt }
  })
  const { breathSeverity: breath, aerobicText, anaerobicText, exerciseItemsText, strengthDone: strength } = writing.value
  const parsedAerobic = minutes(aerobicText)
  const parsedAnaerobic = minutes(anaerobicText)

  const liveOverride: ExerciseDayOverride = {
    dateKey: date,
    aerobicMinutes: parsedAerobic,
    anaerobicMinutes: parsedAnaerobic,
    strengthDone: strength,
  }
  const goal = effectiveFitnessGoal(state.docs.rewards)
  const progress = computeWeeklyExerciseProgress(state.docs.journals.dailyCheckins, date, liveOverride, goal)
  const isToday = date === state.today
  const completed = isDailyReflectionCompleted(state.docs.journals, date)

  const commit = (patch: Partial<ReturnType<typeof checkinFields>>) => {
    writing.change(patch, false)
    void writing.flush()
  }
  const pickBreath = (breathSeverity: number | null) => commit({ breathSeverity })
  const setAerobicExact = (value: number | null) => commit({ aerobicText: value?.toString() ?? '' })
  const adjustAerobic = (delta: number) => setAerobicExact(Math.max(0, Math.min(1440, (parsedAerobic ?? 0) + delta)))
  const setAnaerobicExact = (value: number | null) => commit({ anaerobicText: value?.toString() ?? '' })
  const adjustAnaerobic = (delta: number) => setAnaerobicExact(Math.max(0, Math.min(1440, (parsedAnaerobic ?? 0) + delta)))
  const pickStrength = (strengthDone: boolean | null) => commit({ strengthDone })
  const flushAerobicInput = () => {
    const current = writing.value.aerobicText
    const normalized = minutes(current)?.toString() ?? ''
    if (normalized !== current) writing.change({ aerobicText: normalized }, false)
    return writing.flush()
  }
  const flushAnaerobicInput = () => {
    const current = writing.value.anaerobicText
    const normalized = minutes(current)?.toString() ?? ''
    if (normalized !== current) writing.change({ anaerobicText: normalized }, false)
    return writing.flush()
  }
  const flushExerciseItemsInput = () => {
    const normalized = writing.value.exerciseItemsText.replace(/\r\n?/g, '\n').trim()
    if (normalized !== writing.value.exerciseItemsText) writing.change({ exerciseItemsText: normalized }, false)
    return writing.flush()
  }
  const completeToday = async () => {
    setCompleting(true)
    try {
      if (!await flushAerobicInput()) return
      if (!await flushAnaerobicInput()) return
      if (!await flushExerciseItemsInput()) return
      await call('saveDailyCheckin', { dateKey: date, complete: true })
      toast?.(completed ? '已保存今日反思修改' : '已完成今日反思')
    } catch { /* The RPC reports explicit completion errors. */ }
    finally { setCompleting(false) }
  }

  const snoozeToday = () => {
    setCompleting(true)
    void call('snoozeReflection', { minutes: 30 })
      .then(() => toast?.('已延后 30 分钟提醒（仅限今日）'), () => {})
      .finally(() => setCompleting(false))
  }

  if (controllerRef) controllerRef.current = {
    saveDraft: async ensureRecord => {
      if (!await flushAerobicInput()) return false
      if (!await flushAnaerobicInput()) return false
      if (!await flushExerciseItemsInput()) return false
      // The unanswered-topics guard also used to persist a blank, unfinished check-in.
      if (ensureRecord && !writing.source.stamp) {
        try { await call('saveDailyCheckin', { dateKey: date }) }
        catch { return false }
      }
      return true
    },
  }

  const pillClass = (active: boolean, tone: 'default' | 'success' = 'default') =>
    'inline-flex min-h-7 cursor-pointer items-center justify-center rounded-[8px] border border-solid px-2.5 py-1 font-[inherit] text-[12px] leading-none transition-[background-color,border-color,color] duration-150 disabled:cursor-default disabled:opacity-55 ' +
    (active
      ? tone === 'success'
        ? 'border-[var(--tb-success-border)] bg-[var(--tb-success-surface)] font-semibold text-[var(--tb-success)]'
        : 'border-[var(--tb-warm-border)] bg-[var(--tb-warm-surface)] font-semibold text-[var(--tb-warm)]'
      : 'border-[var(--tb-border)] bg-[var(--tb-surface)] font-medium text-[var(--tb-muted)] hover:border-[var(--tb-border-strong)] hover:text-[var(--tb-text)]')

  return (
    <section
      {...writing.composition}
      data-daily-checkin={date}
      aria-label="每日状态与运动记录"
      className={'grid min-w-0 gap-3 ' + (compact ? 'px-0 py-1' : 'px-5 py-4')}
    >
      <WeeklyExerciseBar progress={progress} compact={compact} onEditGoal={() => setGoalOpen(true)} />
      {goalOpen && (
        <FitnessGoalDialog
          fitnessGoal={state.docs.rewards.fitnessGoal}
          settledWeeks={state.docs.rewards.settledFitnessWeeks}
          call={call}
          toast={toast}
          close={() => setGoalOpen(false)}
        />
      )}
      <WritingStatus draft={writing} />

      <div className="grid min-w-0 gap-3 rounded-[11px] border border-solid border-[var(--tb-border)] bg-[var(--tb-surface-subtle)]/55 p-3.5">
        {/* Breath severity */}
        <div className="grid min-w-0 gap-2">
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
            <span className="text-[13px] font-semibold text-[var(--tb-text)]">今天的口气严重程度？</span>
            <div className="flex items-center gap-1.5">
              <span
                data-breath-status={breath === null ? 'unfilled' : String(breath)}
                className={'rounded-full px-2 py-[2px] text-[11px] font-medium ' +
                  (breath === null
                    ? 'bg-[var(--tb-surface-2)] text-[var(--tb-subtle)]'
                    : breath === 0
                      ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                      : 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]')}
              >
                {breath === null ? '未填写' : BREATH_SEVERITY_OPTIONS[breath]!.label}
              </span>
              {breath !== null && (
                <button
                  type="button"
                  data-breath-clear
                  disabled={completing}
                  onClick={() => pickBreath(null)}
                  className="cursor-pointer border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]"
                >
                  清除
                </button>
              )}
            </div>
          </div>
          <div role="group" aria-label="今天的口气严重程度" className="flex flex-wrap gap-1.5">
            {BREATH_SEVERITY_OPTIONS.map(opt => (
              <button
                key={opt.value}
                type="button"
                data-breath-level={opt.value}
                aria-pressed={breath === opt.value}
                disabled={completing}
                className={pillClass(breath === opt.value, opt.value === 0 ? 'success' : 'default')}
                onClick={() => pickBreath(opt.value)}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="border-0 border-t border-solid border-[var(--tb-border-subtle)]" />

        {/* Exercise: direct numeric entry for both kinds of exercise */}
        <div className="grid min-w-0 gap-3 @min-[540px]/workspace:grid-cols-2">
          <div className="grid min-w-0 content-start gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <label htmlFor={`aerobic-${date}-${compact ? 'c' : 'f'}`} className="text-[13px] font-semibold text-[var(--tb-text)]">
                当天有氧（分钟）
              </label>
              <span
                data-aerobic-status={parsedAerobic === null ? 'unfilled' : String(parsedAerobic)}
                className={'rounded-full px-2 py-[2px] text-[11px] font-medium tabular-nums ' +
                  (parsedAerobic === null
                    ? 'bg-[var(--tb-surface-2)] text-[var(--tb-subtle)]'
                    : parsedAerobic > 0
                      ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                      : 'bg-[var(--tb-surface-2)] text-[var(--tb-text)]')}
              >
                {parsedAerobic === null ? '未填写' : `${parsedAerobic} 分钟`}
              </span>
            </div>
            <Input
              id={`aerobic-${date}-${compact ? 'c' : 'f'}`}
              data-aerobic-input
              type="number"
              inputMode="numeric"
              min={0}
              max={1440}
              step={1}
              placeholder="直接填分钟"
              value={aerobicText}
              className="!w-full !py-2 text-[14px] tabular-nums"
              onChange={e => writing.change({ aerobicText: e.currentTarget.value }, false)}
              onBlur={flushAerobicInput}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void flushAerobicInput() } }}
            />
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Button tone="neutral" data-aerobic-dec disabled={completing} className="!min-h-7 !px-2 !text-[11.5px] tabular-nums" onClick={() => adjustAerobic(-15)}>
                -15
              </Button>
              <Button tone="neutral" data-aerobic-inc-15 disabled={completing} className="!min-h-7 !px-2 !text-[11.5px] tabular-nums" onClick={() => adjustAerobic(15)}>
                +15
              </Button>
              <Button tone="neutral" data-aerobic-inc-30 disabled={completing} className="!min-h-7 !px-2 !text-[11.5px] tabular-nums" onClick={() => adjustAerobic(30)}>
                +30
              </Button>
              <button
                type="button"
                data-aerobic-zero
                disabled={completing}
                aria-pressed={parsedAerobic === 0}
                className={pillClass(parsedAerobic === 0)}
                onClick={() => setAerobicExact(0)}
              >
                0 分钟
              </button>
              {parsedAerobic !== null && (
                <button
                  type="button"
                  data-aerobic-clear
                  disabled={completing}
                  onClick={() => setAerobicExact(null)}
                  className="cursor-pointer border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]"
                >
                  清除
                </button>
              )}
            </div>
          </div>

          <div className="grid min-w-0 content-start gap-2">
            <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
              <label htmlFor={`anaerobic-${date}-${compact ? 'c' : 'f'}`} className="text-[13px] font-semibold text-[var(--tb-text)]">
                当天无氧（分钟）
              </label>
              <div className="flex items-center gap-1.5">
                <span
                  data-strength-status={parsedAnaerobic === null ? (strength === null ? 'unfilled' : String(strength)) : String(parsedAnaerobic)}
                  className={'rounded-full px-2 py-[2px] text-[11px] font-medium ' +
                    (parsedAnaerobic === null
                      ? strength === true
                        ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                        : 'bg-[var(--tb-surface-2)] text-[var(--tb-subtle)]'
                      : parsedAnaerobic > 0
                        ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                        : 'bg-[var(--tb-surface-2)] text-[var(--tb-text)]')}
                >
                  {parsedAnaerobic === null
                    ? strength === null ? '未填写' : strength ? '已进行' : '未进行'
                    : `${parsedAnaerobic} 分钟`}
                </span>
                {parsedAnaerobic !== null && (
                  <button
                    type="button"
                    data-strength-clear
                    disabled={completing}
                    onClick={() => setAnaerobicExact(null)}
                    className="cursor-pointer border-0 bg-transparent px-1 py-0.5 font-[inherit] text-[11px] text-[var(--tb-subtle)] hover:text-[var(--tb-text)]"
                  >
                    清除
                  </button>
                )}
              </div>
            </div>
            <Input
              id={`anaerobic-${date}-${compact ? 'c' : 'f'}`}
              data-anaerobic-input
              type="number"
              inputMode="numeric"
              min={0}
              max={1440}
              step={1}
              placeholder="直接填分钟"
              value={anaerobicText}
              className="!w-full !py-2 text-[14px] tabular-nums"
              onChange={e => writing.change({ anaerobicText: e.currentTarget.value }, false)}
              onBlur={flushAnaerobicInput}
              onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void flushAnaerobicInput() } }}
            />
            <div className="flex min-w-0 flex-wrap items-center gap-1.5">
              <Button tone="neutral" data-anaerobic-dec disabled={completing} className="!min-h-7 !px-2 !text-[11.5px] tabular-nums" onClick={() => adjustAnaerobic(-15)}>
                -15
              </Button>
              <Button tone="neutral" data-anaerobic-inc-15 disabled={completing} className="!min-h-7 !px-2 !text-[11.5px] tabular-nums" onClick={() => adjustAnaerobic(15)}>
                +15
              </Button>
              <Button tone="neutral" data-anaerobic-inc-30 disabled={completing} className="!min-h-7 !px-2 !text-[11.5px] tabular-nums" onClick={() => adjustAnaerobic(30)}>
                +30
              </Button>
              <button type="button" data-anaerobic-zero disabled={completing} aria-pressed={parsedAnaerobic === 0}
                className={pillClass(parsedAnaerobic === 0)} onClick={() => setAnaerobicExact(0)}>0 分钟</button>
            </div>
            <div role="group" aria-label="今日力量训练" title="每天最多计 1 次" aria-description="每天最多计 1 次" className="flex flex-wrap items-center gap-1.5">
              <span
                title="每天最多计 1 次"
                aria-label="力量训练（每天最多计 1 次）"
                className="text-[11px] text-[var(--tb-subtle)]"
              >
                力量训练
              </span>
              <span className="text-[11px] text-[var(--tb-subtle)]">是否计入一次</span>
              <button
                type="button"
                data-strength-option="false"
                aria-pressed={strength === false}
                disabled={completing}
                className={pillClass(strength === false)}
                onClick={() => pickStrength(false)}
              >
                未进行
              </button>
              <button
                type="button"
                data-strength-option="true"
                aria-pressed={strength === true}
                disabled={completing}
                className={pillClass(strength === true, 'success')}
                onClick={() => pickStrength(true)}
              >
                已进行
              </button>
            </div>
          </div>
        </div>

        <div className="grid min-w-0 gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-3">
          <label htmlFor={`exercise-items-${date}-${compact ? 'c' : 'f'}`} className="text-[13px] font-semibold text-[var(--tb-text)]">
            今天练的项目
          </label>
          <Input
            id={`exercise-items-${date}-${compact ? 'c' : 'f'}`}
            data-exercise-items-input
            type="text"
            placeholder="例如：深蹲、俯卧撑、篮球…"
            value={exerciseItemsText}
            className="!w-full !py-2 text-[13px]"
            onChange={e => writing.change({ exerciseItemsText: e.currentTarget.value }, false)}
            onBlur={flushExerciseItemsInput}
            onKeyDown={e => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) { e.preventDefault(); void flushExerciseItemsInput() } }}
          />
        </div>

        {/* Completion / Snooze action bar */}
        {isToday && !hideFooter && (
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-2 border-0 border-t border-solid border-[var(--tb-border-subtle)] pt-2.5">
            <span
              data-reflection-status={completed ? 'completed' : 'pending'}
              className={'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[12px] font-semibold ' +
                (completed
                  ? 'bg-[var(--tb-success-surface)] text-[var(--tb-success)]'
                  : 'bg-[var(--tb-warm-surface)] text-[var(--tb-warm)]')}
            >
              <Icon name={completed ? 'check' : 'clock'} className="size-3.5" />
              {completed ? '已完成' : '今日反思待完成'}
            </span>
            <div className="flex flex-wrap items-center gap-2">
              {!completed && (
                <Button
                  tone="neutral"
                  data-snooze-reflection
                  disabled={completing}
                  className="!min-h-8 !rounded-[8px] !px-3 !text-[12.5px]"
                  onClick={snoozeToday}
                >
                  稍后提醒
                </Button>
              )}
              <Button
                tone={completed ? 'neutral' : 'primary'}
                data-complete-reflection
                disabled={completing}
                className="!min-h-8 !rounded-[8px] !px-3.5 !text-[12.5px]"
                onClick={completeToday}
              >
                {completed ? '保存修改' : '完成今日反思'}
              </Button>
            </div>
          </div>
        )}
      </div>
    </section>
  )
}
