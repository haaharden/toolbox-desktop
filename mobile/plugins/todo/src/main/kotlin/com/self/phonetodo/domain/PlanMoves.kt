package com.self.phonetodo.domain

import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.PlanPlacement
import com.self.phonetodo.model.PlanStatus

data class PlanMove(
    val id: String,
    val from: String,
    val to: String,
    // Scoped requests are kept for v0.1.25 parity checks. Mobile always uses the whole period.
    val group: String? = null,
    val keepPath: Boolean = false,
    val parentId: String? = null,
    val beforeId: String? = null,
)

// A null column denotes the single, shared location of an item. A theme has two independent slots.
internal data class PlanSlot(val id: String, val column: String?)
internal data class PlanPosition(
    val parentId: String?,
    val sortOrder: Int?,
    val active: Boolean = true,
    val stage: String? = null,
)

/** Intentionally holds no titles, notes, or other editable fields. */
class PlanMoveUndo internal constructor(
    internal val group: String?,
    internal val personal: Set<String>,
    internal val previous: Map<PlanSlot, PlanPosition>,
    internal val applied: Map<PlanSlot, PlanPosition>,
    internal val count: Int,
)

private fun String.isColumn() = this == "now" || this == "later"
internal fun String.planPeriod() = if (this == "next") "later" else this

private fun Plan.position(column: String?): PlanPosition {
    if (column == null) return PlanPosition(parentId, sortOrder, stage = stage)
    val placement = if (column == "now") nowPlacement else laterPlacement
    val legacyOrder = sortOrder ?: if (column == "now" && parentId == null && pinned) -1 else null
    return if (placement == null) PlanPosition(parentId, legacyOrder, active = column == "now")
    else PlanPosition(placement.parentId, placement.sortOrder, placement.active)
}

private val columnOrder = compareBy<Plan, Int?>(nullsLast()) { it.sortOrder }
    .thenByDescending(Plan::createdAt).thenBy(Plan::id)

/** Visibility and inheritance always come from the original records, before any column projection. */
private class PlanColumns(plans: List<Plan>, val group: String?) {
    val personal = personalPlanIds(plans)
    val rows = plans.filter {
        it.deletedAt == null && it.status != PlanStatus.ARCHIVED &&
            (group == null || (if (it.id in personal) "personal" else "company") == group)
    }.associateBy(Plan::id)
    private val parentIds = rows.values.mapNotNullTo(mutableSetOf(), Plan::parentId)
    // Older editors also emitted pinned or populated subthemes with a residual weight.
    private val themes = rows.values.filter {
        it.stage == null && (it.weight == null || it.nowPlacement != null || it.laterPlacement != null ||
            (it.parentId != null && (it.pinned || it.id in parentIds)))
    }.mapTo(mutableSetOf(), Plan::id)

    fun project(column: String): List<Plan> {
        if (!column.isColumn()) return emptyList()
        val projected = mutableMapOf<String, Plan>()
        val visible = mutableSetOf<String>()
        for (row in rows.values) {
            if (row.id in themes) {
                val place = row.position(column)
                projected[row.id] = row.copy(
                    parentId = place.parentId?.takeIf { it in themes }, sortOrder = place.sortOrder, weight = null,
                )
                if (place.active) visible.add(row.id)
            } else if (row.stage?.planPeriod() == column) {
                projected[row.id] = row.copy(parentId = row.parentId?.takeIf { it in themes })
                visible.add(row.id)
            }
        }
        // Walk upward iteratively. A damaged or concurrently cyclic path must still have a reachable root.
        val visited = mutableSetOf<String>()
        for (start in visible) {
            if (start in visited) continue
            val path = linkedSetOf<String>()
            var id: String? = start
            while (id != null && id !in visited) {
                if (!path.add(id)) {
                    val root = path.dropWhile { it != id }.min()
                    projected[root] = projected.getValue(root).copy(parentId = null)
                    break
                }
                id = projected.getValue(id).parentId
            }
            visited.addAll(path)
        }
        return visited.map(projected::getValue).sortedWith(columnOrder)
    }

    /** Validate the combined paths, including existing branches in a different order in the other column. */
    fun valid(changes: Map<PlanSlot, PlanPosition>): Boolean {
        val checked = mutableSetOf<PlanSlot>()
        for ((slot, place) in changes) {
            if (slot.id !in rows || (slot.id in themes) != (slot.column != null)) return false
            val column = slot.column ?: place.stage?.planPeriod() ?: return false
            var parent = place.parentId
            // A theme moves in its period slot. An item moves its actual parentId, which
            // also controls desktop privacy. No v6 field can opt out of a private parent.
            if (slot.column == null && parent != rows.getValue(slot.id).parentId &&
                parent in personal && slot.id !in personal) return false
            if (parent != null && parent !in themes && parent != rows.getValue(slot.id).position(slot.column).parentId) {
                return false
            }
            val path = mutableSetOf<PlanSlot>()
            while (parent in themes) {
                val key = PlanSlot(parent!!, column)
                if (key in checked) break
                if (!path.add(key)) return false
                parent = (changes[key] ?: rows.getValue(parent).position(column)).parentId
            }
            checked.addAll(path)
        }
        return true
    }

