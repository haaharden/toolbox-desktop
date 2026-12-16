package com.self.phonetodo

import com.self.phonetodo.data.SettingsRepository
import com.self.phonetodo.data.TodoRepository
import com.self.phonetodo.domain.SyncMerger
import com.self.phonetodo.domain.TodoVisibility
import com.self.phonetodo.model.*
import com.self.phonetodo.sync.mergeProjection
import com.self.phonetodo.sync.splitTodos
import com.self.phonetodo.sync.todoCodec
import kotlinx.serialization.json.*
import org.junit.Assert.*
import org.junit.Rule
import org.junit.Test
import org.junit.rules.TemporaryFolder

class TodoVisibilityTests {
    @get:Rule val temp = TemporaryFolder()

    @Test fun mainlineIsSharedAcrossPersonalAndAllViewsAndHiddenAtWorkAfterRestart() {
        val dir = temp.newFolder()
        val repo = TodoRepository(dir)
        assertEquals("", TodoVisibility(repo.data.value, false, true).visible.stageFocus.text)
        repo.updatePeriodFocus("later", "Shared planning note")
        repo.updatePeriodFocus("now", "Read more —— One chapter")
        val stored = repo.data.value.stageFocus
        val settings = SettingsRepository(dir)
        settings.update { it.copy(tasksFolded = true, lifeOnly = false) }
        val reopened = TodoRepository(dir)
        assertEquals(StageFocus(), TodoVisibility(reopened.data.value, SettingsRepository(dir).settings.value).visible.stageFocus)
        settings.update { it.copy(tasksFolded = false, lifeOnly = true) }
        val life = TodoVisibility(reopened.data.value, settings.settings.value).visible
        assertEquals(stored.copy(guardrails = emptyList()), life.stageFocus)
        reopened.updatePeriodFocus("now", "Write a chapter")
        val all = TodoVisibility(TodoRepository(dir).data.value, false).visible
        assertEquals("Write a chapter", all.stageFocus.text)
        assertEquals(stored.guardrails, all.stageFocus.guardrails)
        assertTrue(all.plans.isEmpty())
    }

    @Test fun nestedThemesKeepTheirParentsAndOrderWhenTheMainlineChanges() {
        val dir = temp.newFolder()
        val repo = TodoRepository(dir)
        val root = repo.addPlan("Research", pinned = true)!!
        val branch = repo.addPlan("Study", parentId = root.id, pinned = true)!!
        val deep = repo.addPlan("Notes", parentId = branch.id, pinned = true)!!
        val first = repo.addPlan("Book", parentId = deep.id, stage = "now")!!
        val second = repo.addPlan("Interview", parentId = deep.id, stage = "now")!!
        repo.addPlan("Next", parentId = deep.id, stage = "later")
        repo.movePlanUp(second.id, listOf(first.id, second.id))
        repo.togglePlanDone(first.id)
        val before = repo.data.value.plans
        repo.updatePeriodFocus("now", "Review")
        val stored = TodoRepository(dir).data.value
        assertEquals(before, stored.plans)
        val tree = com.self.phonetodo.ui.plan.PlanTreeHelper(stored.activePlans())
        val group = tree.currentGroup(emptySet(), false)
        assertEquals(branch.id, group.directSubThemes(root.id).single().id)
        assertEquals(deep.id, group.directSubThemes(branch.id).single().id)
        assertEquals(listOf(second.id, first.id), group.directTasks(deep.id, "now").map { it.id })
        assertEquals(1, tree.subtreeTasks(root.id, "later").size)
        assertTrue(group.subtreeTasks(root.id, "now").single { it.id == first.id }.isCompleted())
    }

