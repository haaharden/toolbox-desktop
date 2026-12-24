// Generated from contract/reward-catalog.json by desktop/tools/workspace.mjs sync. Do not edit.
package com.self.phonetodo.domain

import com.self.phonetodo.model.RewardItem

internal fun defaultCatalogItems(): List<RewardItem> = listOf(
    RewardItem(
        id = "reward_video_20m", name = "心安理得刷 20 分钟视频", cost = 30,
        note = "光明正大放松，不带愧疚感", iconKey = "video",
        globalUnlock = false, durationMinutes = 0, createdAt = 1L,
    ),
    RewardItem(
        id = "reward_coffee", name = "买一杯喜欢的咖啡 / 奶茶", cost = 80,
        note = "给自己一点切实的仪式感", iconKey = "coffee",
        globalUnlock = false, durationMinutes = 0, createdAt = 2L,
    ),
    RewardItem(
        id = "reward_treat", name = "点顿好吃的 / 零食自由", cost = 120,
        note = "奖励认真生活的自己", iconKey = "food",
        globalUnlock = false, durationMinutes = 0, createdAt = 3L,
    ),
    RewardItem(
        id = "reward_game", name = "无负担畅玩半天游戏", cost = 200,
        note = "攒够大额积分，痛快玩一场", iconKey = "game",
        globalUnlock = false, durationMinutes = 0, createdAt = 4L,
    ),
    RewardItem(
        id = "reward_interest_time", name = "兴趣时间", cost = 60,
        note = "把时间花在真正感兴趣的事情上", iconKey = "sparkles",
        globalUnlock = true, durationMinutes = 30, createdAt = 5L,
    ),
    RewardItem(
        id = "reward_short_video", name = "短时视频 / 安心玩", cost = 30,
        note = "短时放松，结束后自动恢复防沉迷", iconKey = "video",
        globalUnlock = true, durationMinutes = 20, createdAt = 6L,
    ),
    RewardItem(
        id = "reward_movie_break", name = "电影 / 长休息", cost = 120,
        note = "一次完整的长休息", iconKey = "movie",
        globalUnlock = true, durationMinutes = 120, createdAt = 7L,
    ),
    RewardItem(
        id = "reward_project_materials", name = "项目材料 / 学习资源", cost = 80,
        note = "兑换项目材料或学习资源", iconKey = "book",
        globalUnlock = false, durationMinutes = 0, createdAt = 8L,
    ),
    RewardItem(
        id = "reward_half_day_fun", name = "半天娱乐", cost = 200,
        note = "半天自由娱乐时间", iconKey = "game",
        globalUnlock = true, durationMinutes = 240, createdAt = 9L,
    ),
)