    fun resolve(move: PlanMove): PlanMoveUndo? {
        val cross = move.from != move.to
        if (!move.from.isColumn() || !move.to.isColumn()) return null
        if (move.keepPath && (!cross || move.parentId != null || move.beforeId != null)) return null
        val source = project(move.from).associateBy(Plan::id)
        val root = source[move.id] ?: return null
        val target = if (cross) project(move.to).associateBy(Plan::id) else source
        if (move.parentId != null && (move.parentId !in target || move.parentId !in themes)) return null
        if (move.beforeId != null && (move.beforeId == root.id || move.beforeId !in target ||
                target.getValue(move.beforeId).parentId != move.parentId)) return null

        val children = source.values.groupBy(Plan::parentId)
        val branch = mutableListOf(root)
        var index = 0
        while (index < branch.size) branch.addAll(children[branch[index++].id].orEmpty())
        if (branch.any { it.id == move.parentId || it.id == move.beforeId }) return null

        val changes = mutableMapOf<PlanSlot, PlanPosition>()
        fun put(id: String, column: String, place: PlanPosition) {
            val slot = PlanSlot(id, column.takeIf { id in themes })
            if (place != rows.getValue(id).position(slot.column)) changes[slot] = place
            else changes.remove(slot)
        }
        fun targetPosition(row: Plan): PlanPosition {
            return rows.getValue(row.id).position(move.to.takeIf { row.id in themes })
        }

        if (cross) {
            for (node in branch) {
                if (node.id in themes) {
                    val original = rows.getValue(node.id)
                    put(node.id, move.from, original.position(move.from).copy(active = false))
                    val destination = if (node.id in target) original.position(move.to).copy(active = true)
                        else PlanPosition(node.parentId, node.sortOrder)
                    put(node.id, move.to, destination)
                } else {
                    val parent = if (node.id == root.id && move.keepPath) rows.getValue(node.id).parentId else node.parentId
                    put(node.id, move.to, PlanPosition(parent, node.sortOrder, stage = move.to))
                }
            }
            if (move.keepPath && root.id !in target) {
                // Missing ancestors are implicit. They disappear again when the last child leaves.
                var ancestor = root.parentId
                while (ancestor != null && ancestor !in target) {
                    val row = source.getValue(ancestor)
                    put(row.id, move.to, PlanPosition(row.parentId, row.sortOrder, active = false))
                    ancestor = row.parentId
                }
            }
        }

        if (!move.keepPath) {
            val siblings = target.values.filter { it.parentId == move.parentId }.toMutableList()
            val oldIndex = siblings.indexOfFirst { it.id == root.id }
            if (oldIndex >= 0) siblings.removeAt(oldIndex)
            val insert = if (move.beforeId == null) siblings.size else siblings.indexOfFirst { it.id == move.beforeId }
            if (oldIndex == insert && !cross) return null
            if (oldIndex != insert) {
                val order = insertionOrder(siblings, insert)
                siblings.add(insert, root)
                for ((i, row) in siblings.withIndex()) {
                    if (i != insert && order != null) continue
                    val place = if (i != insert) targetPosition(row)
                        else PlanPosition(move.parentId, order, stage = if (cross && root.id !in themes) move.to else root.stage)
                    put(row.id, move.to, place.copy(sortOrder = order ?: i * 1024))
                }
            }
        }
        if (changes.isEmpty() || !valid(changes)) return null
        return PlanMoveUndo(
            group, changes.keys.mapNotNullTo(mutableSetOf()) { it.id.takeIf(personal::contains) },
            changes.keys.associateWith { rows.getValue(it.id).position(it.column) }, changes,
            branch.count { it.stage != null }.coerceAtLeast(1),
        )
    }
}

// When there is a gap, change only the dragged row. Tied, absent or exhausted keys require renumbering.
private fun insertionOrder(siblings: List<Plan>, index: Int): Int? {
    val low = if (index == 0) Int.MIN_VALUE - 1L else (siblings[index - 1].sortOrder ?: Int.MAX_VALUE).toLong()
    val high = if (index == siblings.size) Int.MAX_VALUE + 1L else (siblings[index].sortOrder ?: Int.MAX_VALUE).toLong()
    return if (high - low > 1) ((low + high) shr 1).toInt() else null
}

fun planColumn(plans: List<Plan>, stage: String, group: String? = null): List<Plan> = PlanColumns(plans, group).project(stage)

fun planMoveCount(plans: List<Plan>, move: PlanMove): Int = preparePlanMove(plans, move)?.count ?: 0

internal fun preparePlanMove(plans: List<Plan>, move: PlanMove) = PlanColumns(plans, move.group).resolve(move)

internal fun applyPlanMove(
    plans: List<Plan>, undo: PlanMoveUndo, reverse: Boolean = false, now: Long = System.currentTimeMillis(),
): List<Plan>? {
    val positions = if (reverse) undo.previous else undo.applied
    if (reverse) {
        val columns = PlanColumns(plans, undo.group)
        if (!columns.valid(positions) || undo.applied.any { (key, value) ->
                (key.id in columns.personal) != (key.id in undo.personal) ||
                    columns.rows[key.id]?.position(key.column) != value
            }) return null
    }
    val byId = positions.entries.groupBy { it.key.id }
    return plans.map { plan ->
        val updates = byId[plan.id] ?: return@map plan
        val stamp = monotonicTs(now, plan.effectiveTs())
        var edited = plan.copy(updatedAt = stamp, contentAt = plan.contentTs())
        for ((key, place) in updates) {
            val placement = PlanPlacement(place.parentId, place.sortOrder, place.active, stamp)
            edited = when (key.column) {
                "now" -> edited.copy(nowPlacement = placement)
                "later" -> edited.copy(laterPlacement = placement)
                else -> {
                    // Only the actual item being detached may need an explicit marker. The
                    // other rows can include unrelated siblings with either privacy identity.
                    val detach = plan.id in undo.personal && place.parentId != plan.parentId
                    edited.copy(
                        parentId = place.parentId, stage = place.stage, sortOrder = place.sortOrder, movedAt = stamp,
                        planGroup = if (detach) "personal" else plan.planGroup,
                        contentAt = if (detach && plan.planGroup == "company") stamp else edited.contentAt,
                    )
                }
            }
        }
        edited
    }
}