    @Test fun scoringIsRemovedAtWorkAndRestoredAtHomeWithoutCompanyDetails() {
        val repo = TodoRepository(temp.newFolder())
        val plan = repo.addPlan("company", planGroup = "company")!!
        val work = repo.addTodo("Office", planId = plan.id)!!
        val personal = repo.addTodo("Water plants")!!
        repo.updateTodo(personal.id) { it.copy(hideable = true) }
        val data = repo.data.value
        val rule = RewardRule("manual", "Garden", 7, RewardTriggerKind.MANUAL_ACTION)
        val manual = RewardLedgerEntry("a", RewardLedgerKind.EARN, 7, "Garden", dayKey = "2026-12-16")
        val rewards = RewardData(rules = listOf(rule, rule.copy(id = "office", planId = plan.id)),
            ledger = listOf(manual, manual.copy(id = "b", sourceKey = "todo:${work.id}:day:rule"),
                manual.copy(id = "c", sourceKey = "todo:${personal.id}:day:rule")))
        assertEquals(RewardData(), TodoVisibility(data, true).rewards(rewards))
        assertFalse(ViewMode.WORK.allows(MainTab.REWARDS))
        assertEquals(rewards, TodoVisibility(data, false).rewards(rewards))
        assertTrue(ViewMode.LIFE.allows(MainTab.REWARDS))
        val home = TodoVisibility(data, false, true).rewards(rewards)
        assertEquals(listOf(rule), home.enabledManualRules())
        assertEquals(listOf("a", "c"), home.ledger.map { it.id })
    }

    @Test fun deviceFoldSurvivesRestartWithoutChangingPortableData() {
        val dir = temp.newFolder()
        val repo = TodoRepository(dir)
        val root = repo.addPlan("Personal", planGroup = "personal")!!
        val sub = repo.addPlan("Branch", parentId = root.id, pinned = true)!!
        val plan = repo.addPlan("Leaf", parentId = sub.id, stage = "now")!!
        repo.updatePlan(plan.id) { it.copy(stage = "later") }
        val task = repo.addTodo("Linked", planId = plan.id)!!
        repo.addTodo("Child", parentId = task.id)
        val secret = repo.addTodo("Marked")!!
        repo.updateTodo(secret.id) { it.copy(hideable = true) }
        repo.addTodo("Old")
        val settings = SettingsRepository(dir)
        assertFalse(settings.settings.value.tasksFolded)
        settings.update { it.copy(tasksFolded = true) }
        val reopened = TodoRepository(dir).data.value
        val folded = SettingsRepository(dir).settings.value.tasksFolded
        val view = TodoVisibility(reopened, folded)
        assertEquals(listOf("Old"), view.visible.todos.map { it.text })
        assertTrue(view.visible.plans.isEmpty())
        assertTrue(view.visible.todos.single().hideable == null)
        assertEquals(repo.data.value, TodoVisibility(reopened, false).visible)
        assertEquals("later", reopened.plans.single { it.id == plan.id }.stage)
        assertFalse(splitTodos(reopened, false).toString().contains("tasksFolded"))
        assertFalse(SettingsRepository(temp.newFolder()).settings.value.tasksFolded)
    }

    @Test fun upgradeAndLifeModeUseComplementWithoutChangingRows() {
        val dir = temp.newFolder()
        java.io.File(dir, "settings.json").writeText("""{"tasksFolded":true}""")
        val settings = SettingsRepository(dir)
        assertEquals(ViewMode.WORK, settings.settings.value.viewMode)
        val repo = TodoRepository(dir)
        val company = repo.addPlan("W")!!
        val private = repo.addPlan("P", planGroup = "personal")!!
        val linked = repo.addTodo("P", planId = private.id)!!
        repo.addTodo("child", parentId = linked.id)
        repo.addTodo("other", hideable = true)
        repo.addTodo("ordinary", planId = company.id)
        val data = repo.data.value
        val work = TodoVisibility(data, settings.settings.value).visible
        assertEquals(listOf("ordinary"), work.todos.map { it.text })
        assertFalse(ViewMode.WORK.allows(MainTab.MEALS))
        settings.update { it.copy(tasksFolded = false, lifeOnly = true) }
        val reopened = SettingsRepository(dir).settings.value
        assertEquals(ViewMode.LIFE, reopened.viewMode)
        val life = TodoVisibility(data, reopened).visible
        assertEquals(setOf("P","child","other"), life.todos.map { it.text }.toSet())
        assertEquals(listOf(private.id), life.plans.map { it.id })
        assertEquals(data, TodoVisibility(data, AppSettings()).visible)
    }

