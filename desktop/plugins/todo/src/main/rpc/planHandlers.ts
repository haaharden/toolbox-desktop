import { randomUUID } from 'node:crypto'
import { movePlan, planColumn, planContentTime, promotePlanChildren, undoPlanMove, type PlanMoveUndo } from '../../contracts/planMoves'
import { hiddenIds, personalPlans } from '../../contracts/visibility'
import { boolean, enumOf, live, plan, planDone, stageFocus, string } from '../../model'
import { canonical } from '../merge'
import type { PlanPort } from '../servicePorts'
import { active, sendPlanToTodayTodo, setPlanDone } from '../state'
import { effectiveTs, monotonicTs, todoEffectiveTs } from '../timestamps'
import { args, dateKey, fields, id, isChild, nextLeadingOrder, normalizeText, optional, remove, removeBranch, requireParent, required, save, stringArray } from './helpers'

export function planHandlers(service: PlanPort) {
  let lastMove: { token: string; undo: PlanMoveUndo; mode: string } | undefined
  const mode = () => service.workOnly ? 'company' : service.lifeOnly ? 'personal' : 'all'

  return {
    movePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const group = enumOf('company', 'personal')(p.group)
      if (mode() !== 'all' && mode() !== group) return null
      const period = enumOf('now', 'later')
      const undo = movePlan(docs.todos.plans, {
        id: id(p), from: period(p.from), to: period(p.to), group,
        keepPath: p.keepPath === undefined ? false : boolean(p.keepPath),
        parentId: p.parentId == null ? null : string(p.parentId),
        beforeId: p.beforeId == null ? null : string(p.beforeId),
      }, now, mode() === 'all')
      if (!undo) return null
      const token = randomUUID()
      lastMove = { token, undo, mode: mode() }
      return { token, count: undo.count }
    }),
    undoPlanMove: (value: unknown) => service.change((docs, _settings, now) => {
      if (!lastMove || lastMove.token !== args(value).token || lastMove.mode !== mode()) return false
      const { undo } = lastMove
      lastMove = undefined
      return undoPlanMove(docs.todos.plans, undo, now)
    }),
    savePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), data = docs.todos
      const previous = typeof p.id === 'string' ? active(data.plans, p.id) : undefined
      const patch = fields(p, ['id', 'planGroup', 'parentId', 'title', 'note', 'status', 'horizonType', 'periodKey', 'pinned', 'color', 'manualProgress', 'milestones', 'stage', 'weight', 'rewardPoints'])
      if (!previous && service.lifeOnly && !patch.planGroup) patch.planGroup = 'personal'
      patch.title = required(p.title ?? previous?.title, '规划标题')
      if (Object.hasOwn(patch, 'note')) patch.note = optional(patch.note, '备注')
      const parentId = Object.hasOwn(patch, 'parentId') ? patch.parentId : previous?.parentId
      if (typeof parentId === 'string') requireParent(data.plans, parentId, previous, '规划', null)
      if (previous && parentId !== previous.parentId && !patch.planGroup && personalPlans(data.plans).has(previous.id)) {
        patch.planGroup = 'personal'
      }
      const period = patch.periodKey
      if (period !== undefined && period !== null) {
        const horizon = patch.horizonType ?? previous?.horizonType ?? 'open'
        const key = string(period, '目标周期')
        const patterns = { month: /^\d{4}-(0[1-9]|1[0-2])$/, quarter: /^\d{4}-Q[1-4]$/, year: /^\d{4}$/ }
        if (horizon === 'open') patch.periodKey = null
        else if (horizon === 'custom') dateKey(key)
        else if (Object.hasOwn(patterns, String(horizon)) && !patterns[horizon as keyof typeof patterns].test(key)) throw new Error('目标周期格式无效')
      }
      const desired = patch.status
      if (desired === 'completed') patch.status = previous?.status ?? 'active'
      else if (previous && planDone(previous) && desired !== undefined) patch.status = previous.status
      if (!previous && !Object.hasOwn(patch, 'sortOrder')) {
        const targetParent = typeof parentId === 'string' ? parentId : null
        const group = patch.planGroup === 'personal' || targetParent && personalPlans(data.plans).has(targetParent) ? 'personal' : 'company'
        const periodKind = patch.stage === 'later' || patch.stage === 'next' || p.themeStage === 'later' ? 'later' : 'now'
        const scope = periodKind === 'later' && !targetParent && mode() === 'all' ? 'all' : group
        const leading = nextLeadingOrder(planColumn(data.plans, periodKind, scope).filter(row => row.parentId === targetParent))
        if (leading !== undefined) patch.sortOrder = Math.max(-2147483648, leading)
        if (!patch.stage && p.themeStage === 'later') {
          const base = { parentId: targetParent, sortOrder: patch.sortOrder ?? null, updatedAt: now }
          patch.nowPlacement = { ...base, active: false }
          patch.laterPlacement = { ...base, active: true }
          patch.contentAt = now
        }
      }
      const item = save(data.plans, patch, plan, now)
      if (previous && (previous.stage !== item.stage || previous.parentId !== item.parentId)) {
        const contentChanged = Object.keys(patch).some(key =>
          key !== 'parentId' && key !== 'stage' && (key !== 'planGroup' || Object.hasOwn(p, key)) &&
          canonical(item[key]) !== canonical(previous[key]))
        item.contentAt = contentChanged ? item.updatedAt : planContentTime(previous)
        item.movedAt = item.updatedAt
      }
      if (desired === 'completed' && !planDone(item)) setPlanDone(docs, item.id, true, now, service.zone, item.updatedAt)
      else if (typeof desired === 'string' && desired !== 'completed' && planDone(item)) {
        setPlanDone(docs, item.id, false, now, service.zone, item.updatedAt)
        item.status = desired as typeof item.status
      }
      return item
    }),
    togglePlan: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value), item = active(docs.todos.plans, id(p))
      return setPlanDone(docs, item.id, typeof p.done === 'boolean' ? p.done : !planDone(item), now, service.zone)
    }),
    deletePlan: (value: unknown) => service.change((docs, settings, now) => {
      const plans = docs.todos.plans
      const root = active(plans, id(args(value)))
      if ((settings.tasksFolded || service.lifeOnly) && hiddenIds(docs.todos, service.lifeOnly).plans.has(root.id)) return
      if (args(value).preserveChildren === true) {
        promotePlanChildren(plans, root, now)
        remove(root, now)
        return
      }
      if (settings.tasksFolded) {
        const personal = personalPlans(plans)
        for (const child of plans) if (isChild(child, root) && personal.has(child.id)) {
          child.parentId = root.parentId
          child.updatedAt = monotonicTs(now, effectiveTs(child))
        }
      }
      removeBranch(plans, root.id, now)
    }),
    reorder: (value: unknown) => service.change((docs, _settings, now) => {
      const p = args(value)
      const kind = enumOf('todo', 'plan', 'habit', 'topic')(p.kind)
      const uniqueIds = [...new Set(stringArray(p.ids))]
      if (!uniqueIds.length) return []
      if (kind === 'topic') {
        const byId = new Map(docs.journals.reflectionTopics.filter(live).map(row => [row.id, row]))
        uniqueIds.forEach((itemId, index) => {
          const row = byId.get(itemId)
          if (!row || row.order === index) return
          row.order = index
          row.updatedAt = monotonicTs(now, effectiveTs(row))
        })
        return uniqueIds
      }
      if (kind === 'todo') {
        const byId = new Map(docs.todos.todos.filter(live).map(row => [row.id, row]))
        uniqueIds.forEach((itemId, index) => {
          const row = byId.get(itemId)
          if (!row || row.sortOrder === index) return
          row.sortOrder = index
          row.updatedAt = monotonicTs(now, todoEffectiveTs(row))
        })
        return uniqueIds
      }
      if (kind === 'plan') {
        const byId = new Map(docs.todos.plans.filter(live).map(row => [row.id, row]))
        uniqueIds.forEach((itemId, index) => {
          const row = byId.get(itemId)
          if (!row || row.sortOrder === index) return
          row.contentAt = planContentTime(row)
          row.sortOrder = index
          row.updatedAt = monotonicTs(now, effectiveTs(row))
          row.movedAt = row.updatedAt
        })
        return uniqueIds
      }
      const byId = new Map(docs.todos.habits.filter(live).map(row => [row.id, row]))
      uniqueIds.forEach((itemId, index) => {
        const row = byId.get(itemId)
        if (!row || row.sortOrder === index) return
        row.sortOrder = index
        row.updatedAt = monotonicTs(now, effectiveTs(row))
      })
      return uniqueIds
    }),
    sendPlan: (value: unknown) => service.change((docs, settings, now) => {
      const p = args(value)
      const hidden = settings.tasksFolded || settings.lifeOnly ? hiddenIds(docs.todos, settings.lifeOnly) : undefined
      if (hidden?.plans.has(id(p))) throw new Error('规划当前不可见')
      const step = p.next === undefined ? undefined : { next: required(p.next, '下一步'), hidden: hidden?.todos }
      return sendPlanToTodayTodo(docs.todos, id(p), now, service.zone, service.zone, step)
    }),
    saveFocus: (value: unknown) => service.change((docs, settings, now) => {
      if (settings.tasksFolded) throw Error('此视图不可编辑')
      const previous = docs.todos.stageFocus
      const p = args(value)
      const patch = fields(p, ['guardrails'])
      if (Array.isArray(patch.guardrails)) {
        const incoming = patch.guardrails.map(line => normalizeText(string(line, '原则')))
        patch.guardrails = settings.lifeOnly
          ? [...previous.guardrails.filter(line => !line.startsWith('later:') && !line.startsWith('next:')),
            ...incoming.filter(line => line.startsWith('later:') || line.startsWith('next:'))]
          : incoming
      }
      docs.todos.stageFocus = stageFocus({ ...previous, ...patch, text: normalizeText(string(p.text)), updatedAt: monotonicTs(now, previous.updatedAt) })
    }),
  }
}
