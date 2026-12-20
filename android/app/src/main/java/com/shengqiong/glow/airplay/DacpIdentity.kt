package com.shengqiong.glow.airplay

import java.security.SecureRandom
import java.util.Locale

object DacpIdentity {
    @JvmField
    val ID: String

    @JvmField
    val ACTIVE_REMOTE: String

    init {
        val random = SecureRandom()
        ID = String.format(Locale.US, "%016X", random.nextLong())
        ACTIVE_REMOTE = String.format(Locale.US, "%09d", 1 + random.nextInt(999_999_999))
    }
}
