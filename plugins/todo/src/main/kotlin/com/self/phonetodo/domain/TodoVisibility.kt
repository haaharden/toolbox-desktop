package com.self.phonetodo.domain

import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.RewardData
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

// Never persist this projection. The repository and cloud adapters retain all rows.
internal class TodoVisibility(data: TodoData, folded: Boolean, lifeOnly: Boolean = false) {
    constructor(data: TodoData, settings: com.self.phonetodo.model.AppSettings) :
        this(data, settings.tasksFolded, settings.lifeOnly && !settings.tasksFolded)

    private val work = folded
    private val restricted = folded || lifeOnly
    private val personal = if (restricted) personalPlanIds(data.plans) else emptySet()
    private val privateTodos = if (!restricted) emptySet() else branchIds(data.todos, { it.id }, { it.parentId }) {
        it.hideable == true || it.planId in personal
    }
    val plans = if (lifeOnly) data.plans.map { it.id }.toSet() - personal else personal
    val todos = if (lifeOnly) data.todos.map { it.id }.toSet() - privateTodos else privateTodos
    val habits = if (!restricted) emptySet() else data.habits.filter {
        (it.planId == null || it.planId in personal) != lifeOnly
    }.mapTo(mutableSetOf()) { it.id }
    val visible = if (!restricted) data else {
        val rows = data.todos.filterNot { it.id in todos }
        val ids = rows.mapTo(mutableSetOf()) { it.id }
        data.copy(
            plans = data.plans.filterNot { it.id in plans },
            todos = rows,
            completions = data.completions.filter { it.todoId in ids },
            habits = data.habits.filterNot { it.id in habits },
            categories = emptyList(), memos = emptyList(),
            stageFocus = if (work) com.self.phonetodo.model.StageFocus() else data.stageFocus.copy(guardrails = emptyList()),
        )
    }

    fun rewards(data: RewardData): RewardData {
        if (work) return RewardData()
        if (!restricted) return data
        // Keep manual scoring. Completion details can contain a task or plan title.
        val sources = buildSet {
            visible.todos.forEach { add("todo:${it.id}:") }
            visible.plans.forEach { add("plan:${it.id}:") }
            visible.habits.forEach { add("habit:${it.id}:") }
        }
        val hiddenRules = data.rules.filter { it.planId in plans || it.habitId in habits }.mapTo(mutableSetOf()) { it.id }
        return data.copy(
            rules = data.rules.filterNot { it.id in hiddenRules },
            ledger = data.ledger.filter { entry ->
                val key = entry.sourceKey.orEmpty()
                val linked = key.startsWith("todo:") || key.startsWith("plan:") || key.startsWith("habit:")
                entry.ruleId !in hiddenRules && (!linked || key.indices.any { key[it] == ':' && key.substring(0, it + 1) in sources })
            }
        )
    }
}
