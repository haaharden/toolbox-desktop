package com.self.phonetodo.ui.plan

import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.planColumn
import com.self.phonetodo.model.Plan

internal data class LaneId(val stage: String, val group: String) {
    val label get() = if (stage == "now") "当前" else "未来"
    fun opposite() = copy(stage = if (stage == "now") "later" else "now")
}

internal data class PlanRowId(val lane: LaneId, val id: String)

internal fun newChild(lane: LaneId, parent: Plan?, theme: Boolean) = Plan(
    id = "", title = "", parentId = parent?.id, planGroup = lane.group,
    stage = lane.stage.takeUnless { theme }, weight = "secondary".takeUnless { theme },
    color = parent?.color ?: "pine",
)

internal data class PlanRow(
    val plan: Plan,
    val depth: Int,
    val last: Boolean,
    val guides: List<Boolean>,
)

internal val Plan.isTheme get() = stage == null && weight == null

/** All ordering and membership here come from one column projection. Never persist these rows. */
internal class PlanLane(val key: LaneId, val plans: List<Plan>) {
    val byId = plans.associateBy(Plan::id)
    val children = plans.groupBy(Plan::parentId)
    val roots get() = children[null].orEmpty()

    fun ancestors(id: String?): List<Plan> {
        val path = mutableListOf<Plan>()
        val seen = mutableSetOf<String>()
        var parent = byId[id]?.parentId
        while (parent != null && seen.add(parent)) {
            val plan = byId[parent] ?: break
            path.add(plan)
            parent = plan.parentId
        }
        return path.asReversed()
    }

    fun rows(collapsed: (Plan) -> Boolean): List<PlanRow> = buildList {
        val seen = mutableSetOf<String>()
        fun visit(parent: String?, depth: Int, guides: List<Boolean>) {
            val items = children[parent].orEmpty()
            items.forEachIndexed { i, item ->
                if (!seen.add(item.id)) return@forEachIndexed
                val last = i == items.lastIndex
                add(PlanRow(item, depth, last, guides))
                if (!collapsed(item) && item.id in children) {
                    visit(item.id, depth + 1, if (depth == 0) emptyList() else guides + !last)
                }
            }
        }
        visit(null, 0, emptyList())
    }

    fun branch(id: String): Set<String> {
        val seen = mutableSetOf<String>()
        val pending = ArrayDeque(listOf(id))
        while (pending.isNotEmpty()) {
            val node = pending.removeLast()
            if (seen.add(node)) children[node].orEmpty().forEach { pending.add(it.id) }
        }
        return seen
    }

    fun path(id: String?): String? = byId[id]?.let { p ->
        (ancestors(p.id) + p).joinToString(" / ") { it.title }
    }

    fun pickerRows(query: String, expanded: Set<String>): List<PlanRow> {
        val text = query.trim()
        return rows { text.isEmpty() && it.id !in expanded }
            .filter { text.isEmpty() || path(it.plan.id).orEmpty().contains(text, ignoreCase = true) }
    }
}

internal fun laneOf(plans: List<Plan>, lane: LaneId) =
    PlanLane(lane, planColumn(plans, lane.stage, lane.group))

internal fun PlanLane.themeChoices(exclude: Set<String>): PlanLane {
    val ids = plans.filter { it.isTheme && it.id !in exclude }.mapTo(hashSetOf(), Plan::id)
    return PlanLane(key, plans.filter { it.id in ids }.map {
        if (it.parentId == null || it.parentId in ids) it else it.copy(parentId = null)
    })
}

internal enum class DropKind { GAP, INTO, ROOT, PERIOD }
internal data class PlanDrop(val move: PlanMove, val kind: DropKind, val depth: Int = 0)

/** Header/blank preserves the path. The separate end strip is always an explicit root. */
internal fun PlanRowId.backgroundDrop(target: LaneId, root: Boolean): PlanDrop? {
    if (target.group != lane.group || (!root && target == lane)) return null
    return PlanDrop(
        PlanMove(id, lane.stage, target.stage, lane.group, keepPath = !root),
        if (root) DropKind.ROOT else DropKind.PERIOD,
    )
}

/**
 * A boundary can close several branches. At the left edge insert beside an ancestor,
 * farther right append to the still-open branch. Never split a visible subtree.
 */
internal fun PlanLane.rowDrop(
    source: PlanRowId,
    rows: List<PlanRow>,
    index: Int,
    fraction: Float,
    desiredDepth: Int,
): PlanDrop? {
    if (source.lane.group != key.group) return null
    val row = rows.getOrNull(index) ?: return null
    val move = PlanMove(source.id, source.lane.stage, key.stage, key.group)
    if (row.plan.isTheme && fraction in 0.25f..0.75f) {
        if (source.id == row.plan.id) return null
        return PlanDrop(move.copy(parentId = row.plan.id), DropKind.INTO, row.depth)
    }
    val gap = if (fraction < 0.5f) index else index + 1
    val next = rows.getOrNull(gap)
    val prev = rows.getOrNull(gap - 1)
    val minDepth = next?.depth ?: 0
    val depth = desiredDepth.coerceIn(minDepth, maxOf(minDepth, prev?.depth ?: 0))
    val before = next?.takeIf { it.depth == depth }?.plan
    val parent = when {
        depth == 0 -> null
        before != null -> before.parentId
        prev != null -> ancestors(prev.plan.id).getOrNull(depth - 1)?.id ?: return null
        else -> return null
    }
    if (parent != null && byId[parent]?.isTheme != true) return null
    if (parent == source.id || before?.id == source.id) return null
    return PlanDrop(move.copy(parentId = parent, beforeId = before?.id), DropKind.GAP, depth)
}