    @Test fun symptomsKeepOccurrenceAcrossEditRestartAndDelete() {
        val dir = temp.newFolder()
        val store = com.self.phonetodo.data.SymptomRepository(dir)
        val at = java.time.LocalDateTime.parse("2026-11-23T08:20:45")
        fun new() = Symptom.draft("2026-11-22", at).copy(labels = listOf("腹胀","腹痛"))
        val draft = new()
        val first = store.edit(draft, now = 100)
        assertTrue(runCatching { store.edit(draft) }.isFailure)
        val other = store.edit(new(), now = 100)
        assertNotEquals(first.id, other.id)
        assertEquals("2026-11-22T08:20", first.occurredAt)
        val edited = store.edit(first.copy(note = "changed"), now = 101)
        assertEquals(first.occurredAt, edited.occurredAt)
        assertEquals(100L, edited.createdAt)
        store.edit(other, remove = true, now = 102)
        val rows = com.self.phonetodo.data.SymptomRepository(dir).data.value.records
        assertEquals(edited, rows.single { it.deletedAt == null })
        assertEquals(other.id, rows.single { it.deletedAt != null }.id)
    }

    @Test fun matchingTitlesDoNotReuseHiddenTasks() {
        val repo = TodoRepository(temp.newFolder())
        val work = repo.addPlan("Same", stage = "now")!!
        val personal = repo.addPlan("Same", stage = "now", planGroup = "personal")!!
        val day = com.self.phonetodo.domain.PlannerEngine.todayDayKey(System.currentTimeMillis())
        val hidden = repo.sendPlanToTodayTodo(personal.id, day).todo!!
        val sent = repo.sendPlanToTodayTodo(work.id, day)
        assertFalse(sent.alreadyExists)
        assertNotEquals(hidden.id, sent.todo?.id)
        assertEquals(sent.todo?.id, repo.sendPlanToTodayTodo(work.id, day).todo?.id)
        assertEquals(sent.todo, TodoVisibility(repo.data.value, true).visible.todos.single())
    }

    @Test fun hiddenNotificationAndRewardAreExcluded() {
        val task = Todo("hidden:task", "Private", hideable = true, reminder = Reminder(
            date = "2026-09-01", time = "09:00", lastFiredAt = 3,
        ))
        val data = TodoData(todos = listOf(task))
        val hidden = TodoVisibility(data, true)
        val helper = com.self.phonetodo.reminder.NotificationHelper
        val ids = setOf(helper.notificationIdFor(task.id))
        assertEquals(emptySet<Int>(), helper.computeNotificationIdsToCancel(data.todos, ids))
        assertEquals(ids, helper.computeNotificationIdsToCancel(data.todos, ids, hidden.todos))
        val rewards = RewardData(ledger = listOf(RewardLedgerEntry(
            id = "r", kind = RewardLedgerKind.EARN, title = task.text, pointsDelta = 3,
            dayKey = "2026-09-01", sourceKey = "todo:${task.id}:2026-09-01:custom",
        )))
        assertTrue(hidden.rewards(rewards).ledger.isEmpty())
        assertEquals(rewards, TodoVisibility(data, false).rewards(rewards))
    }

    @Test fun legacyWritesCannotDropMarkersAndExplicitClearsSurviveCloudRoundTrip() {
        val legacy = TodoData(
            todos = listOf(Todo("t", "new", createdAt = 1, updatedAt = 4)),
            plans = listOf(Plan("p", "new", createdAt = 1, updatedAt = 4, stage = "next")),
        )
        val marked = TodoData(
            todos = listOf(Todo("t", "old", createdAt = 1, hideable = true)),
            plans = listOf(Plan("p", "old", createdAt = 1, planGroup = "personal")),
        )
        val merged = SyncMerger.merge(legacy, marked, 6)
        assertEquals(merged, SyncMerger.merge(marked, legacy, 6))
        assertEquals(true, merged.todos.single().hideable)
        assertEquals("new", merged.todos.single().text)
        assertEquals("personal", merged.plans.single().planGroup)
        assertEquals("next", merged.plans.single().stage)
        fun portable(data: TodoData) = buildJsonObject {
            put("todos", splitTodos(data, false))
            put("rewards", todoCodec.encodeToJsonElement(RewardData()))
            put("thoughts", todoCodec.encodeToJsonElement(ThoughtData()))
        }
        val clear = merged.copy(
            todos = merged.todos.map { it.copy(updatedAt = 5, hideable = false) },
            plans = merged.plans.map { it.copy(updatedAt = 5, planGroup = "company") },
        )
        val result = mergeProjection(false, portable(merged), listOf(portable(clear)), 6)
        assertEquals(clear, todoCodec.decodeFromJsonElement<TodoData>(result.getValue("todos")))
    }
}
