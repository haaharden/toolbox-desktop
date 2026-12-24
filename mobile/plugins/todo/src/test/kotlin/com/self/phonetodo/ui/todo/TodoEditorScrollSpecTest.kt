package com.self.phonetodo.ui.todo

import androidx.compose.foundation.gestures.BringIntoViewSpec
import org.junit.Assert.assertEquals
import org.junit.Test

class TodoEditorScrollSpecTest {

    @Test
    fun passesThroughRawDistanceWhenSelectionIsCollapsed() {
        val maxStep = 78f
        assertEquals(-320f, clampSelectionBringIntoViewDistance(-320f, selectionActive = false, maxStepPx = maxStep), 0f)
        assertEquals(320f, clampSelectionBringIntoViewDistance(320f, selectionActive = false, maxStepPx = maxStep), 0f)
        assertEquals(-24f, clampSelectionBringIntoViewDistance(-24f, selectionActive = false, maxStepPx = maxStep), 0f)
        assertEquals(0f, clampSelectionBringIntoViewDistance(0f, selectionActive = false, maxStepPx = maxStep), 0f)
    }

    @Test
    fun clampsLargeUpwardAndDownwardDistancesDuringSelection() {
        val maxStep = 78f
        assertEquals(-78f, clampSelectionBringIntoViewDistance(-260f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(78f, clampSelectionBringIntoViewDistance(260f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(-78f, clampSelectionBringIntoViewDistance(-78f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(78f, clampSelectionBringIntoViewDistance(78f, selectionActive = true, maxStepPx = maxStep), 0f)
    }

    @Test
    fun preservesSmallStepsAndZeroBoundariesDuringSelection() {
        val maxStep = 78f
        assertEquals(-18.5f, clampSelectionBringIntoViewDistance(-18.5f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(18.5f, clampSelectionBringIntoViewDistance(18.5f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(0f, clampSelectionBringIntoViewDistance(0f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(0f, clampSelectionBringIntoViewDistance(-0f, selectionActive = true, maxStepPx = maxStep), 0f)
        assertEquals(0f, clampSelectionBringIntoViewDistance(-120f, selectionActive = true, maxStepPx = 0f), 0f)
        assertEquals(0f, clampSelectionBringIntoViewDistance(120f, selectionActive = true, maxStepPx = -10f), 0f)
    }

    @Test
    fun specDelegatesToParentAndSwitchesDynamicallyWithSelectionState() {
        val parent = object : BringIntoViewSpec {
            override fun calculateScrollDistance(offset: Float, size: Float, containerSize: Float): Float =
                when {
                    offset < 0f -> offset
                    offset + size > containerSize -> (offset + size) - containerSize
                    else -> 0f
                }
        }
        var active = false
        val spec = selectionAwareBringIntoViewSpec(
            delegate = parent,
            maxStepPx = 72f,
            isSelectionActive = { active },
        )

        // Non-selection state: exact parent delegation
        assertEquals(-200f, spec.calculateScrollDistance(offset = -200f, size = 40f, containerSize = 500f), 0f)
        assertEquals(180f, spec.calculateScrollDistance(offset = 640f, size = 40f, containerSize = 500f), 0f)
        assertEquals(0f, spec.calculateScrollDistance(offset = 100f, size = 40f, containerSize = 500f), 0f)

        // Selection state: clamps large jumps while keeping small steps and zero intact
        active = true
        assertEquals(-72f, spec.calculateScrollDistance(offset = -200f, size = 40f, containerSize = 500f), 0f)
        assertEquals(72f, spec.calculateScrollDistance(offset = 640f, size = 40f, containerSize = 500f), 0f)
        assertEquals(-35f, spec.calculateScrollDistance(offset = -35f, size = 40f, containerSize = 500f), 0f)
        assertEquals(0f, spec.calculateScrollDistance(offset = 100f, size = 40f, containerSize = 500f), 0f)
    }
}
