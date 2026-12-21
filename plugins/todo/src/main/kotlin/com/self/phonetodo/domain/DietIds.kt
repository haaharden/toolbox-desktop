package com.self.phonetodo.domain

import java.util.UUID

internal fun newDietId(prefix: String): String =
    prefix + "_" + UUID.randomUUID().toString().replace("-", "")
