package com.shengqiong.glow.airplay

object AudioRtp {
    const val SAMPLE_RATE = 44100
    const val FRAMES_PER_PACKET = 352

    const val LATENCY = 11025

    fun ntpNow(): ULong {
        val us = System.currentTimeMillis().toULong() * 1000UL +
            ((System.nanoTime() % 1_000_000L).toULong() / 1000UL)
        val sec = us / 1_000_000UL
        val frac = us % 1_000_000UL
        return ((sec + 0x83AA7E80UL) shl 32) or ((frac shl 32) / 1_000_000UL)
    }

    fun ts2ntp(ts: ULong, rate: Int): ULong {
        val sec = ts / rate.toULong()
        val frac = ts % rate.toULong()
        return (sec shl 32) or ((frac shl 32) / rate.toULong())
    }

    fun syncNtp(
        epochNtp: ULong, epochTs: ULong, rtpTs: ULong,
        rate: Int = SAMPLE_RATE,
    ): ULong =
        epochNtp + ts2ntp(rtpTs - epochTs, rate)

    fun addMillis(ntp: ULong, millis: Long): ULong {
        val delta = millis * 4_294_967_296L / 1000L
        return if (delta >= 0L) ntp + delta.toULong() else ntp - (-delta).toULong()
    }

    fun latencyFor(rate: Int): Int = rate / 4

    const val NATIVE_LATENCY_MS = 2000

    fun nativeLatencyFor(rate: Int): Int = rate * 2

    const val PERFORMANCE_LATENCY_MS = 250

    fun performanceLatencyFor(rate: Int): Int =
        rate * PERFORMANCE_LATENCY_MS / 1000

    const val ULTRA_LATENCY_MS = 200
    const val ULTRA_MULTI_LATENCY_MS = 225

    fun ultraLatencyFor(rate: Int, multiDevice: Boolean = false): Int =
        rate * (if (multiDevice) ULTRA_MULTI_LATENCY_MS else ULTRA_LATENCY_MS) / 1000

    const val WEAK_NETWORK_LATENCY_MS = 800

    fun weakNetworkLatencyFor(rate: Int): Int =
        rate * WEAK_NETWORK_LATENCY_MS / 1000

    fun framesDue(elapsedNs: Long, rate: Int = SAMPLE_RATE): Long =
        if (elapsedNs <= 0L) 0L else elapsedNs * rate / 1_000_000_000L

    private fun putBe16(out: ByteArray, off: Int, v: Int) {
        out[off] = (v ushr 8).toByte()
        out[off + 1] = v.toByte()
    }

    private fun putBe32(out: ByteArray, off: Int, v: Long) {
        out[off] = (v ushr 24).toByte()
        out[off + 1] = (v ushr 16).toByte()
        out[off + 2] = (v ushr 8).toByte()
        out[off + 3] = v.toByte()
    }

    private fun putBe64(out: ByteArray, off: Int, v: ULong) {
        putBe32(out, off, (v shr 32).toLong())
        putBe32(out, off + 4, (v and 0xFFFFFFFFUL).toLong())
    }

    fun rtpHeader(seq: Int, rtpTime: Long, ssrc: Long, first: Boolean): ByteArray {
        val h = ByteArray(12)
        h[0] = 0x80.toByte()
        h[1] = (if (first) 0xE0 else 0x60).toByte()
        putBe16(h, 2, seq and 0xFFFF)
        putBe32(h, 4, rtpTime)
        putBe32(h, 8, ssrc)
        return h
    }

    fun encryptAudioPayload(
        audioKey: ByteArray,
        counter: Long,
        header: ByteArray,
        payload: ByteArray,
    ): ByteArray {
        require(audioKey.size == 32) { "audio key must be 32 bytes" }
        val nonce12 = ByteArray(12)
        for (i in 0..7) nonce12[4 + i] = (counter ushr (8 * i)).toByte()
        val aad = header.copyOfRange(4, 12)
        val sealed = ChaCha20Poly1305.seal(audioKey, nonce12, payload, aad)
        val nonce8 = nonce12.copyOfRange(4, 12)
        return sealed + nonce8
    }

    fun syncPacket(first: Boolean, rtpNow: Long, latency: Long, curNtp: ULong): ByteArray {
        val p = ByteArray(20)
        p[0] = (if (first) 0x90 else 0x80).toByte()
        p[1] = 0xD4.toByte()
        putBe16(p, 2, 0x0007)
        putBe32(p, 4, rtpNow - latency)
        putBe64(p, 8, curNtp)
        putBe32(p, 16, rtpNow)
        return p
    }

    fun timingResponse(request: ByteArray, nowNtp: ULong): ByteArray {
        require(request.size >= 32) { "timing request too short" }
        val r = ByteArray(32)
        r[0] = request[0]
        r[1] = 0xD3.toByte()
        putBe16(r, 2, 0x0007)

        request.copyInto(r, 8, 24, 32)
        putBe64(r, 16, nowNtp)
        putBe64(r, 24, nowNtp)
        return r
    }
}
