package com.self.phonetodo

import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.SyncMerger
import com.self.phonetodo.domain.TodoVisibility
import com.self.phonetodo.domain.planColumn
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.PlanPlacement
import com.self.phonetodo.model.PlanStatus
import com.self.phonetodo.model.TodoData
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.jsonObject
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class PlanMoveTests {
    @get:Rule val temp = TemporaryFolder()
    private val dir by lazy { temp.newFolder() }
    private val repo by lazy { TodoRepository(dir) }
    private val plans get() = repo.data.value.plans
    private fun row(id: String) = plans.single { it.id == id }
    private fun column(stage: String, group: String = "company") = planColumn(plans, stage, group)
    private fun ids(stage: String, parent: String? = null) =
        column(stage).filter { it.parentId == parent }.map(Plan::id)

    private fun seed(vararg data: Plan) {
        repo.updateData { it.copy(plans = data.toList()) }
    }

    private fun plan(
        id: String, parent: String? = null, stage: String? = null, order: Int? = null, group: String? = null,
    ) = Plan(id, id, parentId = parent, stage = stage, sortOrder = order, planGroup = group, createdAt = 1)

    private fun move(
        id: String, from: String = "now", to: String = "now", parent: String? = null,
        before: String? = null, keep: Boolean = false, group: String = "company",
    ) = PlanMove(id, from, to, group, keepPath = keep, parentId = parent, beforeId = before)

    private fun reject(request: PlanMove) {
        val before = plans
        assertEquals(request.toString(), 0, planMoveCount(plans, request))
        assertNull(repo.movePlan(request))
        assertEquals(before, plans)
    }

    @Test fun legacyRowsKeepTheirIdentityDraftsAndMixedOrder() {
        seed(
            plan("theme", order = 2), plan("sub", "theme").copy(pinned = true, weight = "secondary"),
            plan("next", "sub", "next"), plan("draft", "theme").copy(weight = "primary"),
            plan("item", stage = "now", order = 1).copy(done = true),
            plan("z", stage = "now").copy(createdAt = 2), plan("b"), plan("a", stage = "now"),
            plan("gone").copy(deletedAt = 4), plan("archive").copy(status = PlanStatus.ARCHIVED),
            plan("orphan", "gone", "now", Int.MAX_VALUE),
        )
        assertEquals(listOf("item", "theme", "orphan", "z", "a", "b"), ids("now"))
        assertEquals(listOf("sub"), ids("now", "theme"))
        assertEquals(listOf("theme"), ids("later"))
        assertEquals("next", column("later").single { it.id == "next" }.stage)
        assertNull(column("later").single { it.id == "sub" }.weight)
        assertEquals("secondary", row("sub").weight)
        assertEquals("gone", row("orphan").parentId)
        val json = repo.json.encodeToJsonElement(row("theme")).jsonObject
        assertTrue(setOf("nowPlacement", "laterPlacement", "movedAt", "contentAt").none { it in json })
        reject(move("draft", to = "later"))
        reject(move("archive"))
        reject(move("gone"))
    }

    @Test fun mixedReorderOnlyWritesOneColumnAndUndoKeepsConcurrentContent() {
        seed(
            plan("a", order = 1), plan("b", order = 2), plan("leaf", stage = "now"),
            plan("x", "a", "later"), plan("y", "b", "next"),
        )
        val undo = repo.movePlan(move("leaf", before = "b"))!!
        assertEquals(listOf("a", "leaf", "b"), ids("now"))
        assertEquals(listOf("a", "b"), ids("later"))
        assertEquals(1, row("a").sortOrder)
        assertEquals(2, row("b").sortOrder)
        assertNull(row("a").laterPlacement)
        assertEquals(1L, row("leaf").contentAt)
        repo.setPlanNote("leaf", "edited after drag")
        repo.togglePlanDone("leaf")
        repo.updatePlan("b") { it.copy(title = "renamed", pinned = true) }
        assertTrue(repo.undoPlanMove(undo))
        assertFalse(repo.undoPlanMove(undo))
        assertEquals(listOf("a", "b", "leaf"), ids("now"))
        assertEquals("edited after drag", row("leaf").note)
        assertTrue(row("leaf").done)
        assertEquals("renamed", row("b").title)
        assertTrue(row("b").pinned)
        assertEquals(plans, TodoRepository(dir).data.value.plans)
    }

    @Test fun nestedThemesCanChangeDepthWithoutMovingTheOtherColumn() {
        seed(plan("a"), plan("b"), plan("c", "a"), plan("d", "c"), plan("e", "d", "now"), plan("f", "d", "next"))
        val request = move("c", parent = "b")
        assertEquals(1, planMoveCount(plans, request))
        assertNotNull(repo.movePlan(request))
        assertEquals(listOf("c"), ids("now", "b"))
        assertEquals(listOf("c"), ids("later", "a"))
        assertEquals("a", row("c").parentId)
        assertEquals(listOf("e"), ids("now", "d"))
        assertNotNull(repo.movePlan(move("c")))
        assertTrue("c" in ids("now"))
        assertNotNull(repo.movePlan(move("a", parent = "d")))
        assertEquals(listOf("a"), ids("now", "d").filter { it == "a" })
        assertEquals(listOf("a"), ids("later"))
        reject(move("c", parent = "a"))
        reject(move("c", parent = "c"))
        reject(move("c", before = "c"))
        reject(move("e", parent = "f"))
        reject(move("a", parent = "e"))
        reject(move("a", parent = "b", before = "e"))
        reject(move("c", keep = true))
        reject(move("c", to = "later", parent = "a", keep = true))
        reject(move("c", to = "next"))
        reject(move("c", before = "missing"))
        reject(move("c", to = "later", parent = "d"))
        reject(move("c", to = "later", parent = "a"))
    }

    @Test fun keepPathCopiesOnlyMissingLinksAndExplicitRootDetaches() {
        seed(plan("a"), plan("b"), plan("c", "a"), plan("d", "c"), plan("leaf", "d", "now"))
        assertNotNull(repo.movePlan(move("c", parent = "b")))
        assertTrue(column("later").isEmpty())
        val toFuture = move("leaf", to = "later", keep = true)
        assertNotNull(repo.movePlan(toFuture))
        assertEquals(listOf("b"), ids("later"))
        assertEquals(listOf("c"), ids("later", "b"))
        assertEquals(listOf("d"), ids("later", "c"))
        assertEquals(listOf("leaf"), ids("later", "d"))
        assertEquals("a", row("c").parentId)
        assertEquals(false, row("c").laterPlacement?.active)
        val undo = repo.movePlan(move("leaf", from = "later", before = "a"))!!
        assertTrue(column("later").isEmpty())
        assertNull(row("leaf").parentId)
        assertEquals("leaf", ids("now").first())
        val restarted = TodoRepository(dir)
        assertTrue(restarted.undoPlanMove(undo))
        assertEquals("d", restarted.data.value.plans.single { it.id == "leaf" }.parentId)
        assertEquals("later", restarted.data.value.plans.single { it.id == "leaf" }.stage)
    }

    @Test fun emptyFutureThemeIsIndependentAndAcceptsWholeBranchInBothDirections() {
        val top = repo.addPlan("future", themeStage = "later", planGroup = "personal")!!
        val sub = repo.addPlan("empty", parentId = top.id, themeStage = "later")!!
        assertEquals(false, sub.nowPlacement?.active)
        assertEquals(true, sub.laterPlacement?.active)
        assertTrue(column("now", "personal").isEmpty())
        assertTrue(column("later").isEmpty())
        val request = move(top.id, from = "later", keep = true, group = "personal")
        assertEquals(1, planMoveCount(plans, request))
        assertNotNull(repo.movePlan(request))
        assertTrue(column("later", "personal").isEmpty())
        assertEquals(2, column("now", "personal").size)
        repo.addPlan("deep", parentId = sub.id, stage = "now")
        val back = move(top.id, to = "later", keep = true, group = "personal")
        assertNotNull(repo.movePlan(back))
        assertTrue(column("now", "personal").isEmpty())
        assertEquals(3, column("later", "personal").size)
        assertEquals(plans, TodoRepository(dir).data.value.plans)
    }

    @Test fun sameIdentityMergesOnlyTheSourceBranchAndRetainsDestinationOrder() {
        seed(
            plan("a"), plan("b"), plan("c", "a"), plan("d", "c"),
            plan("other").copy(title = "c", nowPlacement = PlanPlacement(active = false, updatedAt = 2),
                laterPlacement = PlanPlacement(updatedAt = 2)),
            plan("x", "c", "now"), plan("y", "d", "now"), plan("z", "d", "now"),
            plan("old", "c", "later"), plan("older", "d", "next"), plan("keep", "b", "now"),
        )
        assertNotNull(repo.movePlan(move("b", to = "later", keep = true)))
        assertNotNull(repo.movePlan(move("c", "later", "later", parent = "b")))
        assertNotNull(repo.movePlan(move("d", "later", "later", parent = "other")))
        val positions = listOf(row("c").laterPlacement, row("d").laterPlacement)
        val before = plans
        val request = move("a", to = "later", keep = true)
        assertEquals(3, planMoveCount(plans, request))
        val undo = repo.movePlan(request)!!
        assertTrue(column("now").isEmpty())
        assertEquals(before.map(Plan::id), plans.map(Plan::id))
        assertEquals(positions, listOf(row("c").laterPlacement, row("d").laterPlacement))
        assertEquals(listOf("c"), ids("later", "b").filter { it == "c" })
        assertEquals(listOf("d"), ids("later", "other"))
        assertEquals(setOf("old", "x"), ids("later", "c").toSet())
        assertEquals(setOf("older", "y", "z"), ids("later", "d").toSet())
        assertEquals("next", row("older").stage)
        assertTrue(repo.undoPlanMove(undo))
        assertEquals(listOf("a"), ids("now"))
        assertEquals(listOf("older"), ids("later", "d"))
        assertEquals("later", row("keep").stage)
    }

    @Test fun explicitTargetReparentsTheRootOfASharedBranch() {
        seed(plan("a"), plan("b"), plan("c", "a"), plan("x", "c", "now"), plan("y", "c", "later"), plan("z", "b", "later"))
        assertNotNull(repo.movePlan(move("c", to = "later", parent = "b", before = "z")))
        assertEquals(listOf("c", "z"), ids("later", "b"))
        assertEquals(setOf("x", "y"), ids("later", "c").toSet())
        assertEquals("a", row("c").parentId)
        assertEquals(listOf("a", "b"), ids("now"))
        assertNotNull(repo.movePlan(move("c", from = "later", before = "b")))
        assertEquals(listOf("a", "c", "b"), ids("now"))
        assertEquals(setOf("x", "y"), ids("now", "c").toSet())
    }

    @Test fun inheritedPrivateItemStaysPrivateAndHiddenBranchesNeverEnterMoveOrUndo() {
        seed(
            plan("work"), plan("home", "work", group = "personal"),
            plan("private", "home", "now"), plan("visible", "work", "now"),
            plan("other", group = "personal"),
        )
        assertNull(column("now", "personal").single { it.id == "home" }.parentId)
        reject(move("work", parent = "home"))
        reject(move("home", group = "personal", parent = "work"))
        reject(move("visible", before = "other"))
        reject(move("private", to = "later"))
        reject(move("private", group = "personal", parent = "work"))
        val request = move("work", to = "later", keep = true)
        assertEquals(1, planMoveCount(plans, request))
        val hidden = row("private")
        val undoWork = repo.movePlan(request)!!
        assertEquals(hidden, row("private"))
        assertEquals(listOf("home", "other"), column("now", "personal").filter { it.parentId == null }.map(Plan::id))
        val undoLife = repo.movePlan(move("private", to = "later", group = "personal"))!!
        assertEquals("personal", row("private").planGroup)
        assertNull(row("private").parentId)
        val work = TodoVisibility(repo.data.value, folded = true).visible.plans
        val life = TodoVisibility(repo.data.value, folded = false, lifeOnly = true).visible.plans
        assertEquals(setOf("work", "visible"), work.map(Plan::id).toSet())
        assertEquals(setOf("home", "private", "other"), life.map(Plan::id).toSet())
        assertEquals(listOf("private"), planColumn(life, "later", "personal").map(Plan::id))
        assertTrue(repo.undoPlanMove(undoWork))
        assertEquals("later", row("private").stage)
        assertTrue(repo.undoPlanMove(undoLife))
        assertEquals("home", row("private").parentId)
        repo.updatePlan("private") { it.copy(parentId = "work") }
        assertEquals("work", row("private").parentId)
        assertEquals("personal", row("private").planGroup)
        repo.updatePlan("private") { it.copy(parentId = null) }
        assertEquals("personal", row("private").planGroup)
    }

    @Test fun completionRespectsTheMovedPathAndDoesNotRevealOrToggleAnotherGroup() {
        seed(
            plan("a"), plan("b"), plan("branch", "a"), plan("leaf", "branch", "now"),
            plan("personal", "b", "now", group = "personal"),
        )
        assertNotNull(repo.movePlan(move("branch", parent = "b")))
        repo.togglePlanDone("leaf")
        assertTrue(row("b").isCompleted())
        assertFalse(row("a").isCompleted())
        assertFalse(row("personal").isCompleted())
        repo.togglePlanDone("b")
        assertNull(repo.togglePlanDone("personal")!!.autoCompletedParentTitle)
        assertFalse(row("b").isCompleted())
        repo.togglePlanDone("personal")
        repo.togglePlanDone("b")
        assertFalse(row("personal").isCompleted())
    }

    @Test fun removingAThemeProtectsInheritedPrivacyAndBothIndependentPaths() {
        seed(
            plan("top", group = "personal"), plan("other", group = "personal"), plan("branch", "top"),
            plan("child", "branch"), plan("now", "branch", "now"), plan("next", "branch", "next"),
        )
        assertNotNull(repo.movePlan(move("branch", parent = "other", group = "personal")))
        repo.deletePlan("branch", preserveChildren = true)
        assertEquals("other", row("now").parentId)
        assertEquals("top", row("next").parentId)
        assertEquals("other", row("child").nowPlacement?.parentId)
        assertEquals("top", row("child").parentId)
        assertNotNull(row("now").movedAt)
        repo.deletePlan("top", protectedIds = setOf("child", "next"))
        assertTrue(column("now").isEmpty())
        assertTrue(column("later").isEmpty())
        assertEquals("personal", row("next").planGroup)
        assertEquals("personal", row("child").planGroup)
        assertEquals("other", row("child").nowPlacement?.parentId)
    }

    @Test fun staleUndosAndNoOpsAreRejectedAtomically() {
        seed(plan("a"), plan("b"), plan("child", "a"), plan("leaf", "child", "now"))
        reject(move("a", before = "b"))
        reject(move("b"))
        val undo = repo.movePlan(move("child", parent = "b"))!!
        assertNotNull(repo.movePlan(move("a", parent = "child")))
        assertFalse(repo.undoPlanMove(undo)) // would create a cycle
        val detached = repo.movePlan(move("leaf"))!!
        assertNotNull(repo.movePlan(move("leaf", parent = "b")))
        assertFalse(repo.undoPlanMove(detached))
        assertEquals("b", row("leaf").parentId)
        val branch = repo.movePlan(move("b", to = "later", keep = true))!!
        repo.updatePlan("leaf") { it.copy(planGroup = "personal") }
        val changed = plans
        assertFalse(repo.undoPlanMove(branch))
        assertEquals(changed, plans)
    }

    @Test fun directEditorMovesAndContentEditsAdvanceDifferentClocks() {
        seed(plan("a"), plan("leaf", stage = "now"))
        repo.updatePlan("leaf") { it.copy(parentId = "a", stage = "next") }
        val moved = row("leaf")
        assertEquals(moved.updatedAt, moved.movedAt)
        assertEquals(1L, moved.contentAt)
        repo.setPlanNote("leaf", "recorded")
        val edited = row("leaf")
        assertTrue(edited.updatedAt > moved.updatedAt)
        assertNotNull(repo.movePlan(move("leaf", from = "later", keep = true)))
        assertEquals(edited.updatedAt, row("leaf").contentAt)
        repo.updatePlan("leaf") { it.copy(note = "revised", stage = "later") }
        val both = row("leaf")
        assertEquals(both.updatedAt, both.contentAt)
        assertEquals(both.movedAt, both.updatedAt)
        val legacy = plan("leaf", stage = "now").copy(updatedAt = 3, note = "offline")
        assertEquals("revised", merge(both, legacy).note)
    }

    private fun merge(first: Plan, second: Plan): Plan {
        fun apply(a: Plan, b: Plan) = SyncMerger.merge(
            TodoData(plans = listOf(a)), TodoData(plans = listOf(b)), nowMs = 100,
        ).plans.single()
        return apply(first, second).also { assertEquals(it, apply(second, first)) }
    }

    @Test fun concurrentTitleAndTwoPlacementsMergeIndependently() {
        val base = plan("a", "legacy", order = 5)
        val left = base.copy(
            nowPlacement = PlanPlacement("x", 1, updatedAt = 45),
            laterPlacement = PlanPlacement("stale", 3, updatedAt = 10),
            updatedAt = 45, contentAt = 1,
        )
        val right = base.copy(
            nowPlacement = PlanPlacement("old", 3, updatedAt = 21),
            laterPlacement = PlanPlacement(null, 42, updatedAt = 37),
            updatedAt = 37, contentAt = 2,
        )
        val title = base.copy(updatedAt = 30, title = "renamed", pinned = true)
        val result = merge(merge(left, title), right)
        assertEquals(merge(left, merge(title, right)), result)
        assertEquals(left.nowPlacement, result.nowPlacement)
        assertEquals(right.laterPlacement, result.laterPlacement)
        assertEquals(45L, result.updatedAt)
        assertEquals(30L, result.contentAt)
        assertEquals("renamed", result.title)
        assertEquals("legacy", result.parentId)
        assertEquals(5, result.sortOrder)
        assertTrue(result.pinned)
        assertEquals(result, merge(left, result))
        val equalClock = right.copy(nowPlacement = PlanPlacement("z", 1, updatedAt = 45), updatedAt = 45)
        assertEquals("z", merge(left, equalClock).nowPlacement?.parentId)
    }

    @Test fun itemMoveWinsLocationWhileConcurrentEditOrDeletionWinsContent() {
        val base = plan("x", "a", "now", 1)
        val moved = base.copy(parentId = null, stage = "later", sortOrder = null, updatedAt = 55, movedAt = 55, contentAt = 1)
        val edited = base.copy(title = "edited", done = true, updatedAt = 32)
        val result = merge(moved, edited)
        assertEquals("edited", result.title)
        assertTrue(result.done)
        assertEquals("later", result.stage)
        assertNull(result.parentId)
        assertNull(result.sortOrder)
        assertEquals(55L, result.movedAt)
        assertEquals(32L, result.contentAt)
        val newer = edited.copy(updatedAt = 77, note = "after move")
        assertEquals("later", merge(moved, newer).stage)
        assertEquals(77L, merge(moved, newer).contentAt)
        val deleted = base.copy(deletedAt = 44, updatedAt = 44)
        assertEquals(44L, merge(moved, deleted).deletedAt)
        val equalClock = moved.copy(note = "zz", parentId = "a", stage = "now", sortOrder = 2)
        assertNull(merge(moved, equalClock).parentId)
        assertNull(merge(moved, equalClock.copy(parentId = null)).sortOrder)
        assertEquals(edited, merge(base, edited))
    }

    @Test fun projectionsBreakMergedCyclesDeterministicallyAndSupportDeepTrees() {
        val a = plan("a").copy(nowPlacement = PlanPlacement(parentId = "b", updatedAt = 3))
        val b = plan("b").copy(nowPlacement = PlanPlacement(parentId = "a", updatedAt = 3))
        val left = planColumn(listOf(a, b), "now", "company")
        assertEquals(left, planColumn(listOf(b, a), "now", "company"))
        assertNull(left.first().parentId)
        assertEquals("a", left.last().parentId)
        val deep = (0..1500).map { i -> plan("t$i", if (i == 0) null else "t${i - 1}") } +
            plan("deep", "t1500", "next")
        assertEquals(deep.size, planColumn(deep, "later", "company").size)
        assertEquals(1, planMoveCount(deep, move("t0", from = "later", keep = true)))
    }
}
