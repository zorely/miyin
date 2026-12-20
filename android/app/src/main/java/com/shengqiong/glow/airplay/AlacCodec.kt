package com.shengqiong.glow.airplay

import android.util.Log

object AlacCodec {
    const val FRAMES_PER_PACKET = 352
    const val SAMPLE_RATE = 44100

    private val nativeLoaded: Boolean by lazy {
        try {
            System.loadLibrary("alac")
            true
        } catch (t: Throwable) {
            Log.e("AlacCodec", "libalac load failed; falling back to uncompressed", t)
            false
        }
    }

    private val nativeEncoder = ThreadLocal<Long?>()

    private fun encoderHandle(): Long {
        nativeEncoder.get()?.let { return it }
        val created = if (!nativeLoaded) {
            0L
        } else {
            try {
                nativeCreate().also {
                    if (it == 0L) {
                        Log.e("AlacCodec", "nativeCreate returned 0; falling back to uncompressed")
                    }
                }
            } catch (t: Throwable) {
                Log.e("AlacCodec", "nativeCreate failed; falling back to uncompressed", t)
                0L
            }
        }
        nativeEncoder.set(created)
        return created
    }

    fun releaseCurrentThreadEncoder() {
        val handle = nativeEncoder.get()
        if (handle != null && handle != 0L) {
            try {
                nativeDestroy(handle)
            } catch (_: Throwable) {
            }
        }
        nativeEncoder.remove()
    }

    fun buildPacket(interleaved: ShortArray): ByteArray {
        require(interleaved.size == FRAMES_PER_PACKET * 2) {
            "need ${FRAMES_PER_PACKET * 2} shorts, got ${interleaved.size}"
        }
        val handle = encoderHandle()
        if (handle != 0L) {
            val encoded = try {
                nativeEncode(handle, interleaved)
            } catch (t: Throwable) {
                null
            }
            if (encoded != null && encoded.isNotEmpty()) {
                return encoded
            }
        }
        return buildUncompressed(interleaved)
    }

    fun buildUncompressed(interleaved: ShortArray): ByteArray {
        require(interleaved.size == FRAMES_PER_PACKET * 2) {
            "need ${FRAMES_PER_PACKET * 2} shorts, got ${interleaved.size}"
        }
        val w = BitWriter()
        w.writeBits(1, 3)
        w.writeBits(0, 4)
        w.writeBits(0, 12)
        w.writeBits(0, 1)
        w.writeBits(0, 2)
        w.writeBits(1, 1)
        for (s in interleaved) w.writeBits(s.toInt() and 0xFFFF, 16)
        w.writeBits(7, 3)
        return w.toByteArray()
    }

    @JvmStatic
    private external fun nativeCreate(): Long

    @JvmStatic
    private external fun nativeEncode(handle: Long, pcm: ShortArray): ByteArray?

    @JvmStatic
    private external fun nativeDestroy(handle: Long)

    class BitWriter {
        private val out = mutableListOf<Byte>()
        private var cur = 0
        private var filled = 0

        fun writeBits(v: Int, n: Int) {
            var value = v
            var left = n
            while (left > 0) {
                val take = minOf(8 - filled, left)
                val shift = left - take
                val chunk = (value ushr shift) and ((1 shl take) - 1)
                cur = (cur shl take) or chunk
                filled += take
                left -= take
                if (filled == 8) {
                    out.add(cur.toByte())
                    cur = 0
                    filled = 0
                }
            }
        }

        fun toByteArray(): ByteArray {
            if (filled > 0) out.add((cur shl (8 - filled)).toByte())
            return out.toByteArray()
        }
    }
}
