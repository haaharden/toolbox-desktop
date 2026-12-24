package com.self.phonetodo.domain

import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.TodoData

private fun <T> branchIds(rows: List<T>, id: (T) -> String, parent: (T) -> String?, match: (T) -> Boolean): Set<String> {
    val children = rows.groupBy(parent, id)
    val ids = rows.filter(match).mapTo(mutableSetOf(), id)
    val queue = ArrayDeque(ids)
    while (queue.isNotEmpty()) {
        for (child in children[queue.removeFirst()].orEmpty()) if (ids.add(child)) queue.addLast(child)
    }
    return ids
}

internal fun personalPlanIds(plans: List<Plan>) =
    branchIds(plans, Plan::id, Plan::parentId) { it.planGroup == "personal" }

// Only for preserving desktop privacy on writes. The phone displays the complete document.
internal fun personalTodoIds(data: TodoData, personal: Set<String> = personalPlanIds(data.plans)) =
    branchIds(data.todos, { it.id }, { it.parentId }) { it.hideable == true || it.planId in personal }
