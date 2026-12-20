package com.shengqiong.glow.airplay

import java.util.Arrays
import java.util.Locale

object LatencyStats {
    private const val CAPACITY = 50
    private val samples = LongArray(CAPACITY)
    private var count = 0
    private var next = 0

    @JvmStatic
    @Synchronized
    fun reset() {
        count = 0
        next = 0
        Arrays.fill(samples, 0L)
    }

    @JvmStatic
    @Synchronized
    fun record(millis: Long) {
        if (millis < 0) return
        samples[next] = millis.coerceAtMost(5000L)
        next = (next + 1) % CAPACITY
        if (count < CAPACITY) count++
    }

    @JvmStatic
    @Synchronized
    fun summary(): String {
        if (count == 0) return "投送后显示"
        val values = Arrays.copyOf(samples, count)
        Arrays.sort(values)
        return String.format(
            Locale.US,
            "P50 %dms · P90 %dms · P99 %dms",
            percentile(values, 50),
            percentile(values, 90),
            percentile(values, 99)
        )
    }

    private fun percentile(sorted: LongArray, percent: Int): Long {
        val rank = Math.ceil(percent / 100.0 * sorted.size).toInt() - 1
        return sorted[rank.coerceIn(0, sorted.size - 1)]
    }
}
