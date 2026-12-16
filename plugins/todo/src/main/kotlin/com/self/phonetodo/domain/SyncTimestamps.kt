package com.self.phonetodo.domain

import com.self.phonetodo.model.Category
import com.self.phonetodo.model.Habit
import com.self.phonetodo.model.JournalEntry
import com.self.phonetodo.model.Memo
import com.self.phonetodo.model.Plan
import com.self.phonetodo.model.RewardItem
import com.self.phonetodo.model.RewardRule
import com.self.phonetodo.model.Thought
import com.self.phonetodo.model.Todo

internal fun monotonicTs(nowMs: Long, prevEffectiveTs: Long): Long = maxOf(nowMs, prevEffectiveTs + 1L)

internal fun Category.effectiveTs(): Long = maxOf(updatedAt, deletedAt ?: 0L)
internal fun Todo.effectiveTs(): Long = maxOf(createdAt, updatedAt, doneAt ?: 0L, deletedAt ?: 0L)
internal fun Memo.effectiveTs(): Long = maxOf(createdAt, updatedAt, archivedAt ?: 0L, deletedAt ?: 0L)
internal fun Habit.effectiveTs(): Long = maxOf(createdAt, updatedAt, deletedAt ?: 0L)
internal fun Plan.positionTs(): Long = maxOf(
    movedAt ?: Long.MIN_VALUE, nowPlacement?.updatedAt ?: Long.MIN_VALUE, laterPlacement?.updatedAt ?: Long.MIN_VALUE,
)

internal fun Plan.contentTs(): Long = if (updatedAt > positionTs()) updatedAt else contentAt ?: updatedAt

internal fun Plan.effectiveTs(): Long = maxOf(createdAt, updatedAt, deletedAt ?: 0L, positionTs(), contentTs())
internal fun Thought.effectiveTs(): Long = maxOf(createdAt, updatedAt, deletedAt ?: 0L)
internal fun JournalEntry.effectiveTs(): Long = maxOf(createdAt, updatedAt, deletedAt ?: 0L)
internal fun RewardRule.effectiveTs(): Long = maxOf(createdAt, updatedAt, deletedAt ?: 0L)
internal fun RewardItem.effectiveTs(): Long = maxOf(createdAt, updatedAt, deletedAt ?: 0L)
