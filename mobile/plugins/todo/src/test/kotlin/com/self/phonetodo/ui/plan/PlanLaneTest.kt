package com.self.phonetodo.ui.plan

import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.planMoveCount
import com.self.phonetodo.model.Plan
import org.junit.Assert.*
import org.junit.Test

/** Fictional records only. Exercise the same drop and picker functions used by Compose. */
class PlanLaneTest {
    private val now = LaneId("now")
    private val later = now.opposite()
    private val plans = listOf(
        Plan("a", "Atlas", sortOrder = 0),
        Plan("b", "Ideas", parentId = "a", sortOrder = 1),
        Plan("c", "Sketch", parentId = "b", stage = "now", sortOrder = 2),
        Plan("d", "Beta", sortOrder = 3),
        Plan("e", "Ideas", parentId = "d", sortOrder = 4),
        Plan("f", "Future", parentId = "e", stage = "next"),
        Plan("x", "Private", planGroup = "personal"),
        Plan("y", "Secret", parentId = "x", stage = "now"),
    )
    private val column = laneOf(plans, now)
    private val rows = column.rows { false }
    private val source = PlanRowId(later, "f")

    @Test fun childCreationKeepsTheChosenColumnAndGroupSeparate() {
        val personal = later
        val parent = plans.single { it.id == "x" }
        val sub = newChild(personal, parent, theme = true)
        val item = newChild(personal, parent, theme = false)
        assertTrue(sub.isTheme)
        assertEquals("later", item.stage)
        assertEquals("x", sub.parentId)
        assertEquals(sub.parentId, item.parentId)
        assertEquals("personal", sub.planGroup)
        assertEquals(sub.planGroup, item.planGroup)
    }

    @Test fun gapAtBranchEndFollowsHorizontalIndentAndUsesMixedOrder() {
        val index = rows.indexOfFirst { it.plan.id == "c" }
        fun drop(depth: Int) = column.rowDrop(source, rows, index, .95f, depth)!!
        assertEquals(PlanMove("f", "later", "now", beforeId = "d"), drop(0).move)
        assertEquals("a", drop(1).move.parentId)
        assertEquals("b", drop(2).move.parentId)
        assertEquals(2, drop(20).depth)
        assertEquals(drop(0), column.rowDrop(source, rows, index + 1, .05f, 0))
        assertEquals(1, planMoveCount(plans, drop(0).move))
    }

    @Test fun titleAndEdgesResolveToDifferentPositions() {
        val first = column.rowDrop(source, rows, 0, .1f, 1)!!
        val middle = column.rowDrop(source, rows, 0, .5f, 1)!!
        val end = column.rowDrop(source, rows, 0, .9f, 0)!!
        assertEquals("a", first.move.beforeId)
        assertNull(first.move.parentId)
        assertEquals(DropKind.INTO, middle.kind)
        assertEquals("a", middle.move.parentId)
        assertEquals("a", end.move.parentId)
        assertEquals("b", end.move.beforeId)
        assertEquals(1, end.depth)
    }

    @Test fun emptyColumnPreservesPathUnlessRootWasRequested() {
        val item = PlanRowId(now, "c")
        val empty = plans.filterNot { it.id == "f" }
        assertTrue(laneOf(empty, later).plans.isEmpty())
        val keep = item.backgroundDrop(later, root = false)!!
        val top = item.backgroundDrop(later, root = true)!!
        assertTrue(keep.move.keepPath)
        assertFalse(top.move.keepPath)
        assertNull(top.move.parentId)
        assertEquals(1, planMoveCount(empty, keep.move))
        assertEquals(1, planMoveCount(empty, top.move))
        assertNull(item.backgroundDrop(now, root = false))
    }

    @Test fun invalidTargetsCannotBeApplied() {
        val item = PlanRowId(now, "a")
        assertNull(column.rowDrop(item, rows, 0, .5f, 0))
        val cycle = column.rowDrop(item, rows, 1, .5f, 1)!!
        assertEquals(0, planMoveCount(plans, cycle.move))
        val other = PlanRowId(now, "y")
        assertNotNull(column.rowDrop(other, rows, 0, .5f, 0))
        assertNotNull(other.backgroundDrop(later, root = false))
        assertNotNull(other.backgroundDrop(now, root = true))
    }

    @Test fun pickerExpandsOnlySelectedPathAndFindsDuplicateTitles() {
        val tree = column.themeChoices(emptySet())
        val path = tree.ancestors("b").map { it.id }.toSet()
        assertEquals(listOf("a", "b", "d", "x"), tree.pickerRows("", path).map { it.plan.id })
        val matches = tree.pickerRows("ideas", emptySet())
        assertEquals(listOf("Atlas / Ideas", "Beta / Ideas"), matches.map { tree.path(it.plan.id) })
        assertEquals("x", tree.pickerRows("Private", emptySet()).single().plan.id)
        assertEquals("Private", tree.path("x"))
        val excluded = column.themeChoices(column.branch("a"))
        assertNull(excluded.path("b"))
        assertTrue(tree.pickerRows("Atlas", emptySet()).isNotEmpty())
    }

    @Test fun collapseHidesChildrenWithoutChangingTheSourceBranch() {
        assertEquals(listOf("a", "d", "e", "x", "y"), column.rows { it.id == "a" }.map { it.plan.id })
        assertEquals(setOf("a", "b", "c"), column.branch("a"))
        assertEquals(listOf("d", "e", "f"), laneOf(plans, later).rows { false }.map { it.plan.id })
        assertEquals("next", plans.single { it.id == "f" }.stage)
    }

    @Test fun oneListIndexesBothPeriodsAndRejectsStaleMeasurements() {
        val long = plans + List(500) { Plan("n$it", "Title", stage = "now") }
        val first = laneOf(long, now)
        val last = laneOf(long, later)
        fun layout(fold: Boolean) = BoardList(mapOf(now to first.rows { fold && it.id == "a" }, later to last.rows { false }))
        val board = layout(false)
        val shared = board.indexOf(PlanRowId(later, "e"))
        assertTrue(shared > 500)
        assertEquals(1, board.cells.count { it.part == BoardPart.FOCUS })
        assertEquals(listOf(now, later), board.cells.filter { it.part == BoardPart.PERIOD }.map { it.lane })
        assertNull(layout(true).measured(shared, board.cells[shared].key))
        assertEquals(2, board.cells.count { it.row?.plan?.id == "e" })
        assertEquals(board.cells.size, board.cells.map { it.key }.toSet().size)
        assertTrue(edgeScroll(120f, 6f, 320, 500, 1f) < 0)
        assertTrue(edgeScroll(120f, 498f, 320, 500, 1f) > 0)
        assertEquals(0f, edgeScroll(-1f, 6f, 320, 500, 1f))
        assertEquals(0f, edgeScroll(120f, 501f, 320, 500, 1f))
    }
}
