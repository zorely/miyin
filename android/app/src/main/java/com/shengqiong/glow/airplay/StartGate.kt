package com.shengqiong.glow

import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit

class StartGate(expected: Int) {

    private val ready = CountDownLatch(kotlin.math.max(1, expected))
    private val go = CountDownLatch(1)

    @Volatile
    private var epochNtp: Long = 0L

    fun arrive() {
        ready.countDown()
    }

    fun awaitAllReady(timeoutMs: Long): Boolean {
        return try {
            ready.await(kotlin.math.max(200L, timeoutMs), TimeUnit.MILLISECONDS)
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            false
        }
    }

    fun open(epochNtp: Long) {
        this.epochNtp = epochNtp
        go.countDown()
    }

    fun awaitStart(): Long {
        return try {
            go.await()
            epochNtp
        } catch (e: InterruptedException) {
            Thread.currentThread().interrupt()
            0L
        }
    }
}
