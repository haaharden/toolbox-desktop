package com.self.phonetodo.coordinators

import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.PlanMove
import com.self.phonetodo.domain.PlanMoveUndo
import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.PlanMilestone

class PlanCoordinator(
    private val todoRepository: TodoRepository,
) : PlanActions {
    override fun togglePlanDone(planId: String) {
        todoRepository.togglePlanDone(planId)
    }

    override fun movePlan(move: PlanMove): PlanMoveUndo? = todoRepository.movePlan(move)

    override fun undoPlanMove(undo: PlanMoveUndo): Boolean = todoRepository.undoPlanMove(undo)

    override fun updatePeriodFocus(stage: String, text: String) {
        todoRepository.updatePeriodFocus(stage, text)
    }

    override fun updatePlan(planId: String, transform: (Plan) -> Plan) {
        todoRepository.updatePlan(planId, transform)
    }

    override fun deletePlan(planId: String, preserveChildren: Boolean) {
        todoRepository.deletePlan(planId, preserveChildren = preserveChildren)
    }

    override fun addPlan(title: String, parentId: String?, stage: String?, weight: String?) {
        todoRepository.addPlan(title = title, parentId = parentId, stage = stage, weight = weight)
    }

    fun addPlanDetailed(
        title: String,
        note: String,
        parentId: String?,
        color: String,
        pinned: Boolean,
        rewardPoints: Int,
        milestones: List<PlanMilestone>,
        stage: String?,
        weight: String?,
        themeStage: String,
    ): Plan? = todoRepository.addPlan(
        title = title,
        note = note,
        parentId = parentId,
        color = color,
        pinned = pinned,
        rewardPoints = rewardPoints,
        milestones = milestones,
        stage = stage,
        weight = weight,
        themeStage = themeStage,
    )
}
