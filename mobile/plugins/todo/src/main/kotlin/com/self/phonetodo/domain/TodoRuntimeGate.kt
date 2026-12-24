package com.self.phonetodo.domain

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.Job
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.job

internal class TodoRuntimeGate {
    @Volatile
    var enabled = true
        private set

    @Volatile
    var activated = false
        private set

    val active
        get() = enabled && activated

    private val jobs = mutableSetOf<Job>()

    @Synchronized
    fun enable() {
        enabled = true
    }

    @Synchronized
    fun activate() {
        if (enabled) activated = true
    }

    fun disable(cancelNetwork: () -> Unit, cancelReminders: () -> Unit) {
        synchronized(this) {
            enabled = false
            jobs.toList().forEach { it.cancel() }
        }
        try {
            cancelNetwork()
        } finally {
            cancelReminders()
        }
    }

    suspend fun <T> runSync(block: suspend () -> T): T = coroutineScope {
        val job = coroutineContext.job
        synchronized(this@TodoRuntimeGate) {
            if (!active) throw CancellationException("待办已停用")
            jobs.add(job)
        }
        try {
            block()
        } finally {
            synchronized(this@TodoRuntimeGate) { jobs.remove(job) }
        }
    }
}
