package com.self.phonetodo.model

enum class MainTab {
    TODOS,
    PLANS,
    MEALS,
    REFLECTIONS,
    THOUGHTS,
    REWARDS,
}

enum class ViewMode { WORK, ALL, LIFE;
    fun allows(tab: MainTab) = when (tab) {
        MainTab.TODOS, MainTab.PLANS -> true
        MainTab.MEALS, MainTab.REFLECTIONS, MainTab.REWARDS -> this != WORK
        MainTab.THOUGHTS -> this == ALL
    }
}

val AppSettings.viewMode: ViewMode
    get() = when {
        tasksFolded -> ViewMode.WORK
        lifeOnly -> ViewMode.LIFE
        else -> ViewMode.ALL
    }
