package com.self.phonetodo.domain

/** Applies a form field only when the draft differs from its opening value. */
internal fun <T> editedField(initial: T, draft: T, current: T): T = if (initial == draft) current else draft
