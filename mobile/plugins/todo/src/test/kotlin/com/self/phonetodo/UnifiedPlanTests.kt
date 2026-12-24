package com.self.phonetodo

import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.*
import com.self.phonetodo.model.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class UnifiedPlanTests {
    @get:Rule val temp = TemporaryFolder()
    private val dir by lazy { temp.newFolder() }
    private val repo by lazy { TodoRepository(dir) }
    private val data get() = repo.data.value
    private fun seed(vararg plans: Plan) = repo.updateData { it.copy(plans = plans.toList()) }
    private fun row(id: String) = data.plans.single { it.id == id }
    private fun list(stage: String, parent: String? = null, plans: List<Plan> = data.plans) =
        planColumn(plans, stage).filter { it.parentId == parent }.map { it.id }

    @Test fun mixedTreeRetainsOneSourceAndDistinctNamesThroughMergeUndoAndRestart() {
        seed(
            Plan("root","Same",planGroup="company"), Plan("other","Same",planGroup="personal"),
            Plan("branch","Same",parentId="root",planGroup="personal"),
            Plan("work","A",stage="now",parentId="root"),
            Plan("home","B",stage="now",parentId="branch"),
            Plan("old","C",stage="next",parentId="branch"),
            Plan("otherItem","D",stage="later",parentId="other"),
        )
        val before = data
        val move = PlanMove("root","now","later",keepPath=true)
        assertEquals(2, planMoveCount(data.plans,move))
        val undo = repo.movePlan(move)!!
        assertEquals(listOf("other"),list("now"))
        val after = planColumn(data.plans,"later")
        assertEquals(7,after.size)
        assertEquals(7,after.map { it.id }.toSet().size)
        assertEquals(3,after.count { it.title == "Same" })
        assertEquals(setOf("home","old"),list("later","branch").toSet())
        assertEquals(personalPlanIds(before.plans),personalPlanIds(data.plans))
        val synced = SyncMerger.merge(before,data)
        assertEquals(after,planColumn(synced.plans,"later"))
        assertEquals(synced,SyncMerger.merge(data,synced))
        val reload = TodoRepository(dir)
        reload.updatePlan("home") { it.copy(note="retained") }
        assertTrue(reload.undoPlanMove(undo))
        val restored = TodoRepository(dir).data.value
        assertEquals("retained",restored.plans.single { it.id=="home" }.note)
        assertEquals(personalPlanIds(before.plans),personalPlanIds(restored.plans))
        for (period in listOf("now","later")) {
            fun paths(d: TodoData) = planColumn(d.plans,period).associate { it.id to it.parentId }
            assertEquals(paths(before),paths(SyncMerger.merge(synced,restored)))
        }
    }

    @Test fun globalOrderWithTiesSurvivesRepeatedInterleavingWithoutChangingOwnership() {
        seed(*(0..7).map { i -> Plan("$i","Node",stage=if(i%3==0) null else "now",
            sortOrder=0,planGroup=if(i%2==0) "personal" else "company",createdAt=10) }.toTypedArray())
        val start = data
        val expected = list("now").toMutableList()
        for (i in 0..19) {
            val id = expected.removeAt(7)
            val index = i%6
            val before = data
            val undo = repo.movePlan(PlanMove(id,"now","now",beforeId=expected[index]))!!
            expected.add(index,id)
            assertEquals(expected,list("now"))
            assertEquals(expected,list("now",plans=SyncMerger.merge(before,data).plans))
            assertEquals(expected,list("now",plans=TodoRepository(dir).data.value.plans))
            if (i==19) {
                assertTrue(repo.undoPlanMove(undo))
                assertEquals(list("now",plans=before.plans),list("now"))
            }
        }
        assertEquals(start.plans.map { it.planGroup },data.plans.map { it.planGroup })
    }

    @Test fun mixedParentChangesNeverExposeInheritedItemsAndUnsafeDestinationsAreAtomic() {
        seed(Plan("p","P",planGroup="personal"),Plan("w","W",planGroup="company"),
            Plan("item","Private",parentId="p",stage="now"), Plan("public","Visible",stage="now"))
        val before = data
        val denied = PlanMove("public","now","now",parentId="p")
        assertEquals(0,planMoveCount(data.plans,denied))
        assertNull(repo.movePlan(denied))
        assertEquals(before,data)
        val undo = repo.movePlan(PlanMove("item","now","now",parentId="w"))!!
        assertEquals("personal",row("item").planGroup)
        assertEquals("w",row("item").parentId)
        repo.updatePlan("item") { it.copy(title="Revised") }
        repo.togglePlanDone("item")
        val synced = SyncMerger.merge(before,data)
        assertTrue("item" in personalPlanIds(synced.plans))
        assertTrue(repo.undoPlanMove(undo))
        assertEquals("Revised",row("item").title)
        assertTrue(row("item").isCompleted())
        assertNotNull(repo.movePlan(PlanMove("w","now","now",parentId="p")))
        assertEquals("p",planColumn(data.plans,"now").single { it.id=="w" }.parentId)
        assertFalse("w" in personalPlanIds(data.plans))
    }

    @Test fun creationAndRelinkingKeepNewAndLegacyPrivateTodosPrivate() {
        val future = repo.addPlan("Future",themeStage="later",planGroup="personal")!!
        val sub = repo.addPlan("Branch",themeStage="later",parentId=future.id)!!
        val item = repo.addPlan("Task",stage="later",parentId=sub.id)!!
        assertEquals("personal",sub.planGroup)
        assertEquals("personal",item.planGroup)
        assertTrue(list("now").isEmpty())
        val regular = repo.addPlan("Free",stage="now")!!
        assertFalse(regular.id in personalPlanIds(data.plans))
        val linked = repo.addTodo("linked",planId=item.id)!!
        assertEquals(true,linked.hideable)
        assertEquals(true,repo.addSubtask(linked.id,"child")!!.hideable)
        repo.updateData { it.copy(todos=it.todos+listOf(Todo("old","old",planId=item.id),
            Todo("old2","old2",planId=item.id), Todo("parent","flag",hideable=true))) }
        val before = data
        repo.updateTodo("old") { it.copy(text="edit",planId=regular.id) }
        repo.linkTodoToPlan("old2",null)
        repo.batchLinkTodosToPlan(setOf(linked.id,"parent"),regular.id)
        val toggle = repo.toggleTodoDone("old")!!
        assertTrue(repo.undoTodoToggle(toggle))
        val synced = SyncMerger.merge(before,TodoRepository(dir).data.value)
        assertEquals(before.todos.map { it.id }.toSet(),personalTodoIds(synced))
        assertTrue(TodoVisibility(synced,true).visible.todos.isEmpty())
    }
}
