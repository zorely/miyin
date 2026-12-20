package com.shengqiong.glow.airplay

import java.io.ByteArrayOutputStream

object DmapTag {

    private const val MAX_FIELD_BYTES = 120

    private fun field(out: ByteArrayOutputStream, tag: String, value: String) {
        val trimmed = value.trim()
        if (trimmed.isEmpty()) return
        var bytes = trimmed.toByteArray(Charsets.UTF_8)
        if (bytes.size > MAX_FIELD_BYTES) {

            var n = MAX_FIELD_BYTES
            while (n > 0 && (bytes[n].toInt() and 0xC0) == 0x80) n--
            bytes = bytes.copyOf(n)
        }
        out.write(tag.toByteArray(Charsets.US_ASCII))
        out.write(
            byteArrayOf(
                0, 0, 0, bytes.size.toByte(),
            ),
        )
        out.write(bytes)
    }

    private fun intField(out: ByteArrayOutputStream, tag: String, value: Long) {
        if (value <= 0L) return
        val clamped = value.coerceAtMost(Int.MAX_VALUE.toLong()).toInt()
        out.write(tag.toByteArray(Charsets.US_ASCII))
        out.write(byteArrayOf(0, 0, 0, 4))
        out.write(
            byteArrayOf(
                (clamped ushr 24).toByte(),
                (clamped ushr 16).toByte(),
                (clamped ushr 8).toByte(),
                clamped.toByte(),
            ),
        )
    }

    fun metadataBody(title: String, artist: String, album: String,
                     durationMs: Long = 0L, positionMs: Long = 0L): ByteArray {
        val inner = ByteArrayOutputStream()
        field(inner, "minm", title)
        field(inner, "asar", artist)
        field(inner, "asal", album)
        intField(inner, "astm", durationMs)
        intField(inner, "cant", positionMs)
        val fields = inner.toByteArray()
        if (fields.isEmpty()) return fields
        val out = ByteArrayOutputStream()
        out.write("mlit".toByteArray(Charsets.US_ASCII))
        out.write(
            byteArrayOf(
                (fields.size ushr 24).toByte(),
                (fields.size ushr 16).toByte(),
                (fields.size ushr 8).toByte(),
                fields.size.toByte(),
            ),
        )
        out.write(fields)
        return out.toByteArray()
    }
}
