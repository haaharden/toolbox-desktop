package com.self.phonetodo

import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.applyPlanMove
import com.self.phonetodo.domain.planColumn
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.domain.preparePlanMove
import com.self.phonetodo.model.Plan
import java.io.File
import kotlinx.serialization.Serializable
import kotlinx.serialization.decodeFromString
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder
import org.junit.runner.RunWith
import org.junit.runners.Parameterized

@RunWith(Parameterized::class)
class PlanMoveCasesTest(private val case: Case) {
    @get:Rule val temp = TemporaryFolder()

    @Serializable
    data class Move(
        val id: String, val from: String, val to: String, val group: String,
        val keepPath: Boolean = false, val parentId: String? = null, val beforeId: String? = null,
    )

    @Serializable
    data class Case(
        val id: String, val plans: List<Plan>, val move: Move, val count: Int,
        val unchanged: List<String>, val editTitle: String? = null,
        val before: Map<String, Map<String, List<String>>>,
        val after: Map<String, Map<String, List<String>>>,
    ) {
        override fun toString() = id
    }

    companion object {
        @JvmStatic
        @Parameterized.Parameters(name = "{0}")
        fun cases(): List<Case> {
            val file = File("contract/golden/cases/plan-moves.json")
            val cases = Json.decodeFromString<List<Case>>(file.readText())
            require(cases.size >= 6)
            val ids = mutableSetOf<String>()
            for (case in cases) require(case.id.isNotBlank() && ids.add(case.id.trim())) { "Invalid case ID: ${case.id}" }
            return cases
        }
    }

    @Test fun moveReloadAndUndo() {
        val move = with(case.move) { PlanMove(id, from, to, group, keepPath, parentId, beforeId) }
        val original = case.plans
        var plans = original
        fun check(step: String, expected: Map<String, Map<String, List<String>>>) {
            for (stage in listOf("now", "later")) {
                val rows = planColumn(plans, stage, move.group)
                assertEquals("$step $stage", expected.getValue(stage), rows.groupBy({ it.parentId ?: "$" }, Plan::id))
            }
            assertEquals("$step records", original.map(Plan::id), plans.map(Plan::id))
            for (id in case.unchanged) {
                assertEquals("$step unchanged $id", original.single { it.id == id }, plans.single { it.id == id })
            }
        }

        check("initial", case.before)
        assertEquals("preview", case.count, planMoveCount(plans, move))
        if (case.count == 0) {
            val repo = TodoRepository(temp.newFolder())
            repo.updateData { it.copy(plans = original.toList()) }
            assertNull("reject", repo.movePlan(move))
            plans = repo.data.value.plans
            assertEquals("atomic rejection", original, plans)
            check("rejected", case.after)
            return
        }
        val undo = requireNotNull(preparePlanMove(plans, move)) { "move rejected" }
        assertEquals("move count", case.count, undo.count)
        plans = requireNotNull(applyPlanMove(plans, undo, now = 10)) { "move failed" }
        check("moved", case.after)
        val dir = temp.newFolder()
        TodoRepository(dir).updateData { it.copy(plans = plans) }
        plans = TodoRepository(dir).data.value.plans
        check("reloaded", case.after)
        case.editTitle?.let { title -> plans = plans.map { if (it.id == move.id) it.copy(title = title) else it } }
        plans = requireNotNull(applyPlanMove(plans, undo, reverse = true, now = 20)) { "undo failed" }
        check("undone", case.before)
        assertEquals("undo content and legacy stages", original.map {
            val title = if (it.id == move.id) case.editTitle ?: it.title else it.title
            title to it.stage
        }, plans.map { it.title to it.stage })
    }
}
